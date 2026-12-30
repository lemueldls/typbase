<script setup lang="ts">
import type {
  PageMeta,
  SiteCardTemplateRef,
  SitePageSettings,
  SiteSettings,
  SiteSocialImages,
  SiteVisibility,
} from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import { wispSiteUrl } from "@typbase/spaces";
import { createId, type WorkspaceStore } from "@typbase/storage";

import type { SitePublishProgress } from "~/lib/site/publish";

import { useWorkspaceValue } from "~/composables/loro";
import { pushToast } from "~/composables/toasts";
import { grantedScopeGroups, scopesForGroups } from "~/lib/accountScopes";
import { saveExport } from "~/lib/exportPage";
import { openExternal } from "~/lib/openExternal";
import {
  buildSite,
  renderSiteCardPreview,
  siteBaseUrl,
  siteRkey,
  validateSiteCardTemplate,
} from "~/lib/site/build";
import {
  customCardTemplateRef,
  editCustomCardTemplate,
  findCustomCardTemplate,
  MAX_CARD_TEMPLATE_NAME,
  MAX_SITE_CARD_TEMPLATES,
  STARTER_CARD_TEMPLATE,
} from "~/lib/site/cards/local";
import { forkSiteSettings } from "~/lib/site/fork";
import {
  publishSite,
  createWispDomainRequest,
  unpublishSite,
  wispClient,
} from "~/lib/site/publish";
import { createZip } from "~/lib/zip";

const props = defineProps<{
  store: WorkspaceStore;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "openPage", id: string): void;
}>();

const { t } = useI18n();
const { confirm } = useConfirm();
const accountDialog = useAccountDialog();
const { atproto, atprotoStatus, localState } = useWorkspace();
const runtimeConfig = useRuntimeConfig();
const wispRequest = createWispDomainRequest(String(runtimeConfig.public.proxyUrl ?? ""));

const settings = useWorkspaceValue(
  () => props.store,
  ["settings"],
  (store) => store.getSettings(),
);
const pages = useWorkspaceValue(
  () => props.store,
  ["pages"],
  (store) => store.listPages(),
);
const site = computed(() => settings.value.site);
const publisherMismatch = computed(() => {
  const did = atprotoStatus.value.did;

  return Boolean(did && site.value.wisp.publisherDid && site.value.wisp.publisherDid !== did);
});

type SiteTab = "pages" | "design" | "domain" | "publish";

const tab = ref<SiteTab>("pages");
const siteTabs = computed<
  Array<{ id: SiteTab; icon: MaterialSymbol; label: string; hint: string }>
>(() => [
  {
    id: "pages",
    icon: "description",
    label: t("site.tab_pages"),
    hint: t("site.tabPagesHint"),
  },
  {
    id: "design",
    icon: "palette",
    label: t("site.tab_design"),
    hint: t("site.tabDesignHint"),
  },
  {
    id: "domain",
    icon: "language",
    label: t("site.tab_domain"),
    hint: t("site.tabDomainHint"),
  },
  {
    id: "publish",
    icon: "cloud_upload",
    label: t("site.tab_publish"),
    hint: t("site.tabPublishHint"),
  },
]);
const siteView = useTemplateRef<HTMLElement>("siteView");
const busy = ref(false);
const error = ref("");
const progress = ref<SitePublishProgress | null>(null);
const resultNote = ref("");
const publishingReady = computed(
  () =>
    !atprotoStatus.value.signedIn ||
    grantedScopeGroups(atprotoStatus.value.scopes).includes("site"),
);

async function reconnectForPublishing(): Promise<void> {
  if (!atproto.value) return;
  busy.value = true;
  error.value = "";
  try {
    await atproto.value.ensureScopes(scopesForGroups(["site"]));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
const sharedUrl = computed(() => {
  const did = atprotoStatus.value.did;
  if (!did) return "";
  const key = siteRkey(site.value, settings.value.name);

  return wispSiteUrl(did, key, site.value.wisp.serviceUrl);
});
/** wisp.place treats the shared path as a directory. Show the address without the slash. */
function cleanSiteUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/** The last deployed address, which is the only one that is actually live. */
const openSiteUrl = computed(() => cleanSiteUrl(site.value.wisp.lastDeploy?.url ?? ""));
const displayUrl = computed(() =>
  cleanSiteUrl(
    openSiteUrl.value || siteBaseUrl(site.value, atprotoStatus.value.did) || sharedUrl.value,
  ),
);

const visibilityOptions = computed(() => [
  { value: "public", label: t("site.visibilityPublic") },
  { value: "unlisted", label: t("site.visibilityUnlisted") },
  { value: "private", label: t("site.visibilityPrivate") },
]);

const themeOptions = computed(() => [
  { value: "workspace", label: t("site.themeWorkspace") },
  { value: "light", label: t("site.themeLight") },
]);

const navigationOptions = computed(() => [
  { value: "sidebar", label: t("site.navSidebar") },
  { value: "top", label: t("site.navTop") },
  { value: "both", label: t("site.navBoth") },
  { value: "none", label: t("site.navNone") },
]);

const layoutOptions = computed(() => [
  { value: "docs", label: t("site.layoutDocs") },
  { value: "classic", label: t("site.layoutClassic") },
]);

const socialImageOptions = computed<Array<{ value: SiteSocialImages; label: string }>>(() => [
  { value: "page", label: t("site.socialImagesPage") },
  { value: "site", label: t("site.socialImagesSite") },
  { value: "off", label: t("site.socialImagesOff") },
]);

const cardThemeOptions = computed<Array<{ value: SiteSettings["cardTheme"]; label: string }>>(
  () => [
    { value: "match", label: t("site.cardThemeMatch") },
    { value: "light", label: t("site.cardThemeLight") },
    { value: "dark", label: t("site.cardThemeDark") },
  ],
);

const cardTemplateOptions = computed<Array<{ value: SiteCardTemplateRef; label: string }>>(() => [
  { value: "notebook", label: t("site.cardTemplateNotebook") },
  ...Object.entries(site.value.cardTemplates ?? {}).map(([id, template]) => ({
    value: customCardTemplateRef(id),
    label: template.name?.trim() || t("site.cardTemplateUntitled"),
  })),
]);

const PAGE_CARD_TEMPLATE_SITE = "__site__";
const pageCardTemplateOptions = computed(() => [
  { value: PAGE_CARD_TEMPLATE_SITE, label: t("site.pageCardTemplateSite") },
  ...cardTemplateOptions.value,
]);

const selectedCustomCardTemplate = computed(() =>
  findCustomCardTemplate(site.value, site.value.cardTemplate),
);

const GENERATED_HOME = "__generated";

const homeOptions = computed(() => [
  { value: GENERATED_HOME, label: t("site.homeGenerated") },
  ...pages.value
    .filter((page) => visibilityOf(page) !== "private")
    .map((page) => ({ value: page.id, label: pageSettings(page).title || page.title })),
]);

const publicCount = computed(
  () => pages.value.filter((page) => visibilityOf(page) === "public").length,
);
const includedCount = computed(
  () => pages.value.filter((page) => visibilityOf(page) !== "private").length,
);
const includedPages = computed(() =>
  pages.value.filter((page) => visibilityOf(page) !== "private"),
);

type PageFilter = "all" | "included" | "public" | "private";

const pageFilter = ref<PageFilter>("all");
const pageQuery = ref("");
const pageSearch = useTemplateRef<{ focus: () => void }>("pageSearch");

const pageFilters = computed(() => [
  { value: "all", label: t("site.filterAll"), count: pages.value.length },
  {
    value: "included",
    label: t("site.filterIncluded"),
    count: includedCount.value,
  },
  { value: "public", label: t("site.filterPublic"), count: publicCount.value },
  {
    value: "private",
    label: t("site.filterPrivate"),
    count: pages.value.length - includedCount.value,
  },
]);

const filteredPages = computed(() => {
  const query = pageQuery.value.trim().toLocaleLowerCase();
  return pages.value.filter((page) => {
    const visibility = visibilityOf(page);
    if (pageFilter.value === "included" && visibility === "private") return false;
    if (pageFilter.value === "public" && visibility !== "public") return false;
    if (pageFilter.value === "private" && visibility !== "private") return false;
    if (!query) return true;

    const config = pageSettings(page);
    const search = [
      page.title,
      page.path,
      config.title ?? "",
      config.slug ?? "",
      ...(config.tags ?? page.tags),
    ]
      .join(" ")
      .toLocaleLowerCase();

    return search.includes(query);
  });
});

const publishBlockReason = computed(() => {
  if (!atprotoStatus.value.signedIn) return t("site.publishBlockedSignedOut");
  if (atprotoStatus.value.readOnly) return t("site.publishBlockedReadOnly");
  if (!publishingReady.value) return t("site.publishBlockedScope");
  if (publisherMismatch.value) return t("site.publishBlockedPublisher");
  if (!includedCount.value) return t("site.publishBlockedNoPages");
  return "";
});

const publishDisabled = computed(
  () =>
    busy.value ||
    !atprotoStatus.value.signedIn ||
    atprotoStatus.value.readOnly ||
    !publishingReady.value ||
    publisherMismatch.value ||
    includedCount.value === 0,
);

const progressPercent = computed(() => {
  const entry = progress.value;
  if (!entry?.total) return null;
  return Math.min(100, Math.round(((entry.done ?? 0) / entry.total) * 100));
});

function visibilityOf(page: PageMeta): SiteVisibility {
  return site.value.pages[page.id]?.visibility ?? site.value.defaultVisibility;
}

function pageSettings(page: PageMeta): SitePageSettings {
  return site.value.pages[page.id] ?? {};
}

function includedVisibility(page: PageMeta): SiteVisibility {
  const current = pageSettings(page).visibility;
  if (current === "public" || current === "unlisted") return current;

  return site.value.defaultVisibility === "unlisted" ? "unlisted" : "public";
}

function updateSite(patch: Partial<SiteSettings>): void {
  props.store.updateSettings({ site: { ...site.value, ...patch } });
}

function updateWisp(patch: Partial<SiteSettings["wisp"]>): void {
  updateSite({ wisp: { ...site.value.wisp, ...patch } });
}

function updateStandard(patch: Partial<SiteSettings["standard"]>): void {
  updateSite({ standard: { ...site.value.standard, ...patch } });
}

function updatePage(page: PageMeta, patch: Partial<SitePageSettings>): void {
  updateSite({
    pages: {
      ...site.value.pages,
      [page.id]: { ...pageSettings(page), ...patch },
    },
  });
}

function setVisibility(page: PageMeta, visibility: SiteVisibility): void {
  updatePage(page, { visibility });
}

function toggleIncluded(page: PageMeta, included: boolean): void {
  setVisibility(page, included ? includedVisibility(page) : "private");
}

/** Apply one visibility to every page matching the current search and filter. */
function setVisibilityShown(visibility: SiteVisibility | "included"): void {
  const next = { ...site.value.pages };
  for (const page of filteredPages.value) {
    const value = visibility === "included" ? includedVisibility(page) : visibility;
    next[page.id] = { ...next[page.id], visibility: value };
  }
  updateSite({ pages: next });
}

function editSelection(): void {
  selectTab("pages");
  pageFilter.value = includedCount.value ? "included" : "all";
  if (!includedCount.value) pageQuery.value = "";
  void nextTick(() => pageSearch.value?.focus());
}

function selectTab(next: SiteTab): void {
  tab.value = next;
  void nextTick(() => siteView.value?.scrollTo({ top: 0 }));
}

function reviewAndPublish(): void {
  selectTab("publish");
}

async function onPublish(): Promise<void> {
  if (!atproto.value || busy.value) return;
  busy.value = true;
  error.value = "";
  resultNote.value = "";
  progress.value = { stage: "build", message: t("site.publishing") };
  try {
    const result = await publishSite(props.store, atproto.value, {
      local: localState.value,
      onProgress: (entry) => (progress.value = entry),
    });
    resultNote.value = t("site.publishedFiles", {
      pages: result.deploy.pageCount,
      files: result.deploy.fileCount,
      reused: result.reused,
    });
    if (result.standardSkipped) resultNote.value += ` ${result.standardSkipped}`;
    if (result.build.warnings.length) {
      resultNote.value += ` ${result.build.warnings.slice(0, 3).join(" ")}`;
    }
    pushToast({
      titleKey: "site.published",
      descriptionKey: "site.publishedUrl",
      params: { url: result.deploy.url },
      variant: "ok",
      duration: 5000,
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
    progress.value = null;
  }
}

const confirmUnpublish = ref(false);
const forkOpen = ref(false);

/** Drops the previous publisher's deploy, domain, and discovery records. */
function forkForCurrentAccount(): void {
  if (!atprotoStatus.value.did) return;
  const key = siteRkey(site.value, settings.value.name);
  props.store.updateSettings({ site: forkSiteSettings(site.value, key) });
  forkOpen.value = false;
  error.value = "";
  resultNote.value = "";
  pushToast({ titleKey: "site.forked", variant: "ok", duration: 3000 });
}

async function onUnpublish(): Promise<void> {
  if (!atproto.value || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await unpublishSite(props.store, atproto.value, wispRequest);
    resultNote.value = "";
    pushToast({ titleKey: "site.unpublished", variant: "ok", duration: 3000 });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

const previewOpen = ref(false);
const previewHtml = ref("");

async function openPreview(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    const prepared: SiteSettings = {
      ...site.value,
      showIcons: false,
      showGraph: false,
      wisp: { ...site.value.wisp, siteRkey: siteRkey(site.value, settings.value.name) },
    };
    const build = await buildSite(props.store, prepared, {
      baseUrl: siteBaseUrl(prepared, atprotoStatus.value.did),
      did: atprotoStatus.value.did,
    });
    const home = build.files.find((file) => file.name === "index.html");
    if (!home) throw new Error("The site has no home page.");
    previewHtml.value = inlinePreview(build.files, new TextDecoder().decode(home.bytes));
    previewOpen.value = true;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function downloadSite(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    const prepared: SiteSettings = {
      ...site.value,
      wisp: { ...site.value.wisp, siteRkey: siteRkey(site.value, settings.value.name) },
    };
    const build = await buildSite(props.store, prepared, {
      baseUrl: siteBaseUrl(prepared, atprotoStatus.value.did),
      did: atprotoStatus.value.did,
    });
    const zip = createZip(build.files.map((file) => ({ name: file.name, bytes: file.bytes })));
    await saveExport(`${build.slug}.zip`, [{ name: `${build.slug}.zip`, bytes: zip }]);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

function inlinePreview(files: Array<{ name: string; bytes: Uint8Array }>, html: string): string {
  const byName = new Map(files.map((file) => [file.name, file.bytes]));
  const css = byName.get("assets/site.css");
  let output = html;
  if (css) {
    const text = new TextDecoder()
      .decode(css)
      .replace(/url\("\.\.\/([^"]+)"\)/g, (_match, path: string) => {
        const bytes = byName.get(path);
        return bytes ? `url("data:${mimeFor(path)};base64,${base64(bytes)}")` : `url("../${path}")`;
      });
    output = output.replace(
      /<link rel="stylesheet" href="[^"]*assets\/site\.css">/,
      `<style>${text}</style>`,
    );
  }
  output = output.replace(/<script src="[^"]*assets\/site\.js" defer><\/script>/, "");
  output = output.replace(/<script src="[^"]*assets\/site\.js"><\/script>/, "");
  output = output.replace(/<script src="[^"]*assets\/site-graph\.js" defer><\/script>/, "");
  output = output.replace(/<script src="[^"]*assets\/site-graph\.js"><\/script>/, "");
  output = output.replace(/src="(?:\.\/|\.\.\/)*(assets\/[^"]+)"/g, (_match, path: string) => {
    const bytes = byName.get(path);
    return bytes ? `src="data:${mimeFor(path)};base64,${base64(bytes)}"` : `src="${path}"`;
  });

  // The preview has no server behind it, so a link can only fail or replace the
  // document. Remove every target and make the anchors read as disabled.
  const doc = new DOMParser().parseFromString(output, "text/html");
  for (const control of doc.querySelectorAll(
    "[data-site-graph], [data-site-graph-panel], [data-site-theme-toggle]",
  )) {
    control.remove();
  }
  for (const anchor of doc.querySelectorAll("a")) {
    anchor.removeAttribute("href");
    anchor.removeAttribute("target");
    anchor.setAttribute("aria-disabled", "true");
    anchor.setAttribute("tabindex", "-1");
  }
  const style = doc.createElement("style");
  style.textContent =
    'a[aria-disabled="true"] { color: inherit; text-decoration: none; pointer-events: none; cursor: default; }';
  doc.head.append(style);

  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function mimeFor(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";

  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      otf: "font/otf",
      ttf: "font/ttf",
    }[extension] ?? "application/octet-stream"
  );
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary);
}

const cardPreviewUrl = ref("");
const cardPreviewAlt = ref("");
const cardPreviewLoading = ref(false);
const cardPreviewError = ref("");
const cardPreviewPage = computed(() => {
  const included = pages.value.filter((page) => visibilityOf(page) !== "private");
  const homeId = site.value.homePageId || settings.value.homePageId;
  return included.find((page) => page.id === homeId) ?? included[0] ?? null;
});
let cardPreviewRun = 0;

function clearCardPreviewUrl(): void {
  if (cardPreviewUrl.value) URL.revokeObjectURL(cardPreviewUrl.value);
  cardPreviewUrl.value = "";
}

async function refreshCardPreview(): Promise<void> {
  const run = ++cardPreviewRun;
  cardPreviewLoading.value = true;
  cardPreviewError.value = "";
  try {
    const prepared: SiteSettings = {
      ...site.value,
      wisp: { ...site.value.wisp, siteRkey: siteRkey(site.value, settings.value.name) },
    };
    const page = prepared.socialImages === "site" ? null : cardPreviewPage.value;
    const bytes = await renderSiteCardPreview(props.store, prepared, {
      baseUrl: siteBaseUrl(prepared, atprotoStatus.value.did),
      pageId: page?.id ?? null,
    });
    if (run !== cardPreviewRun) return;
    if (!bytes) throw new Error("The card preview could not be rendered.");
    const name = prepared.name.trim() || settings.value.name;
    const title = page ? pageSettings(page).title?.trim() || page.title : name;
    clearCardPreviewUrl();
    cardPreviewUrl.value = URL.createObjectURL(
      new Blob([bytes as BlobPart], { type: "image/png" }),
    );
    cardPreviewAlt.value = title === name ? name : `${title} · ${name}`;
  } catch (cause) {
    if (run !== cardPreviewRun) return;
    clearCardPreviewUrl();
    cardPreviewError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (run === cardPreviewRun) cardPreviewLoading.value = false;
  }
}

watch(
  [
    tab,
    () => site.value.socialImages,
    () => site.value.cardTemplate,
    () => site.value.cardTemplates,
    () => site.value.cardTheme,
    () => site.value.author,
    () => site.value.name,
    () => site.value.description,
    () => site.value.pages,
    () => site.value.homePageId,
    () => settings.value.homePageId,
    () => site.value.theme,
    () => pages.value,
    () => settings.value.icon,
    () => settings.value.font,
    () => settings.value.theme,
    () => settings.value.themeName,
    () => settings.value.themeCustom,
    () => atprotoStatus.value.did,
  ],
  () => {
    if (import.meta.client && tab.value === "design") void refreshCardPreview();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  cardPreviewRun++;
  clearCardPreviewUrl();
});

const cardCatalogOpen = ref(false);
const cardCatalogPageId = computed(() =>
  site.value.socialImages === "site" ? null : (cardPreviewPage.value?.id ?? null),
);
const cardTemplateDialogOpen = ref(false);
const cardTemplateFileInput = useTemplateRef<HTMLInputElement>("cardTemplateFileInput");
const editingCardTemplateId = ref<string | null>(null);
const cardTemplateName = ref("");
const cardTemplateSource = ref("");
const cardTemplateError = ref("");
const cardTemplateBusy = ref(false);

function openNewCardTemplate(): void {
  editingCardTemplateId.value = null;
  cardTemplateName.value = t("site.cardTemplateNewName");
  cardTemplateSource.value = STARTER_CARD_TEMPLATE;
  cardTemplateError.value = "";
  cardTemplateDialogOpen.value = true;
}

function editCardTemplate(ref: string): void {
  const found = findCustomCardTemplate(site.value, ref);
  if (!found) return;
  editingCardTemplateId.value = found.id;
  cardTemplateName.value = found.template.name || t("site.cardTemplateUntitled");
  cardTemplateSource.value = found.template.source;
  cardTemplateError.value = "";
  cardTemplateDialogOpen.value = true;
}

function editCatalogCardTemplate(ref: string): void {
  cardCatalogOpen.value = false;
  editCardTemplate(ref);
}

function importCardTemplate(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;

  void file
    .text()
    .then((source) => {
      editingCardTemplateId.value = null;
      cardTemplateName.value =
        file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim() || t("site.cardTemplateNewName");
      cardTemplateSource.value = source;
      cardTemplateError.value = "";
      cardTemplateDialogOpen.value = true;
    })
    .catch((cause: unknown) => {
      pushToast({
        title: cause instanceof Error ? cause.message : String(cause),
        variant: "danger",
        duration: 5000,
      });
    });
}

async function saveCardTemplate(): Promise<void> {
  if (cardTemplateBusy.value) return;
  const name = cardTemplateName.value.trim();
  const source = cardTemplateSource.value;
  cardTemplateError.value = "";
  if (!name) {
    cardTemplateError.value = t("site.cardTemplateNameRequired");
    return;
  }
  if (name.length > MAX_CARD_TEMPLATE_NAME) {
    cardTemplateError.value = t("site.cardTemplateNameTooLong", { max: MAX_CARD_TEMPLATE_NAME });
    return;
  }
  if (!source.trim()) {
    cardTemplateError.value = t("site.cardTemplateSourceRequired");
    return;
  }

  const templates = { ...(site.value.cardTemplates ?? {}) };
  const editingId = editingCardTemplateId.value;
  if (!editingId && Object.keys(templates).length >= MAX_SITE_CARD_TEMPLATES) {
    cardTemplateError.value = t("site.cardTemplateLimit", { count: MAX_SITE_CARD_TEMPLATES });
    return;
  }

  cardTemplateBusy.value = true;
  try {
    await validateSiteCardTemplate(props.store, site.value, source);
    if (editingId) {
      const previous = templates[editingId];
      templates[editingId] = previous
        ? editCustomCardTemplate(previous, name, source)
        : { name, source };
      updateSite({ cardTemplates: templates });
    } else {
      const id = createId((candidate) => Boolean(templates[candidate]));
      templates[id] = { name, source };
      updateSite({ cardTemplates: templates, cardTemplate: customCardTemplateRef(id) });
    }
    cardTemplateDialogOpen.value = false;
  } catch (cause) {
    cardTemplateError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    cardTemplateBusy.value = false;
  }
}

async function deleteCardTemplate(): Promise<void> {
  const id = editingCardTemplateId.value;
  if (!id) return;
  const ref = customCardTemplateRef(id);
  const name = site.value.cardTemplates?.[id]?.name?.trim() || t("site.cardTemplateUntitled");
  const confirmed = await confirm({
    title: t("site.cardTemplateDeleteTitle"),
    description: t("site.cardTemplateDeleteConfirm", { name }),
    confirmLabel: t("site.cardTemplateDelete"),
  });
  if (!confirmed) return;

  const templates = { ...(site.value.cardTemplates ?? {}) };
  delete templates[id];
  const nextPages = { ...site.value.pages };
  for (const [pageId, config] of Object.entries(nextPages)) {
    if (config.cardTemplate !== ref) continue;
    const { cardTemplate: _inherited, ...rest } = config;
    nextPages[pageId] = rest;
  }
  updateSite({
    cardTemplate: site.value.cardTemplate === ref ? "notebook" : site.value.cardTemplate,
    cardTemplates: templates,
    pages: nextPages,
  });
  cardTemplateDialogOpen.value = false;
}

function setPageCardTemplate(page: PageMeta, value: string): void {
  const next = { ...pageSettings(page) };
  if (value) next.cardTemplate = value as SiteCardTemplateRef;
  else delete next.cardTemplate;
  updateSite({
    pages: {
      ...site.value.pages,
      [page.id]: next,
    },
  });
}

const subdomainInput = ref("");
const customDomainInput = ref("");
const domainBusy = ref(false);
const domainError = ref("");
const domainInfo = computed(() => site.value.wisp.domainDns);
const releaseOpen = ref(false);
const releaseKind = ref<"custom" | "subdomain" | null>(null);

const domainStatusKeys = {
  none: "site.domainStatusNone",
  pending: "site.domainStatusPending",
  verified: "site.domainStatusVerified",
  error: "site.domainStatusError",
} as const;
const domainStatusTones = {
  none: "neutral",
  pending: "warning",
  verified: "ok",
  error: "danger",
} as const;
const domainStatusLabel = computed(() => t(domainStatusKeys[site.value.wisp.domainStatus]));
const domainStatusTone = computed(() => domainStatusTones[site.value.wisp.domainStatus]);
const activeDomain = computed(
  () =>
    site.value.wisp.customDomain ||
    (site.value.wisp.subdomain ? `${site.value.wisp.subdomain}.wisp.place` : ""),
);
const activeDomainUrl = computed(() => (activeDomain.value ? `https://${activeDomain.value}` : ""));
const deployedOnDomain = computed(
  () =>
    Boolean(site.value.wisp.lastDeploy) &&
    Boolean(activeDomain.value) &&
    site.value.wisp.lastDeploy?.url === activeDomainUrl.value,
);
const customDomainSteps = computed(() => {
  const claimed = Boolean(site.value.wisp.customDomain);
  const verified = site.value.wisp.domainStatus === "verified";

  return [
    {
      label: t("site.domainStepClaim"),
      state: claimed ? "done" : "current",
    },
    {
      label: t("site.domainStepDns"),
      state: !claimed ? "pending" : verified ? "done" : "current",
    },
    {
      label: t("site.domainStepVerify"),
      state: verified ? "done" : "pending",
    },
  ] as const;
});

function domainClient() {
  const atprotoValue = atproto.value;
  if (!atprotoValue) throw new Error(t("site.signInFirst"));
  const session = atprotoValue.requireSession();

  return wispClient(site.value, session, wispRequest);
}

async function claimSubdomain(): Promise<void> {
  const label = subdomainInput.value.trim().toLowerCase();
  if (!label) return;
  domainBusy.value = true;
  domainError.value = "";
  try {
    const key = siteRkey(site.value, settings.value.name);
    const result = await domainClient().domains.claimSubdomain(label, key);
    updateWisp({
      siteRkey: key,
      subdomain: result.domain?.replace(/\.wisp\.place$/, "") || label,
      domainStatus: result.status === "verified" ? "verified" : "pending",
      domainError: "",
      lastDeploy: site.value.wisp.lastDeploy,
    });
    subdomainInput.value = "";
    pushToast({ titleKey: "site.domainClaimed", variant: "ok", duration: 3000 });
  } catch (cause) {
    domainError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    domainBusy.value = false;
  }
}

async function claimCustomDomain(): Promise<void> {
  const domain = customDomainInput.value.trim().toLowerCase();
  if (!domain) return;
  domainBusy.value = true;
  domainError.value = "";
  try {
    const key = siteRkey(site.value, settings.value.name);
    const result = await domainClient().domains.claimCustom(domain, key);
    updateWisp({
      siteRkey: key,
      customDomain: result.domain || domain,
      domainStatus: result.status === "verified" ? "verified" : "pending",
      domainDns:
        result.txtName && result.txtValue
          ? {
              txtName: result.txtName,
              txtValue: result.txtValue,
              cnameTarget: result.cnameTarget ?? "",
            }
          : null,
    });
    customDomainInput.value = "";
  } catch (cause) {
    domainError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    domainBusy.value = false;
  }
}

async function refreshDomain(): Promise<void> {
  const domain = site.value.wisp.customDomain || site.value.wisp.subdomain;
  if (!domain) return;
  domainBusy.value = true;
  domainError.value = "";
  try {
    const status = await domainClient().domains.status(
      site.value.wisp.customDomain || `${site.value.wisp.subdomain}.wisp.place`,
    );
    updateWisp({
      domainStatus: status.verified || status.status === "verified" ? "verified" : "pending",
      domainError: status.lastError ?? "",
    });
  } catch (cause) {
    domainError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    domainBusy.value = false;
  }
}

/** Attach a domain that was already claimed through wisp.place's own dashboard. */
async function checkExistingCustomDomain(): Promise<void> {
  const domain = customDomainInput.value.trim().toLowerCase();
  if (!domain) return;
  domainBusy.value = true;
  domainError.value = "";
  try {
    const status = await domainClient().domains.status(domain);
    const verified = status.verified || status.status === "verified";
    if (!verified && status.status !== "alreadyClaimed") {
      domainError.value = t("site.domainNotClaimed");
      return;
    }
    const key = siteRkey(site.value, settings.value.name);
    if (status.siteRkey && status.siteRkey !== key) {
      domainError.value = t("site.domainOtherSite", { site: status.siteRkey });
      return;
    }
    updateWisp({
      customDomain: domain,
      domainStatus: verified ? "verified" : "pending",
      domainDns: null,
      domainError: status.lastError ?? "",
    });
    customDomainInput.value = "";
    pushToast({ titleKey: "site.domainClaimed", variant: "ok", duration: 3000 });
  } catch (cause) {
    domainError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    domainBusy.value = false;
  }
}

function askRelease(kind: "custom" | "subdomain"): void {
  releaseKind.value = kind;
  releaseOpen.value = true;
}

async function confirmRelease(): Promise<void> {
  const kind = releaseKind.value;
  releaseKind.value = null;
  if (!kind) return;
  await releaseDomain(kind);
}

async function publishWithDomain(): Promise<void> {
  selectTab("publish");
  await nextTick();
  await onPublish();
}

watch(tab, (value) => {
  if (value !== "domain" || domainBusy.value || !atprotoStatus.value.signedIn) return;
  if (site.value.wisp.domainStatus === "pending" && activeDomain.value) void refreshDomain();
});

async function releaseDomain(kind: "custom" | "subdomain"): Promise<void> {
  const domain =
    kind === "custom"
      ? site.value.wisp.customDomain
      : site.value.wisp.subdomain
        ? `${site.value.wisp.subdomain}.wisp.place`
        : "";
  if (!domain) return;
  domainBusy.value = true;
  domainError.value = "";
  try {
    await domainClient().domains.deleteDomain(domain);
    const shared = sharedUrl.value;
    const lastDeploy = site.value.wisp.lastDeploy
      ? { ...site.value.wisp.lastDeploy, url: shared }
      : null;
    updateWisp(
      kind === "custom"
        ? {
            customDomain: "",
            domainStatus: site.value.wisp.subdomain ? "verified" : "none",
            domainDns: null,
            domainError: "",
            lastDeploy,
          }
        : {
            subdomain: "",
            domainStatus: site.value.wisp.customDomain ? "verified" : "none",
            domainDns: null,
            domainError: "",
            lastDeploy,
          },
    );
  } catch (cause) {
    domainError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    domainBusy.value = false;
  }
}

function copy(value: string): Promise<void> {
  if (!value) return Promise.resolve();
  return navigator.clipboard.writeText(value).then(() => {
    pushToast({ titleKey: "common.copied", variant: "ok", duration: 1800 });
  });
}
</script>

<template>
  <section class="site-view">
    <header class="site-view__header">
      <div class="site-view__header-inner">
        <div class="site-view__heading">
          <slot name="nav-toggle" />
          <slot name="scope" />
          <div class="site-view__title-group">
            <!-- <MsIcon name="public" :size="24" /> -->
            <div class="site-view__title-copy">
              <h1 class="site-view__title">{{ $t("site.title") }}</h1>
            </div>
          </div>
        </div>
        <UiIconButton
          class="site-view__close"
          icon="close"
          variant="ghost"
          :label="$t('common.close')"
          @click="emit('close')"
        />
      </div>
    </header>

    <div ref="siteView" class="site-view__body">
      <div class="site-view__content">
        <div v-if="displayUrl" class="site-view__address">
          <UiBadge
            :tone="site.wisp.lastDeploy ? 'ok' : 'neutral'"
            size="default"
            class="site-view__address-status"
          >
            <span v-if="site.wisp.lastDeploy" class="site-view__live-dot" aria-hidden="true" />
            {{ site.wisp.lastDeploy ? $t("site.live") : $t("site.draft") }}
          </UiBadge>
          <div class="site-view__address-copy">
            <span class="site-view__address-label">{{ $t("site.publicUrl") }}</span>
            <code class="site-view__address-url" :title="displayUrl">{{ displayUrl }}</code>
          </div>
          <div class="site-view__address-actions">
            <UiIconButton
              icon="content_copy"
              :label="$t('site.copyUrl')"
              :size="20"
              @click="copy(displayUrl)"
            />
            <UiIconButton
              v-if="openSiteUrl"
              icon="open_in_new"
              :label="$t('site.openSite')"
              :size="20"
              @click="openExternal(openSiteUrl)"
            />
          </div>
        </div>

        <div class="site-view__layout">
          <div class="site-view__tabs" role="tablist" :aria-label="$t('site.title')">
            <button
              v-for="entry in siteTabs"
              :key="entry.id"
              type="button"
              class="site-view__tab"
              :class="{ 'site-view__tab--active': tab === entry.id }"
              role="tab"
              :aria-selected="tab === entry.id"
              @click="selectTab(entry.id)"
            >
              <span class="site-view__tab-icon">
                <MsIcon :name="entry.icon" :size="20" />
              </span>
              <span class="site-view__tab-copy">
                <span class="site-view__tab-label">{{ entry.label }}</span>
                <!-- <span class="site-view__tab-hint">{{ entry.hint }}</span> -->
              </span>
              <UiBadge
                v-if="entry.id === 'pages' && includedCount"
                :tone="tab === entry.id ? 'accent' : 'neutral'"
                :variant="tab === entry.id ? 'solid' : 'soft'"
              >
                {{ includedCount }}
              </UiBadge>
              <UiBadge v-else-if="entry.id === 'publish' && site.wisp.lastDeploy" tone="ok">
                {{ $t("site.live") }}
              </UiBadge>
              <UiBadge
                v-else-if="entry.id === 'publish' && includedCount"
                :tone="tab === entry.id ? 'accent' : 'neutral'"
                :variant="tab === entry.id ? 'solid' : 'soft'"
              >
                {{ includedCount }}
              </UiBadge>
            </button>
          </div>

          <div class="site-view__main">
            <section v-if="!atprotoStatus.signedIn" class="site-signin">
              <div class="site-signin__intro">
                <span class="site-signin__icon"><MsIcon name="account_circle" :size="24" /></span>
                <div>
                  <h2>{{ $t("site.signInTitle") }}</h2>
                  <p>{{ $t("site.signInBody") }}</p>
                </div>
              </div>
              <UiButton variant="primary" @click="accountDialog.show('signin')">
                {{ $t("account.signIn") }}
              </UiButton>
            </section>

            <p v-if="atprotoStatus.signedIn && !publishingReady" class="site-view__note">
              {{ $t("site.scopeHint") }}
              <UiButton variant="plain" :disabled="busy" @click="reconnectForPublishing">
                {{ $t("site.reconnect") }}
              </UiButton>
            </p>

            <div v-if="tab === 'pages'" class="site-view__panel">
              <div class="site-pages__toolbar">
                <UiTextField
                  ref="pageSearch"
                  v-model="pageQuery"
                  class="site-pages__search"
                  :label="$t('site.searchPages')"
                  :placeholder="$t('site.searchPages')"
                >
                  <template #leading><MsIcon name="search" :size="20" /></template>
                </UiTextField>
                <div class="site-pages__filters" role="group" :aria-label="$t('site.filterPages')">
                  <button
                    v-for="filter in pageFilters"
                    :key="filter.value"
                    type="button"
                    class="site-pages__filter"
                    :class="{ 'site-pages__filter--active': pageFilter === filter.value }"
                    :aria-pressed="pageFilter === filter.value"
                    @click="pageFilter = filter.value as PageFilter"
                  >
                    {{ filter.label }}
                    <span>{{ filter.count }}</span>
                  </button>
                </div>
              </div>

              <div class="site-pages__bulk">
                <span class="site-view__count">
                  {{
                    $t("site.showingPages", {
                      shown: filteredPages.length,
                      total: pages.length,
                    })
                  }}
                </span>
                <div class="site-view__toolbar-actions">
                  <UiButton
                    variant="plain"
                    icon="visibility"
                    :disabled="!filteredPages.length"
                    @click="setVisibilityShown('included')"
                  >
                    {{ $t("site.includeShown") }}
                  </UiButton>
                  <UiButton
                    variant="plain"
                    icon="visibility_off"
                    :disabled="!filteredPages.length"
                    @click="setVisibilityShown('private')"
                  >
                    {{ $t("site.excludeShown") }}
                  </UiButton>
                </div>
              </div>

              <div class="site-pages__defaults">
                <label class="site-view__field site-view__field--inline">
                  <span class="site-view__label">
                    {{ $t("site.defaultVisibility") }}
                    <p class="site-view__hint">{{ $t("site.defaultVisibilityHint") }}</p>
                  </span>

                  <UiSelect
                    :model-value="site.defaultVisibility"
                    :options="visibilityOptions"
                    :label="$t('site.defaultVisibility')"
                    @update:model-value="
                      updateSite({ defaultVisibility: $event as SiteVisibility })
                    "
                  />
                </label>
              </div>

              <ul v-if="filteredPages.length" class="site-pages">
                <li
                  v-for="page in filteredPages"
                  :key="page.id"
                  class="site-page"
                  :class="{ 'site-page--included': visibilityOf(page) !== 'private' }"
                >
                  <div class="site-page__main">
                    <UiCheckbox
                      class="site-page__include"
                      :model-value="visibilityOf(page) !== 'private'"
                      @update:model-value="toggleIncluded(page, $event)"
                    >
                      <span class="site-page__identity">
                        <span
                          class="site-page__title"
                          :title="pageSettings(page).title || page.title"
                          >{{ pageSettings(page).title || page.title }}</span
                        >
                        <span class="site-page__path" :title="page.path">{{ page.path }}</span>
                      </span>
                    </UiCheckbox>
                    <div class="site-page__controls">
                      <UiSelect
                        :model-value="visibilityOf(page)"
                        :options="visibilityOptions"
                        :label="$t('site.pageVisibility', { title: page.title })"
                        @update:model-value="setVisibility(page, $event as SiteVisibility)"
                      />
                      <UiIconButton
                        icon="open_in_new"
                        :label="$t('site.openPage')"
                        :size="20"
                        @click="emit('openPage', page.id)"
                      />
                    </div>
                  </div>
                  <UiCollapsible
                    v-if="visibilityOf(page) !== 'private'"
                    class="site-page__advanced"
                    :label="$t('site.pageOptions')"
                  >
                    <div class="site-page__grid">
                      <label class="site-view__field">
                        <span>{{ $t("site.customPath") }}</span>
                        <UiTextField
                          :value="pageSettings(page).slug ?? ''"
                          :placeholder="page.path.replace(/\.typ$/, '')"
                          @change="
                            updatePage(page, { slug: ($event.target as HTMLInputElement).value })
                          "
                        />
                      </label>
                      <label class="site-view__field">
                        <span>{{ $t("site.description") }}</span>
                        <UiTextField
                          :value="pageSettings(page).description ?? ''"
                          :placeholder="page.description ?? ''"
                          @change="
                            updatePage(page, {
                              description: ($event.target as HTMLInputElement).value,
                            })
                          "
                        />
                      </label>
                      <label class="site-view__field">
                        <span>{{ $t("site.pageTitle") }}</span>
                        <UiTextField
                          :value="pageSettings(page).title ?? ''"
                          :placeholder="page.title"
                          @change="
                            updatePage(page, { title: ($event.target as HTMLInputElement).value })
                          "
                        />
                      </label>
                      <label class="site-view__field">
                        <span>{{ $t("site.pageCardTemplate") }}</span>
                        <UiSelect
                          :model-value="pageSettings(page).cardTemplate ?? PAGE_CARD_TEMPLATE_SITE"
                          :options="pageCardTemplateOptions"
                          :label="$t('site.pageCardTemplate')"
                          @update:model-value="
                            setPageCardTemplate(
                              page,
                              $event === PAGE_CARD_TEMPLATE_SITE ? '' : $event,
                            )
                          "
                        />
                      </label>
                      <div class="site-view__field">
                        <span>{{ $t("site.pageTags") }}</span>
                        <UiTagsInput
                          :model-value="pageSettings(page).tags ?? page.tags"
                          :label="$t('site.pageTags')"
                          @update:model-value="updatePage(page, { tags: $event })"
                        />
                      </div>
                    </div>
                    <div class="site-page__checks">
                      <UiCheckbox
                        class="site-page__check"
                        :model-value="pageSettings(page).hiddenFromNav ?? false"
                        :label="$t('site.hideFromNav')"
                        @update:model-value="updatePage(page, { hiddenFromNav: $event })"
                      />
                      <UiCheckbox
                        class="site-page__check"
                        :model-value="pageSettings(page).includeInSearch ?? true"
                        :label="$t('site.includeInSearch')"
                        @update:model-value="updatePage(page, { includeInSearch: $event })"
                      />
                      <UiCheckbox
                        class="site-page__check"
                        :model-value="pageSettings(page).includeInFeed ?? true"
                        :label="$t('site.includeInFeed')"
                        @update:model-value="updatePage(page, { includeInFeed: $event })"
                      />
                    </div>
                  </UiCollapsible>
                </li>
              </ul>
              <p v-else class="site-pages__empty">{{ $t("site.noPagesMatch") }}</p>
            </div>

            <div v-else-if="tab === 'design'" class="site-view__panel">
              <div class="site-view__grid">
                <label class="site-view__field">
                  <span>{{ $t("site.name") }}</span>
                  <UiTextField
                    :value="site.name"
                    :placeholder="settings.name"
                    @change="updateSite({ name: ($event.target as HTMLInputElement).value })"
                  />
                </label>
                <label class="site-view__field">
                  <span>{{ $t("site.slug") }}</span>
                  <UiTextField
                    :value="site.slug"
                    :disabled="Boolean(site.wisp.lastDeploy)"
                    :placeholder="$t('site.slugPlaceholder')"
                    @change="updateSite({ slug: ($event.target as HTMLInputElement).value })"
                  />
                </label>
                <label class="site-view__field site-view__field--wide">
                  <span>{{ $t("site.description") }}</span>
                  <UiTextField
                    :value="site.description"
                    :placeholder="$t('site.descriptionPlaceholder')"
                    @change="updateSite({ description: ($event.target as HTMLInputElement).value })"
                  />
                </label>
                <label class="site-view__field">
                  <span>{{ $t("site.homePage") }}</span>
                  <UiSelect
                    :model-value="site.homePageId ?? GENERATED_HOME"
                    :options="homeOptions"
                    :label="$t('site.homePage')"
                    @update:model-value="
                      updateSite({ homePageId: $event === GENERATED_HOME ? null : $event })
                    "
                  />
                </label>
                <label class="site-view__field">
                  <span>{{ $t("site.theme") }}</span>
                  <UiSelect
                    :model-value="site.theme"
                    :options="themeOptions"
                    :label="$t('site.theme')"
                    @update:model-value="updateSite({ theme: $event as SiteSettings['theme'] })"
                  />
                </label>
                <label class="site-view__field">
                  <span>{{ $t("site.navigation") }}</span>
                  <UiSelect
                    :model-value="site.navigation"
                    :options="navigationOptions"
                    :label="$t('site.navigation')"
                    @update:model-value="
                      updateSite({ navigation: $event as SiteSettings['navigation'] })
                    "
                  />
                </label>
                <label class="site-view__field">
                  <span>{{ $t("site.layout") }}</span>
                  <UiSelect
                    :model-value="site.layout ?? 'docs'"
                    :options="layoutOptions"
                    :label="$t('site.layout')"
                    @update:model-value="updateSite({ layout: $event as SiteSettings['layout'] })"
                  />
                </label>
              </div>
              <p v-if="site.wisp.lastDeploy" class="site-view__hint">
                {{ $t("site.slugChangeHint") }}
              </p>

              <div class="site-view__switches">
                <UiSwitchCard
                  :model-value="site.showSearch"
                  :label="$t('site.showSearch')"
                  :hint="$t('site.showSearchHint')"
                  @update:model-value="updateSite({ showSearch: $event })"
                />
                <UiSwitchCard
                  :model-value="site.showToc"
                  :label="$t('site.showToc')"
                  :hint="$t('site.showTocHint')"
                  @update:model-value="updateSite({ showToc: $event })"
                />
                <UiSwitchCard
                  :model-value="site.showDates"
                  :label="$t('site.showDates')"
                  :hint="$t('site.showDatesHint')"
                  @update:model-value="updateSite({ showDates: $event })"
                />
                <UiSwitchCard
                  :model-value="site.showIcons"
                  :label="$t('site.showIcons')"
                  :hint="$t('site.showIconsHint')"
                  @update:model-value="updateSite({ showIcons: $event })"
                />
                <UiSwitchCard
                  :model-value="site.showGraph"
                  :label="$t('site.showGraph')"
                  :hint="$t('site.showGraphHint')"
                  @update:model-value="updateSite({ showGraph: $event })"
                />
                <UiSwitchCard
                  :model-value="site.showFooter !== false"
                  :label="$t('site.showFooter')"
                  :hint="$t('site.showFooterHint')"
                  @update:model-value="updateSite({ showFooter: $event })"
                />
                <UiSwitchCard
                  v-if="site.showFooter !== false"
                  :model-value="site.showFooterName !== false"
                  :label="$t('site.showFooterName')"
                  :hint="$t('site.showFooterNameHint')"
                  @update:model-value="updateSite({ showFooterName: $event })"
                />
                <UiSwitchCard
                  :model-value="site.preserveNewlines"
                  :label="$t('site.preserveNewlines')"
                  :hint="$t('site.preserveNewlinesHint')"
                  @update:model-value="updateSite({ preserveNewlines: $event })"
                />
                <UiSwitchCard
                  :model-value="site.includeSitemap"
                  :label="$t('site.includeSitemap')"
                  :hint="$t('site.includeSitemapHint')"
                  @update:model-value="updateSite({ includeSitemap: $event })"
                />
                <UiSwitchCard
                  :model-value="site.includeFeed"
                  :label="$t('site.includeFeed')"
                  :hint="$t('site.includeFeedHint')"
                  @update:model-value="updateSite({ includeFeed: $event })"
                />
                <UiSwitchCard
                  :model-value="site.standard.enabled"
                  :label="$t('site.standardEnabled')"
                  :hint="$t('site.standardEnabledHint')"
                  @update:model-value="updateStandard({ enabled: $event })"
                />
                <UiSwitchCard
                  v-if="site.standard.enabled"
                  :model-value="site.standard.showInDiscover"
                  :label="$t('site.showInDiscover')"
                  :hint="$t('site.showInDiscoverHint')"
                  @update:model-value="updateStandard({ showInDiscover: $event })"
                />
              </div>

              <section class="site-card-settings">
                <div class="site-card-settings__head">
                  <h2>{{ $t("site.socialImages") }}</h2>
                  <p class="site-view__hint">{{ $t("site.socialImagesHint") }}</p>
                </div>
                <div class="site-view__grid">
                  <label class="site-view__field">
                    <span>{{ $t("site.socialImages") }}</span>
                    <UiSelect
                      :model-value="site.socialImages ?? 'page'"
                      :options="socialImageOptions"
                      :label="$t('site.socialImages')"
                      @update:model-value="
                        updateSite({ socialImages: $event as SiteSettings['socialImages'] })
                      "
                    />
                  </label>
                  <label class="site-view__field">
                    <span>{{ $t("site.cardTheme") }}</span>
                    <UiSelect
                      :model-value="site.cardTheme ?? 'match'"
                      :options="cardThemeOptions"
                      :label="$t('site.cardTheme')"
                      @update:model-value="
                        updateSite({ cardTheme: $event as SiteSettings['cardTheme'] })
                      "
                    />
                  </label>
                  <label class="site-view__field site-view__field--wide">
                    <span>{{ $t("site.cardAuthor") }}</span>
                    <UiTextField
                      :value="site.author ?? ''"
                      :placeholder="$t('site.cardAuthorPlaceholder')"
                      @change="updateSite({ author: ($event.target as HTMLInputElement).value })"
                    />
                  </label>
                  <div class="site-view__field site-view__field--wide">
                    <span>{{ $t("site.cardTemplate") }}</span>
                    <div class="site-card-template-row">
                      <UiSelect
                        :model-value="site.cardTemplate ?? 'notebook'"
                        :options="cardTemplateOptions"
                        :label="$t('site.cardTemplate')"
                        @update:model-value="
                          updateSite({ cardTemplate: $event as SiteSettings['cardTemplate'] })
                        "
                      />
                      <!-- <UiButton variant="plain" icon="storefront" @click="cardCatalogOpen = true">
                        {{ $t("site.cardTemplateBrowse") }}
                      </UiButton> -->
                      <UiButton variant="plain" icon="add" @click="openNewCardTemplate">
                        {{ $t("site.cardTemplateNew") }}
                      </UiButton>
                      <UiButton
                        variant="plain"
                        icon="upload_file"
                        @click="cardTemplateFileInput?.click()"
                      >
                        {{ $t("site.cardTemplateImport") }}
                      </UiButton>
                      <UiButton
                        v-if="selectedCustomCardTemplate"
                        variant="plain"
                        icon="edit"
                        @click="editCardTemplate(site.cardTemplate)"
                      >
                        {{ $t("site.cardTemplateEdit") }}
                      </UiButton>
                    </div>
                    <input
                      ref="cardTemplateFileInput"
                      class="site-card-template-file"
                      type="file"
                      accept=".typ,text/plain,.txt"
                      hidden
                      @change="importCardTemplate"
                    />
                  </div>
                </div>
                <p class="site-view__hint">{{ $t("site.cardTemplateHint") }}</p>
                <div class="site-card-preview">
                  <span class="site-card-preview__label">{{ $t("site.cardPreview") }}</span>
                  <div class="site-card-preview__frame">
                    <img
                      v-if="cardPreviewUrl"
                      :src="cardPreviewUrl"
                      :alt="cardPreviewAlt"
                      width="1200"
                      height="630"
                    />
                    <p v-else-if="cardPreviewError" class="site-card-preview__error" role="alert">
                      {{ cardPreviewError }}
                    </p>
                    <p v-else class="site-card-preview__placeholder">
                      {{
                        cardPreviewLoading
                          ? $t("site.cardPreviewLoading")
                          : $t("site.cardPreviewUnavailable")
                      }}
                    </p>
                  </div>
                </div>
              </section>

              <UiCollapsible class="site-view__advanced" :label="$t('site.advanced')">
                <div class="site-view__grid">
                  <label class="site-view__field">
                    <span>{{ $t("site.serviceUrl") }}</span>
                    <UiTextField
                      :value="site.wisp.serviceUrl"
                      placeholder="https://wisp.place"
                      @change="
                        updateWisp({ serviceUrl: ($event.target as HTMLInputElement).value })
                      "
                    />
                  </label>
                  <label class="site-view__field">
                    <span>{{ $t("site.serviceDid") }}</span>
                    <UiTextField
                      :value="site.wisp.serviceDid"
                      placeholder="did:web:wisp.place"
                      @change="
                        updateWisp({ serviceDid: ($event.target as HTMLInputElement).value })
                      "
                    />
                  </label>
                </div>
              </UiCollapsible>
            </div>

            <div v-else-if="tab === 'domain'" class="site-view__panel">
              <section class="site-domain-card site-domain-card--address">
                <div class="site-domain-card__head">
                  <span class="site-domain-card__icon"><MsIcon name="link" :size="22" /></span>
                  <div class="site-domain-card__copy">
                    <h2>{{ $t("site.sharedUrl") }}</h2>
                    <p class="site-view__hint">{{ $t("site.sharedUrlHint") }}</p>
                  </div>
                </div>
                <UiCodeBlock v-if="sharedUrl" :text="sharedUrl" :label="$t('site.copy')">
                  <template v-if="openSiteUrl" #actions>
                    <UiIconButton
                      icon="open_in_new"
                      :label="$t('site.openSite')"
                      @click="openExternal(openSiteUrl)"
                    />
                  </template>
                </UiCodeBlock>
                <p v-else class="site-view__hint">{{ $t("site.notPublished") }}</p>
              </section>

              <section class="site-domain-card">
                <div class="site-domain-card__head">
                  <span class="site-domain-card__icon"><MsIcon name="dns" :size="22" /></span>
                  <div class="site-domain-card__copy">
                    <h2>{{ $t("site.wispSubdomain") }}</h2>
                    <p class="site-view__hint">{{ $t("site.wispSubdomainHint") }}</p>
                  </div>
                  <UiBadge
                    v-if="site.wisp.subdomain && !site.wisp.customDomain"
                    :tone="domainStatusTone"
                    size="default"
                    class="site-domain__status"
                  >
                    {{ domainStatusLabel }}
                  </UiBadge>
                </div>
                <div v-if="site.wisp.subdomain" class="site-domain__record">
                  <div class="site-view__copy-row">
                    <code>{{ site.wisp.subdomain }}.wisp.place</code>
                    <UiIconButton
                      icon="content_copy"
                      :label="$t('site.copy')"
                      :size="20"
                      @click="copy(`${site.wisp.subdomain}.wisp.place`)"
                    />
                    <UiButton
                      v-if="!site.wisp.customDomain"
                      variant="plain"
                      icon="refresh"
                      :disabled="domainBusy"
                      @click="refreshDomain"
                    >
                      {{ $t("site.checkDomain") }}
                    </UiButton>
                    <UiButton
                      variant="plain"
                      icon="link_off"
                      :disabled="domainBusy"
                      @click="askRelease('subdomain')"
                    >
                      {{ $t("site.release") }}
                    </UiButton>
                  </div>
                </div>
                <div v-else class="site-view__inline-form">
                  <UiTextField
                    v-model="subdomainInput"
                    :label="$t('site.wispSubdomain')"
                    placeholder="notes"
                    autocapitalize="none"
                    spellcheck="false"
                  >
                    <template #trailing>
                      <span class="site-domain__suffix">.wisp.place</span>
                    </template>
                  </UiTextField>
                  <UiButton
                    variant="primary"
                    :disabled="domainBusy || !atprotoStatus.signedIn || !publishingReady"
                    @click="claimSubdomain"
                  >
                    {{ $t("site.claimSubdomain") }}
                  </UiButton>
                </div>
              </section>

              <section class="site-domain-card">
                <div class="site-domain-card__head">
                  <span class="site-domain-card__icon"><MsIcon name="language" :size="22" /></span>
                  <div class="site-domain-card__copy">
                    <h2>{{ $t("site.customDomain") }}</h2>
                    <p class="site-view__hint">{{ $t("site.customDomainHint") }}</p>
                  </div>
                  <UiBadge
                    v-if="site.wisp.customDomain"
                    :tone="domainStatusTone"
                    size="default"
                    class="site-domain__status"
                  >
                    {{ domainStatusLabel }}
                  </UiBadge>
                </div>

                <div v-if="!site.wisp.customDomain" class="site-domain__claim">
                  <div class="site-view__inline-form">
                    <UiTextField
                      v-model="customDomainInput"
                      :label="$t('site.customDomain')"
                      placeholder="notes.example.com"
                      autocapitalize="none"
                      spellcheck="false"
                    />
                    <UiButton
                      variant="primary"
                      :disabled="domainBusy || !atprotoStatus.signedIn || !publishingReady"
                      @click="claimCustomDomain"
                    >
                      {{ $t("site.claimCustomDomain") }}
                    </UiButton>
                    <UiButton
                      variant="plain"
                      :disabled="domainBusy || !atprotoStatus.signedIn || !publishingReady"
                      @click="checkExistingCustomDomain"
                    >
                      {{ $t("site.checkDomain") }}
                    </UiButton>
                  </div>
                  <p class="site-view__hint">{{ $t("site.customDomainSteps") }}</p>
                </div>

                <template v-else>
                  <div class="site-domain__steps">
                    <div
                      v-for="(step, index) in customDomainSteps"
                      :key="step.label"
                      class="site-domain__step"
                      :class="`site-domain__step--${step.state}`"
                    >
                      <span class="site-domain__step-mark">
                        <MsIcon v-if="step.state === 'done'" name="check" :size="16" />
                        <template v-else>{{ index + 1 }}</template>
                      </span>
                      <span>{{ step.label }}</span>
                    </div>
                  </div>

                  <UiCodeBlock :text="site.wisp.customDomain" :label="$t('site.copy')">
                    <template v-if="deployedOnDomain" #actions>
                      <UiIconButton
                        icon="open_in_new"
                        :label="$t('site.openSite')"
                        @click="openExternal(`https://${site.wisp.customDomain}`)"
                      />
                    </template>
                  </UiCodeBlock>

                  <div
                    v-if="domainInfo && site.wisp.domainStatus !== 'verified'"
                    class="site-domain__dns"
                  >
                    <div class="site-domain__dns-head">
                      <h3>{{ $t("site.dnsRecords") }}</h3>
                      <p>{{ $t("site.dnsInstructions") }}</p>
                    </div>
                    <div class="site-domain__dns-row">
                      <span>TXT</span>
                      <code>{{ domainInfo.txtName }}</code>
                      <UiIconButton
                        icon="content_copy"
                        :label="$t('site.copy')"
                        :size="20"
                        @click="copy(domainInfo.txtName)"
                      />
                    </div>
                    <div class="site-domain__dns-row">
                      <span>TXT</span>
                      <code>{{ domainInfo.txtValue }}</code>
                      <UiIconButton
                        icon="content_copy"
                        :label="$t('site.copy')"
                        :size="20"
                        @click="copy(domainInfo.txtValue)"
                      />
                    </div>
                    <div v-if="domainInfo.cnameTarget" class="site-domain__dns-row">
                      <span>CNAME</span>
                      <code>{{ domainInfo.cnameTarget }}</code>
                      <UiIconButton
                        icon="content_copy"
                        :label="$t('site.copy')"
                        :size="20"
                        @click="copy(domainInfo.cnameTarget)"
                      />
                    </div>
                  </div>

                  <p v-if="site.wisp.domainStatus === 'pending'" class="site-view__hint">
                    {{ $t("site.domainPendingHint") }}
                  </p>
                  <p
                    v-if="site.wisp.domainStatus === 'verified' && !deployedOnDomain"
                    class="site-view__hint"
                  >
                    {{ $t("site.domainVerifiedHint") }}
                  </p>
                  <p
                    v-if="site.wisp.domainStatus === 'verified' && publishBlockReason"
                    class="site-view__hint"
                  >
                    {{ publishBlockReason }}
                  </p>

                  <div class="site-view__toolbar-actions">
                    <UiButton
                      variant="plain"
                      icon="refresh"
                      :disabled="domainBusy"
                      @click="refreshDomain"
                    >
                      {{ $t("site.checkDomain") }}
                    </UiButton>
                    <UiButton
                      v-if="publisherMismatch"
                      variant="plain"
                      icon="fork_right"
                      :disabled="busy"
                      @click="forkOpen = true"
                    >
                      {{ $t("site.forkToCurrent") }}
                    </UiButton>
                    <UiButton
                      v-if="site.wisp.domainStatus === 'verified'"
                      variant="primary"
                      icon="cloud_upload"
                      :disabled="publishDisabled"
                      @click="publishWithDomain"
                    >
                      {{ deployedOnDomain ? $t("site.republish") : $t("site.publishWithDomain") }}
                    </UiButton>
                    <UiButton
                      variant="plain"
                      icon="link_off"
                      :disabled="domainBusy"
                      @click="askRelease('custom')"
                    >
                      {{ $t("site.release") }}
                    </UiButton>
                  </div>
                </template>
              </section>
              <p v-if="domainError" class="site-view__error" role="alert">{{ domainError }}</p>
            </div>

            <div v-else class="site-view__panel">
              <section
                class="site-selection-card"
                :class="{ 'site-selection-card--empty': !includedCount }"
              >
                <div class="site-selection-card__copy">
                  <h2>{{ $t("site.selectedPages") }}</h2>
                  <p v-if="includedCount" class="site-view__hint">
                    {{ $t("site.publishSummary", { pages: includedCount, public: publicCount }) }}
                  </p>
                  <p v-else class="site-view__hint">{{ $t("site.selectPagesHint") }}</p>
                  <div v-if="includedPages.length" class="site-selection-card__chips">
                    <UiChip
                      v-for="page in includedPages.slice(0, 8)"
                      :key="page.id"
                      class="site-selection-chip"
                    >
                      {{ pageSettings(page).title || page.title }}
                    </UiChip>
                    <UiChip v-if="includedPages.length > 8" class="site-selection-chip">
                      +{{ includedPages.length - 8 }}
                    </UiChip>
                  </div>
                </div>
                <UiButton
                  :variant="includedCount ? 'plain' : 'primary'"
                  :icon="includedCount ? 'edit' : 'checklist'"
                  @click="editSelection"
                >
                  {{ includedCount ? $t("site.editSelection") : $t("site.choosePages") }}
                </UiButton>
              </section>

              <section v-if="publisherMismatch" class="site-publish-card site-publish-card--owner">
                <div class="site-publish__owner">
                  <div class="site-publish__owner-copy">
                    <span class="site-publish__owner-icon">
                      <MsIcon name="warning" :size="24" />
                    </span>
                    <div>
                      <h2>{{ $t("site.publisherMismatchTitle") }}</h2>
                      <p class="site-view__hint">
                        {{
                          $t("site.publisherMismatchHint", {
                            did: site.wisp.publisherDid,
                          })
                        }}
                      </p>
                    </div>
                  </div>
                  <UiButton
                    variant="primary"
                    icon="fork_right"
                    :disabled="busy"
                    @click="forkOpen = true"
                  >
                    {{ $t("site.forkToCurrent") }}
                  </UiButton>
                </div>
              </section>

              <section
                class="site-publish-card site-publish-card--hero"
                :class="{ 'site-publish-card--blocked': publishDisabled }"
              >
                <div class="site-publish__hero">
                  <div class="site-publish__hero-copy">
                    <span class="site-publish__hero-icon"
                      ><MsIcon name="cloud_upload" :size="28"
                    /></span>
                    <div>
                      <h2>{{ $t("site.publishTitle") }}</h2>
                      <p class="site-view__hint">{{ $t("site.publishHeroHint") }}</p>
                    </div>
                  </div>
                </div>

                <p v-if="publishBlockReason" class="site-publish__blocked">
                  {{ publishBlockReason }}
                </p>
                <p v-if="site.wisp.lastDeploy" class="site-view__hint">
                  {{
                    $t("site.lastPublished", {
                      date: new Date(site.wisp.lastDeploy.deployedAt).toLocaleString(),
                      files: site.wisp.lastDeploy.fileCount,
                    })
                  }}
                </p>

                <div v-if="openSiteUrl" class="site-publish__live">
                  <span class="site-publish__live-label">
                    <span class="site-publish__live-dot" aria-hidden="true" />
                    {{ $t("site.liveAt") }}
                  </span>
                  <UiCodeBlock :text="openSiteUrl" :label="$t('site.copy')">
                    <template #actions>
                      <UiIconButton
                        icon="open_in_new"
                        :label="$t('site.openSite')"
                        @click="openExternal(openSiteUrl)"
                      />
                    </template>
                  </UiCodeBlock>
                </div>

                <div v-if="progress" class="site-publish__progress">
                  <span>{{ progress.message }}</span>
                  <span v-if="progress.total">{{ progress.done }}/{{ progress.total }}</span>
                  <div v-if="progressPercent !== null" class="site-publish__bar">
                    <span :style="{ width: `${progressPercent}%` }" />
                  </div>
                </div>

                <p v-if="resultNote" class="site-view__note">{{ resultNote }}</p>
                <p v-if="error" class="site-view__error">{{ error }}</p>

                <div class="site-publish__actions">
                  <div class="site-publish__secondary-actions">
                    <UiButton variant="plain" icon="preview" :disabled="busy" @click="openPreview">
                      {{ $t("site.preview") }}
                    </UiButton>
                    <UiButton
                      variant="plain"
                      icon="download"
                      :disabled="busy"
                      @click="downloadSite"
                    >
                      {{ $t("site.download") }}
                    </UiButton>
                    <UiButton
                      v-if="site.wisp.lastDeploy && !publisherMismatch"
                      variant="danger"
                      icon="cloud_off"
                      :disabled="busy"
                      @click="confirmUnpublish = true"
                    >
                      {{ $t("site.unpublish") }}
                    </UiButton>
                  </div>
                  <UiButton
                    class="site-publish__cta"
                    variant="primary"
                    icon="cloud_upload"
                    :icon-size="22"
                    :disabled="publishDisabled"
                    @click="onPublish"
                  >
                    {{ site.wisp.lastDeploy ? $t("site.republish") : $t("site.publish") }}
                  </UiButton>
                </div>
              </section>

              <section class="site-publish-card">
                <h2>{{ $t("site.standardTitle") }}</h2>
                <p class="site-view__hint">{{ $t("site.standardHint") }}</p>
                <UiCodeBlock
                  v-if="site.standard.publicationUri"
                  :text="site.standard.publicationUri"
                  :label="$t('site.copy')"
                />
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="tab === 'pages' && includedCount" class="site-pages__footer">
      <div class="site-pages__footer-inner">
        <span class="site-view__count">
          {{ $t("site.publishSummary", { pages: includedCount, public: publicCount }) }}
        </span>
        <UiButton variant="primary" icon="cloud_upload" @click="reviewAndPublish">
          {{ $t("site.reviewAndPublish") }}
        </UiButton>
      </div>
    </div>

    <UiConfirmDialog
      v-model:open="confirmUnpublish"
      :title="$t('site.unpublish')"
      :description="$t('site.unpublishConfirm')"
      :confirm-label="$t('site.unpublish')"
      @confirm="onUnpublish"
    />

    <UiConfirmDialog
      v-model:open="forkOpen"
      :title="$t('site.forkConfirmTitle')"
      :description="$t('site.forkConfirm', { did: site.wisp.publisherDid })"
      :confirm-label="$t('site.forkToCurrent')"
      @confirm="forkForCurrentAccount"
    />

    <UiConfirmDialog
      v-model:open="releaseOpen"
      :title="$t('site.release')"
      :description="$t('site.releaseConfirm')"
      :confirm-label="$t('site.release')"
      @confirm="confirmRelease"
    />

    <UiDialog v-model:open="previewOpen" class="site-preview-dialog" :title="$t('site.preview')">
      <p class="site-preview-note">{{ $t("site.previewStatic") }}</p>
      <iframe class="site-preview-frame" :srcdoc="previewHtml" sandbox="" title="Site preview" />
    </UiDialog>

    <SiteCardCatalogDialog
      v-model:open="cardCatalogOpen"
      :store="props.store"
      :page-id="cardCatalogPageId"
      @edit="editCatalogCardTemplate"
    />

    <UiDialog
      v-model:open="cardTemplateDialogOpen"
      class="site-card-template-dialog"
      :title="
        editingCardTemplateId ? $t('site.cardTemplateEditTitle') : $t('site.cardTemplateNewTitle')
      "
    >
      <div class="site-card-template-form">
        <label class="site-view__field">
          <span>{{ $t("site.cardTemplateName") }}</span>
          <UiTextField
            v-model="cardTemplateName"
            :disabled="cardTemplateBusy"
            :maxlength="MAX_CARD_TEMPLATE_NAME"
          />
        </label>
        <div class="site-view__field">
          <span>{{ $t("site.cardTemplateSource") }}</span>
          <TypstSourceField
            :value="cardTemplateSource"
            :aria-label="$t('site.cardTemplateSource')"
            :readonly="cardTemplateBusy"
            @change="cardTemplateSource = $event"
          />
        </div>
        <!-- <p class="site-view__hint">{{ $t("site.cardTemplateEditorHint") }}</p> -->
        <p v-if="cardTemplateError" class="site-view__error" role="alert">
          {{ cardTemplateError }}
        </p>
        <div class="site-card-template-actions">
          <UiButton
            v-if="editingCardTemplateId"
            class="site-card-template-delete"
            variant="danger"
            icon="delete"
            :disabled="cardTemplateBusy"
            @click="deleteCardTemplate"
          >
            {{ $t("site.cardTemplateDelete") }}
          </UiButton>
          <UiButton
            variant="plain"
            :disabled="cardTemplateBusy"
            @click="cardTemplateDialogOpen = false"
          >
            {{ $t("common.cancel") }}
          </UiButton>
          <UiButton
            variant="primary"
            icon="check"
            :disabled="cardTemplateBusy"
            @click="saveCardTemplate"
          >
            {{ $t("common.save") }}
          </UiButton>
        </div>
      </div>
    </UiDialog>
  </section>
</template>

<style>
.site-view {
  --site-content-width: 72rem;

  container-name: site-view;
  container-type: inline-size;
  overflow: hidden;
  display: block flex;
  flex: 1;
  flex-direction: column;

  min-block-size: 0;
}

.site-view__body {
  overflow: auto;
  flex: 1;

  min-block-size: 0;
  padding-block: var(--space-2) calc(var(--space-2) + var(--safe-bottom));
  padding-inline: calc(var(--space-2) + var(--safe-left)) calc(var(--space-2) + var(--safe-right));
}

.site-view__content {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  inline-size: 100%;
  max-inline-size: var(--site-content-width);
  margin-inline: auto;
}

.site-view__header {
  inline-size: 100%;
  min-block-size: var(--pane-header-height);
  padding: var(--pane-header-pad-x);
  background: var(--color-surface-2);
}

.site-view__header-inner {
  display: block flex;
  flex-wrap: nowrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  inline-size: 100%;

  /* max-width: var(--site-content-width); */
  margin-inline: auto;
}

.site-view__heading {
  display: block flex;
  flex: 1 1 auto;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
}

.site-view__title-group {
  display: block flex;
  flex: 1;
  gap: var(--space-3);
  align-items: center;

  min-inline-size: 0;
}

.site-view__heading > .site-view__title-group:first-child {
  margin-inline-start: var(--space-2);
}

.site-view__title-copy {
  flex: 1;
  min-inline-size: 0;
}

.site-view__title {
  margin: 0;
  font-size: var(--text-xl);
  line-height: var(--leading-tight);
}

.site-view__live-dot,
.site-publish__live-dot {
  flex: none;

  inline-size: 0.45rem;
  block-size: 0.45rem;
  border-radius: 50%;

  background: var(--color-ok);
}

.site-view__address {
  display: block grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--space-3);
  align-items: center;

  min-inline-size: 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.site-view__address-status {
  justify-self: start;
}

.site-view__address-copy {
  display: block flex;
  flex-direction: column;
  gap: 1px;
  min-inline-size: 0;
}

.site-view__address-label {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.site-view__address-url {
  overflow: hidden;

  min-inline-size: 0;

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-view__address-actions {
  display: block flex;
  flex: none;
  gap: var(--space-0-5);
}

.site-view__toolbar,
.site-view__toolbar-actions,
.site-view__copy-row,
.site-view__inline-form,
.site-publish__actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.site-view__layout {
  display: block grid;
  grid-template-columns: minmax(13rem, 15rem) minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;
}

.site-view__main {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  min-inline-size: 0;
}

.site-view__tabs {
  position: sticky;
  inset-block-start: 0;

  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  inline-size: 100%;
}

.site-view__tab {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  min-inline-size: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font: inherit;
  color: var(--color-text-secondary);
  text-align: start;

  background: var(--color-surface);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast),
    color var(--motion-fast);
}

.site-view__tab:hover {
  border-color: var(--color-border-strong);
  color: var(--color-text);
  background: var(--color-surface-2);
}

.site-view__tab--active {
  border-color: var(--color-accent);
  color: var(--color-text);
  background: var(--color-accent-soft);
}

.site-view__tab-icon {
  display: inline grid;
  flex: none;
  place-items: center;
  color: var(--color-text-secondary);

  /* background: var(--color-surface-2); */
}

.site-view__tab--active .site-view__tab-icon {
  color: var(--color-accent);

  /* background: var(--color-surface); */
}

.site-view__tab-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;

  min-inline-size: 0;
}

.site-view__tab-label {
  font-size: var(--text-md);
  font-weight: 600;
  color: inherit;
}

.site-view__tab-hint {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.site-view__panel {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  inline-size: 100%;
  min-inline-size: 0;
}

.site-view__toolbar {
  justify-content: space-between;
}

.site-view__count,
.site-view__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.site-view__note,
.site-view__error {
  margin: 0;
  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
}

.site-view__note {
  color: var(--color-text);
  background: var(--color-accent-soft);
}

.site-view__error {
  color: var(--color-danger);
  overflow-wrap: anywhere;
  background: var(--color-danger-soft);
}

.site-signin {
  display: block flex;
  gap: var(--space-4);
  align-items: center;
  justify-content: space-between;

  inline-size: 100%;
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.site-signin__intro {
  display: block flex;
  flex: 1 1 22rem;
  gap: var(--space-2);
  align-items: flex-start;

  min-inline-size: 0;
}

.site-signin__icon {
  display: inline flex;
  flex: none;
  color: var(--color-accent);
}

.site-signin__intro h2 {
  margin: 0;
  font-size: var(--text-md);
}

.site-signin__intro p {
  max-inline-size: 40rem;
  margin-block: 2px 0;
  margin-inline: 0;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.site-signin .atproto-signin {
  flex: 1 1 20rem;
  min-inline-size: 0;
}

.site-view__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: 0;

  font-size: var(--text-sm);
}

.site-view__field--inline {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.site-view__label {
  flex: 1;
}

.site-view__grid {
  display: block grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

.site-view__field--wide {
  grid-column: 1 / -1;
}

.site-view__switches {
  display: block grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.site-card-settings {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.site-card-settings__head h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.site-card-settings__head p {
  margin-block-start: 2px;
}

.site-card-preview {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.site-card-preview__label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.site-card-preview__frame {
  overflow: hidden;
  display: block grid;

  aspect-ratio: 1200 / 630;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface-2);
}

.site-card-preview__frame img {
  display: block flow;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}

.site-card-preview__placeholder,
.site-card-preview__error {
  display: block flex;
  align-items: center;
  justify-content: center;

  min-block-size: 100%;
  margin: 0;
  padding: var(--space-4);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.site-card-preview__error {
  color: var(--color-danger);
  overflow-wrap: anywhere;
}

.site-card-template-row {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.site-card-template-row .ui-select__trigger {
  flex: 1 1 12rem;
  min-inline-size: 0;
}

.site-card-template-row .button {
  flex: none;
}

.site-card-template-file {
  display: none;
}

.dialog.site-card-template-dialog {
  inline-size: min(820px, calc(100vi - var(--space-8)));
}

.site-card-template-form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.site-card-template-form .source-field {
  block-size: min(45dvb, 22rem);
}

.site-card-template-actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: flex-end;

  margin-block-start: var(--space-1);
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.site-card-template-delete {
  margin-inline-end: auto;
}

.site-page__check {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.site-pages__toolbar {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.site-pages__search {
  flex: 1 1 14rem;
}

.site-pages__filters {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-0-5);
}

.site-pages__filter {
  cursor: pointer;

  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  padding-block: var(--space-1);
  padding-inline: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-full);

  font: inherit;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: transparent;
}

.site-pages__filter span {
  font-size: var(--text-2xs);
  color: inherit;
  opacity: 0.8;
}

.site-pages__filter:hover {
  background: var(--color-surface-2);
}

.site-pages__filter--active {
  border-color: var(--color-border);
  color: var(--color-text);
  background: var(--color-surface);
}

.site-pages__bulk {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block-end: var(--space-4);
  border-block-end: 1px solid var(--color-border);
}

.site-pages__defaults {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  padding: var(--space-3);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.site-pages__empty {
  margin: 0;
  padding-block: var(--space-8);
  padding-inline: var(--space-4);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.site-pages__footer {
  flex: none;

  padding-block: var(--space-2) calc(var(--space-2) + var(--safe-bottom));
  padding-inline: calc(var(--space-4) + var(--safe-left)) calc(var(--space-2) + var(--safe-right));
  border-block-start: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.site-pages__footer-inner {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  inline-size: 100%;
  max-inline-size: var(--site-content-width);
  margin-inline: auto;
}

.site-view__advanced,
.site-page__advanced {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.site-page__advanced {
  margin-block-start: var(--space-2);
  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-border);
}

.site-page__advanced .ui-collapsible__trigger {
  gap: var(--space-1);
  justify-content: flex-start;
  inline-size: auto;
  padding-block-start: var(--space-1);
}

.site-page__advanced .ui-collapsible__content {
  padding-block-start: var(--space-2);
}

.site-view__advanced .ui-collapsible__content {
  padding-block-start: var(--space-3);
}

.site-pages {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  margin: 0;
  padding: 0;

  list-style: none;
}

.site-page {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.site-page--included {
  border-color: color-mix(in srgb, var(--color-accent) 32%, var(--color-border));
}

.site-page__main {
  display: block grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-3);
  align-items: center;
}

.site-page__include {
  align-items: flex-start;
  min-inline-size: 0;
}

.site-page__include .ui-checkbox__box {
  margin-block-start: 2px;
}

.site-page__include .ui-checkbox__label {
  min-inline-size: 0;
}

.site-page__identity {
  display: block flex;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.site-page__title {
  overflow: hidden;

  font-size: var(--text-sm);
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-page__path {
  overflow: hidden;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-page__controls {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
}

.site-page__controls .ui-select__trigger {
  min-inline-size: 8.5rem;
}

.site-page__grid {
  display: block grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);

  margin-block: var(--space-2);
  margin-inline: 0;
}

.site-page__checks {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin-block-start: var(--space-1);
}

.site-domain-card,
.site-publish-card {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.site-domain-card--address {
  border-color: color-mix(in srgb, var(--color-accent) 28%, var(--color-border));
}

.site-domain-card h2,
.site-publish-card h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.site-domain-card__head {
  display: block flex;
  gap: var(--space-2-5);
  align-items: flex-start;
}

.site-domain-card__icon {
  display: inline grid;
  flex: none;
  place-items: center;

  inline-size: var(--control-md);
  block-size: var(--control-md);
  border-radius: var(--radius-sm);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.site-domain-card__copy {
  flex: 1;
  min-inline-size: 0;
}

.site-domain-card__head .site-domain__status {
  flex: none;
  margin-block-start: 2px;
}

.site-view__copy-row {
  padding-block: var(--space-1);
  padding-inline: var(--space-3) var(--space-1);
  border-radius: var(--radius-sm);

  overflow-wrap: anywhere;

  background: var(--color-surface-2);
}

.site-view__copy-row code {
  flex: 1;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.site-view__copy-row span {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.site-view__inline-form {
  flex-wrap: nowrap;
}

.site-view__inline-form .ui-text-field {
  flex: 1;
  min-inline-size: 0;
}

.site-domain__suffix {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.site-domain__record {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.site-domain__claim {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.site-domain__steps {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.site-domain__step {
  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  padding-block: var(--space-1);
  padding-inline: var(--space-1) var(--space-2);
  border-radius: var(--radius-full);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.site-domain__step-mark {
  display: inline grid;
  place-items: center;

  inline-size: 1.25rem;
  block-size: 1.25rem;
  border: 1px solid currentcolor;
  border-radius: 50%;

  font-size: var(--text-2xs);
}

.site-domain__step--done {
  color: var(--color-ok);
}

.site-domain__step--current {
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.site-domain__dns {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding: var(--space-3);
  border-radius: var(--radius-sm);

  background: var(--color-surface-2);
}

.site-domain__dns-head h3 {
  margin: 0;
  font-size: var(--text-sm);
}

.site-domain__dns-head p {
  margin-block: 2px 0;
  margin-inline: 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.site-domain__dns-row {
  display: block grid;
  grid-template-columns: 3.5rem minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: center;

  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.site-domain__dns-row span {
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.site-domain__dns-row code {
  min-inline-size: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}

.site-selection-card {
  display: block flex;
  gap: var(--space-4);
  align-items: flex-start;
  justify-content: space-between;

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.site-selection-card--empty {
  border-style: dashed;
}

.site-selection-card__copy {
  min-inline-size: 0;
}

.site-selection-card__copy h2 {
  margin-block: 0 var(--space-1);
  margin-inline: 0;
  font-size: var(--text-md);
}

.site-selection-card__chips {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-block-start: var(--space-2);
}

.site-selection-chip {
  max-inline-size: 16rem;
}

.site-publish-card--hero {
  gap: var(--space-3);
}

.site-publish-card--blocked {
  border-color: color-mix(in srgb, var(--color-border) 70%, transparent);
}

.site-publish-card--owner {
  border-color: color-mix(in srgb, var(--color-warning) 35%, var(--color-border));
  background: var(--color-warning-soft);
}

.site-publish__owner {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.site-publish__owner-copy {
  display: block flex;
  gap: var(--space-2-5);
  align-items: flex-start;
  min-inline-size: 0;
}

.site-publish__owner-icon {
  display: inline grid;
  flex: none;
  place-items: center;

  inline-size: var(--control-md);
  block-size: var(--control-md);
  border-radius: var(--radius-sm);

  color: var(--color-warning);

  background: var(--color-surface);
}

.site-publish__owner p {
  margin-block-start: 2px;
}

.site-publish__hero {
  display: block flex;
  gap: var(--space-4);
  align-items: center;
}

.site-publish__hero-copy {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  min-inline-size: 0;
}

.site-publish__hero-copy > div {
  min-inline-size: 0;
}

.site-publish__hero-icon {
  display: inline grid;
  flex: none;
  place-items: center;

  inline-size: var(--control-lg);
  block-size: var(--control-lg);
  border-radius: var(--radius-md);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.site-publish__hero p {
  margin-block-start: 2px;
}

.site-publish__blocked {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-warning);
}

.site-publish__live {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
}

.site-publish__live-label {
  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.site-publish__actions {
  gap: var(--space-3);
  justify-content: space-between;

  margin-block-start: var(--space-1);
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.site-publish__secondary-actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.site-publish__cta {
  /* flex: none; */

  /* justify-content: center; */

  /* min-width: 12rem; */

  /* min-height: var(--control-lg); */
  margin-inline-start: auto;

  /* padding-inline: var(--space-6); */

  /* font-weight: 600; */
}

.site-publish__progress {
  display: block grid;
  grid-template-columns: 1fr auto;
  gap: var(--space-1) var(--space-2);

  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);

  background: var(--color-accent-soft);
}

.site-publish__bar {
  overflow: hidden;
  grid-column: 1 / -1;

  block-size: 4px;
  border-radius: 999px;

  background: color-mix(in srgb, var(--color-accent) 22%, transparent);
}

.site-publish__bar span {
  display: block flow;

  block-size: 100%;
  border-radius: inherit;

  background: var(--color-accent);

  transition: inline-size var(--motion-base);
}

.site-publish__actions {
  margin-block-start: var(--space-1);
}

.dialog.site-preview-dialog {
  inline-size: min(980px, calc(100vi - var(--space-8)));
}

.site-preview-note {
  margin-block: 0 var(--space-2);
  margin-inline: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.site-preview-frame {
  inline-size: 100%;
  block-size: min(70vb, 720px);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: #fff;
}

@container site-view (max-width: 52rem) {
  .site-view__content {
    gap: 0;
  }

  /* .site-view__header-inner {
    align-items: flex-start;
    flex-wrap: wrap;
  } */

  .site-view__heading {
    flex: 1 1 0;
    min-inline-size: 0;
  }

  .site-view__close {
    flex: none;
    order: 2;
    margin-inline-start: auto;
  }

  .site-view__address {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-2);
    align-items: start;
  }

  .site-view__address-copy {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .site-view__address-url {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .site-view__address-actions {
    grid-column: 2;
    grid-row: 1;
    margin-inline-start: auto;
  }

  .site-view__layout {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
  }

  .site-view__tabs {
    position: sticky;
    z-index: 3;
    inset-block-start: calc(-1 * var(--space-2));

    display: block grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-1);

    inline-size: calc(100% + 2 * var(--space-2) + var(--safe-left) + var(--safe-right));
    margin-inline: calc(-1 * var(--space-2) - var(--safe-left))
      calc(-1 * var(--space-2) - var(--safe-right));
    padding-block: var(--space-1);
    padding-inline: calc(var(--space-2) + var(--safe-left)) calc(var(--space-2) + var(--safe-right));
    border-block-end: 1px solid var(--color-border);

    background: var(--color-surface);
  }

  .site-view__tab {
    flex-direction: column;
    gap: var(--space-1);
    align-items: center;
    justify-content: center;

    padding-block: var(--space-1-5);
    padding-inline: var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);

    text-align: center;

    background: transparent;
  }

  .site-view__tab--active {
    border: 0;
    background: var(--color-accent-soft);
  }

  .site-view__tab-icon {
    inline-size: auto;
    block-size: auto;
  }

  .site-view__tab-label {
    font-size: var(--text-xs);
  }

  .site-view__tab-hint,
  .site-view__tab > .ui-badge {
    display: none;
  }

  .site-signin {
    flex-direction: column;
    align-items: stretch;
  }

  .site-signin__intro,
  .site-signin .atproto-signin {
    flex: 0 1 auto;
  }

  .site-page__main {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
    align-items: stretch;
  }

  .site-page__controls {
    justify-content: flex-end;
    inline-size: 100%;
  }

  .site-page__controls .ui-select__trigger {
    flex: 1;
    min-inline-size: 0;
  }

  .site-view__grid,
  .site-page__grid,
  .site-view__switches {
    grid-template-columns: minmax(0, 1fr);
  }

  .site-view__inline-form {
    flex-wrap: wrap;
  }

  .site-view__inline-form .ui-text-field {
    flex-basis: 100%;
  }

  .site-view__inline-form .button--primary {
    flex: 1;
  }

  .site-selection-card {
    flex-direction: column;
  }

  .site-domain-card__head {
    flex-wrap: wrap;
  }

  .site-domain-card__head .site-domain__status {
    margin-inline-start: calc(var(--control-md) + var(--space-2-5));
  }

  .site-domain__dns-row {
    grid-template-columns: 3.5rem minmax(0, 1fr) auto;
  }

  .site-publish__hero {
    flex-direction: column;
    align-items: stretch;
  }

  .site-publish__owner {
    flex-direction: column;
    align-items: stretch;
  }

  .site-publish__owner .button {
    justify-content: center;
  }

  .site-publish__hero-copy {
    align-items: flex-start;
  }

  .site-publish__actions {
    flex-direction: column;
    align-items: stretch;
  }

  .site-publish__cta {
    justify-content: center;
    inline-size: 100%;
    margin-inline-start: 0;
  }

  .site-pages__footer {
    padding-inline: calc(var(--space-2) + var(--safe-left)) calc(var(--space-2) + var(--safe-right));
  }

  .site-pages__footer-inner {
    flex-direction: column;
    align-items: stretch;
  }

  .site-pages__footer-inner .button {
    justify-content: center;
  }
}
</style>
