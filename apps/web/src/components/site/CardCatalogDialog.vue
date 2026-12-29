<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";
import type { SiteSettings } from "@typbase/typing";

import { resolveCard } from "@typbase/spaces/card-registry";
import { createId } from "@typbase/storage";

import { useWorkspaceValue } from "~/composables/loro";
import { registryUrl } from "~/composables/themeBrowser";
import {
  renderSiteCardPreview,
  siteBaseUrl,
  siteRkey,
  validateSiteCardTemplate,
} from "~/lib/site/build";
import {
  filterRegistryCards,
  findInstalledRegistryCard,
  forkRegistryCardTemplate,
  installRegistryCardTemplate,
  listRegistryCards,
  registryCardUpdateAvailable,
  type RegistryCardEntry,
  type RegistryCardRelease,
} from "~/lib/site/cards/catalog";
import { customCardTemplateRef, MAX_SITE_CARD_TEMPLATES } from "~/lib/site/cards/local";

const props = defineProps<{
  store: WorkspaceStore;
  pageId?: string | null;
}>();

const emit = defineEmits<{ (e: "edit", ref: string): void }>();

const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();
const { confirm } = useConfirm();
const { atprotoStatus } = useWorkspace();
const registryBase = registryUrl();

const settings = useWorkspaceValue(
  () => props.store,
  ["settings"],
  (store) => store.getSettings(),
);
const site = computed(() => settings.value.site);

const catalog = ref<RegistryCardEntry[]>([]);
const warnings = ref<string[]>([]);
const loading = ref(false);
const loaded = ref(false);
const loadError = ref("");
const query = ref("");
const selectedUri = ref<string | null>(null);
const actionError = ref("");
const notice = ref("");
const busy = ref<"" | "install" | "update" | "fork">("");

const previewUrl = ref("");
const previewLoading = ref(false);
const previewError = ref("");
let previewRun = 0;
const resolvedCache = new Map<string, Promise<RegistryCardRelease>>();

const filtered = computed(() => filterRegistryCards(catalog.value, query.value));
const selected = computed(
  () => catalog.value.find((entry) => entry.uri === selectedUri.value) ?? null,
);
const installed = computed(() =>
  selected.value
    ? findInstalledRegistryCard(site.value.cardTemplates ?? {}, selected.value.uri)
    : null,
);
const updateAvailable = computed(() =>
  selected.value ? registryCardUpdateAvailable(selected.value, installed.value?.template) : false,
);
const selectedIsCurrent = computed(
  () =>
    Boolean(installed.value) &&
    site.value.cardTemplate === customCardTemplateRef(installed.value!.id),
);
const previewBaseUrl = computed(() => {
  const prepared: SiteSettings = {
    ...site.value,
    wisp: { ...site.value.wisp, siteRkey: siteRkey(site.value, settings.value.name) },
  };
  return siteBaseUrl(prepared, atprotoStatus.value.did);
});

function updateSite(patch: Partial<SiteSettings>): void {
  props.store.updateSettings({ site: { ...site.value, ...patch } });
}

function clearPreviewUrl(): void {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = "";
}

async function loadCatalog(): Promise<void> {
  actionError.value = "";
  if (!registryBase) {
    catalog.value = [];
    warnings.value = [];
    loaded.value = true;
    return;
  }

  loading.value = true;
  loadError.value = "";
  try {
    const result = await listRegistryCards(registryBase);
    catalog.value = result.cards;
    warnings.value = result.warnings;
    if (!selectedUri.value || !catalog.value.some((entry) => entry.uri === selectedUri.value)) {
      selectedUri.value = catalog.value[0]?.uri ?? null;
    }
  } catch (cause) {
    loadError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
    loaded.value = true;
  }
  if (open.value) void refreshPreview();
}

function resolveRelease(entry: RegistryCardEntry): Promise<RegistryCardRelease> {
  const key = `${entry.uri}\u0000${entry.release ?? ""}`;
  let pending = resolvedCache.get(key);
  if (!pending) {
    pending = resolveCard(entry.uri)
      .then((resolved) => ({
        listingUri: resolved.uri,
        releaseUri: resolved.releaseUri,
        version: resolved.release.version,
        sha256: resolved.release.sha256,
        name: resolved.listing.name,
        source: resolved.source,
      }))
      .catch((cause: unknown) => {
        resolvedCache.delete(key);
        throw cause;
      });
    resolvedCache.set(key, pending);
  }

  return pending;
}

async function refreshPreview(): Promise<void> {
  const run = ++previewRun;
  const entry = selected.value;
  previewError.value = "";
  if (!entry) {
    previewLoading.value = false;
    clearPreviewUrl();
    return;
  }
  if (entry.error || !entry.release) {
    previewLoading.value = false;
    clearPreviewUrl();
    previewError.value = entry.error || t("site.cardCatalogNoRelease");
    return;
  }

  previewLoading.value = true;
  try {
    const release = await resolveRelease(entry);
    if (run !== previewRun) return;
    const bytes = await renderSiteCardPreview(props.store, site.value, {
      baseUrl: previewBaseUrl.value,
      pageId: props.pageId ?? null,
      templateSource: release.source,
    });
    if (run !== previewRun) return;
    if (!bytes) throw new Error(t("site.cardCatalogPreviewError"));
    clearPreviewUrl();
    previewUrl.value = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  } catch (cause) {
    if (run !== previewRun) return;
    clearPreviewUrl();
    previewError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (run === previewRun) previewLoading.value = false;
  }
}

function retryPreview(): void {
  if (selected.value?.error || !selected.value?.release) void loadCatalog();
  else void refreshPreview();
}

function selectEntry(uri: string): void {
  selectedUri.value = uri;
  actionError.value = "";
  notice.value = "";
}

async function releaseForAction(): Promise<RegistryCardRelease | null> {
  const entry = selected.value;
  if (!entry) return null;
  if (entry.error || !entry.release) {
    actionError.value = entry.error || t("site.cardCatalogNoRelease");
    return null;
  }

  return resolveRelease(entry);
}

async function installSelected(): Promise<void> {
  if (busy.value || !selected.value) return;
  const entry = selected.value;
  actionError.value = "";
  notice.value = "";
  if (installed.value) {
    updateSite({ cardTemplate: customCardTemplateRef(installed.value.id) });
    notice.value = t("site.cardCatalogUsedNotice", {
      name: installed.value.template.name || entry.name,
    });
    return;
  }
  if (Object.keys(site.value.cardTemplates ?? {}).length >= MAX_SITE_CARD_TEMPLATES) {
    actionError.value = t("site.cardTemplateLimit", { count: MAX_SITE_CARD_TEMPLATES });
    return;
  }

  busy.value = "install";
  try {
    const release = await releaseForAction();
    if (!release) return;
    await validateSiteCardTemplate(props.store, site.value, release.source);
    const templates = { ...(site.value.cardTemplates ?? {}) };
    const id = createId((candidate) => Boolean(templates[candidate]));
    const result = installRegistryCardTemplate(templates, {
      id,
      listingUri: release.listingUri,
      releaseUri: release.releaseUri,
      version: release.version,
      sha256: release.sha256,
      name: release.name,
      source: release.source,
    });
    updateSite({
      cardTemplates: result.templates,
      cardTemplate: customCardTemplateRef(result.id),
    });
    notice.value = t("site.cardCatalogInstalledNotice", { name: release.name });
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = "";
  }
}

async function updateSelected(): Promise<void> {
  if (busy.value || !installed.value || !selected.value) return;
  const current = installed.value;
  const entry = selected.value;
  if (current.template.modified) {
    const confirmed = await confirm({
      title: t("site.cardCatalogUpdateConfirmTitle"),
      description: t("site.cardCatalogUpdateConfirm", {
        name: current.template.name || entry.name,
      }),
      confirmLabel: t("site.cardCatalogUpdate"),
    });
    if (!confirmed) return;
  }

  busy.value = "update";
  actionError.value = "";
  notice.value = "";
  try {
    const release = await releaseForAction();
    if (!release) return;
    await validateSiteCardTemplate(props.store, site.value, release.source);
    const result = installRegistryCardTemplate(
      { ...(site.value.cardTemplates ?? {}) },
      {
        id: current.id,
        listingUri: release.listingUri,
        releaseUri: release.releaseUri,
        version: release.version,
        sha256: release.sha256,
        name: release.name,
        source: release.source,
      },
    );
    updateSite({ cardTemplates: result.templates });
    notice.value = t("site.cardCatalogUpdatedNotice", { name: release.name });
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = "";
  }
}

async function forkSelected(): Promise<void> {
  if (busy.value || !selected.value) return;
  const entry = selected.value;
  if (Object.keys(site.value.cardTemplates ?? {}).length >= MAX_SITE_CARD_TEMPLATES) {
    actionError.value = t("site.cardTemplateLimit", { count: MAX_SITE_CARD_TEMPLATES });
    return;
  }

  busy.value = "fork";
  actionError.value = "";
  notice.value = "";
  try {
    const release = await releaseForAction();
    if (!release) return;
    await validateSiteCardTemplate(props.store, site.value, release.source);
    const templates = { ...(site.value.cardTemplates ?? {}) };
    const id = createId((candidate) => Boolean(templates[candidate]));
    const name = t("site.cardCatalogForkName", { name: release.name || entry.name });
    const next = forkRegistryCardTemplate(templates, {
      id,
      listingUri: release.listingUri,
      name,
      source: release.source,
    });
    updateSite({ cardTemplates: next });
    notice.value = t("site.cardCatalogForkedNotice", { name });
    emit("edit", customCardTemplateRef(id));
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = "";
  }
}

function editInstalled(): void {
  if (!installed.value) return;
  emit("edit", customCardTemplateRef(installed.value.id));
}

watch(open, (value) => {
  if (value) {
    actionError.value = "";
    notice.value = "";
    void loadCatalog();
  } else {
    previewRun++;
    previewLoading.value = false;
    clearPreviewUrl();
    previewError.value = "";
  }
});

watch(
  () => [open.value, selectedUri.value] as const,
  ([isOpen]) => {
    if (isOpen) void refreshPreview();
  },
);

onBeforeUnmount(() => {
  previewRun++;
  clearPreviewUrl();
});
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="site-card-catalog-dialog"
    :title="$t('site.cardCatalogTitle')"
    :description="$t('site.cardCatalogDescription')"
  >
    <div class="card-catalog">
      <div v-if="!registryBase" class="card-catalog__empty">
        {{ $t("site.cardCatalogNoRegistry") }}
      </div>
      <template v-else>
        <div class="card-catalog__toolbar">
          <UiTextField
            v-model="query"
            class="card-catalog__search"
            :placeholder="$t('site.cardCatalogSearch')"
            :label="$t('site.cardCatalogSearch')"
          >
            <template #leading><MsIcon name="search" :size="20" /></template>
          </UiTextField>
          <UiButton variant="plain" icon="refresh" :disabled="loading" @click="loadCatalog">
            {{ $t("site.cardCatalogRefresh") }}
          </UiButton>
        </div>

        <p v-for="warning in warnings" :key="warning" class="card-catalog__warning">
          {{ warning }}
        </p>
        <p v-if="loadError" class="site-view__error" role="alert">
          {{ loadError }}
          <UiButton variant="plain" size="small" @click="loadCatalog">
            {{ $t("site.cardCatalogRetry") }}
          </UiButton>
        </p>

        <p v-if="loading && !catalog.length" class="card-catalog__empty">
          {{ $t("site.cardCatalogLoading") }}
        </p>
        <p v-else-if="loaded && !catalog.length && !loadError" class="card-catalog__empty">
          {{ $t("site.cardCatalogEmpty") }}
        </p>
        <div v-else class="card-catalog__body">
          <div class="card-catalog__list">
            <button
              v-for="entry in filtered"
              :key="entry.uri"
              type="button"
              class="card-catalog__item"
              :class="{ 'card-catalog__item--active': entry.uri === selectedUri }"
              @click="selectEntry(entry.uri)"
            >
              <span class="card-catalog__item-head">
                <span class="card-catalog__item-name">{{ entry.name }}</span>
                <span class="card-catalog__item-version">
                  {{ entry.version ? `v${entry.version}` : $t("site.cardCatalogNoRelease") }}
                </span>
              </span>
              <span v-if="entry.description" class="card-catalog__item-description">
                {{ entry.description }}
              </span>
              <span class="card-catalog__item-meta">
                <span class="card-catalog__publisher">{{ entry.publisher }}</span>
                <UiBadge
                  v-if="findInstalledRegistryCard(site.cardTemplates, entry.uri)"
                  size="small"
                  tone="accent"
                >
                  {{ $t("site.cardCatalogInstalled") }}
                </UiBadge>
                <UiBadge
                  v-if="
                    registryCardUpdateAvailable(
                      entry,
                      findInstalledRegistryCard(site.cardTemplates, entry.uri)?.template,
                    )
                  "
                  size="small"
                  tone="warning"
                >
                  {{ $t("site.cardCatalogUpdateAvailable") }}
                </UiBadge>
                <UiBadge v-if="entry.error" size="small" tone="danger">
                  {{ $t("site.cardCatalogErrorBadge") }}
                </UiBadge>
              </span>
            </button>
            <p v-if="!filtered.length && catalog.length" class="card-catalog__empty">
              {{ $t("site.cardCatalogNoMatches") }}
            </p>
          </div>

          <section v-if="selected" class="card-catalog__detail">
            <header class="card-catalog__detail-head">
              <div>
                <h3>{{ selected.name }}</h3>
                <p v-if="selected.description" class="card-catalog__description">
                  {{ selected.description }}
                </p>
              </div>
              <UiBadge v-if="selected.version" tone="accent"> v{{ selected.version }} </UiBadge>
            </header>

            <div class="card-catalog__preview">
              <img
                v-if="previewUrl"
                :src="previewUrl"
                :alt="selected.name"
                width="1200"
                height="630"
              />
              <div v-else-if="previewError" class="card-catalog__preview-error" role="alert">
                <span>{{ previewError }}</span>
                <UiButton variant="plain" size="small" icon="refresh" @click="retryPreview">
                  {{ $t("site.cardCatalogRetry") }}
                </UiButton>
              </div>
              <p v-else class="card-catalog__preview-loading">
                {{ previewLoading ? $t("site.cardPreviewLoading") : $t("site.cardCatalogSelect") }}
              </p>
            </div>

            <dl class="card-catalog__meta">
              <div>
                <dt>{{ $t("site.cardCatalogPublisher") }}</dt>
                <dd><code>{{ selected.publisher }}</code></dd>
              </div>
              <div v-if="selected.license">
                <dt>{{ $t("site.cardCatalogLicense") }}</dt>
                <dd>{{ selected.license }}</dd>
              </div>
              <div v-if="selected.homepage">
                <dt>{{ $t("site.cardCatalogHomepage") }}</dt>
                <dd><code>{{ selected.homepage }}</code></dd>
              </div>
              <div v-if="selected.repository">
                <dt>{{ $t("site.cardCatalogRepository") }}</dt>
                <dd><code>{{ selected.repository }}</code></dd>
              </div>
              <div v-if="selected.forkedFrom">
                <dt>{{ $t("site.cardCatalogForkedFrom") }}</dt>
                <dd><code>{{ selected.forkedFrom }}</code></dd>
              </div>
            </dl>

            <div v-if="selected.tags.length" class="card-catalog__tags">
              <span v-for="tag in selected.tags" :key="tag" class="card-catalog__tag">
                {{ tag }}
              </span>
            </div>

            <p v-if="selected.error" class="card-catalog__warning">
              {{ selected.error }}
            </p>
            <p v-if="installed?.template.modified" class="card-catalog__warning">
              {{ $t("site.cardCatalogModifiedHint") }}
            </p>
            <p v-if="actionError" class="site-view__error" role="alert">{{ actionError }}</p>
            <p v-if="notice" class="site-view__note" role="status">{{ notice }}</p>

            <div class="card-catalog__actions">
              <UiButton
                v-if="updateAvailable"
                variant="primary"
                icon="update"
                :disabled="Boolean(busy)"
                @click="updateSelected"
              >
                {{ busy === "update" ? $t("common.working") : $t("site.cardCatalogUpdate") }}
              </UiButton>
              <UiButton
                v-else-if="installed && !selectedIsCurrent"
                variant="primary"
                icon="check"
                :disabled="Boolean(busy)"
                @click="installSelected"
              >
                {{ $t("site.cardCatalogUse") }}
              </UiButton>
              <UiButton
                v-if="updateAvailable && installed && !selectedIsCurrent"
                variant="plain"
                icon="check"
                :disabled="Boolean(busy)"
                @click="installSelected"
              >
                {{ $t("site.cardCatalogUse") }}
              </UiButton>
              <UiButton
                v-else-if="!installed"
                variant="primary"
                icon="download"
                :disabled="Boolean(busy)"
                @click="installSelected"
              >
                {{ busy === "install" ? $t("common.working") : $t("site.cardCatalogInstallUse") }}
              </UiButton>
              <UiBadge v-else tone="ok" size="small">
                {{ $t("site.cardCatalogInUse") }}
              </UiBadge>

              <UiButton
                v-if="installed"
                variant="plain"
                icon="edit"
                :disabled="Boolean(busy)"
                @click="editInstalled"
              >
                {{ $t("site.cardCatalogEdit") }}
              </UiButton>
              <UiButton
                variant="plain"
                icon="fork_right"
                :disabled="Boolean(busy) || Boolean(selected.error) || !selected.release"
                @click="forkSelected"
              >
                {{ busy === "fork" ? $t("common.working") : $t("site.cardCatalogFork") }}
              </UiButton>
            </div>
          </section>
        </div>
      </template>
    </div>
  </UiDialog>
</template>

<style>
.dialog.site-card-catalog-dialog {
  inline-size: min(1080px, calc(100vi - var(--space-8)));
}

.card-catalog {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.card-catalog__toolbar {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.card-catalog__search {
  flex: 1 1 14rem;
}

.card-catalog__body {
  display: block grid;
  grid-template-columns: minmax(15rem, 21rem) minmax(0, 1fr);
  gap: var(--space-3);
  align-items: start;
}

.card-catalog__list {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  max-block-size: min(62dvb, 35rem);
  padding-inline-end: var(--space-1);
}

.card-catalog__item {
  cursor: pointer;

  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  inline-size: 100%;
  min-inline-size: 0;
  padding-block: var(--space-2-5);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font: inherit;
  color: var(--color-text);
  text-align: start;

  background: var(--color-surface);
}

.card-catalog__item:hover {
  border-color: var(--color-border-strong);
  background: var(--color-surface-2);
}

.card-catalog__item--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.card-catalog__item-head {
  display: block flex;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
}

.card-catalog__item-name {
  overflow: hidden;

  font-size: var(--text-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-catalog__item-version {
  flex: none;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.card-catalog__item-description {
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;

  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.card-catalog__item-meta {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;

  min-inline-size: 0;
}

.card-catalog__publisher {
  overflow: hidden;

  max-inline-size: 100%;

  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-catalog__detail {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  min-inline-size: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.card-catalog__detail-head {
  display: block flex;
  gap: var(--space-3);
  align-items: flex-start;
  justify-content: space-between;
}

.card-catalog__detail-head h3 {
  margin: 0;
  font-size: var(--text-lg);
}

.card-catalog__description {
  margin-block: var(--space-1) 0;
  margin-inline: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.card-catalog__preview {
  overflow: hidden;
  display: block grid;

  aspect-ratio: 1200 / 630;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.card-catalog__preview img {
  display: block flow;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}

.card-catalog__preview-loading,
.card-catalog__preview-error {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;

  min-block-size: 100%;
  margin: 0;
  padding: var(--space-3);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.card-catalog__preview-error {
  color: var(--color-danger);
  overflow-wrap: anywhere;
}

.card-catalog__meta {
  display: block grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2) var(--space-3);
  margin: 0;
}

.card-catalog__meta div {
  min-inline-size: 0;
}

.card-catalog__meta dt {
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.card-catalog__meta dd {
  margin-block: 2px 0;
  margin-inline: 0;
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}

.card-catalog__meta code {
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
}

.card-catalog__tags {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.card-catalog__tag {
  padding-block: 2px;
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-2xs);
  color: var(--color-text-secondary);

  background: var(--color-surface);
}

.card-catalog__actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;

  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-border);
}

.card-catalog__warning {
  margin: 0;

  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-warning);
  overflow-wrap: anywhere;
}

.card-catalog__empty {
  margin: 0;
  padding-block: var(--space-6);
  padding-inline: var(--space-3);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

@media (width <= 52rem) {
  .card-catalog__body {
    grid-template-columns: minmax(0, 1fr);
  }

  .card-catalog__list {
    max-block-size: 16rem;
  }

  .card-catalog__meta {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
