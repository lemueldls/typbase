<script setup lang="ts">
import type { LichenWikiView, OAuthSession } from "@typbase/spaces";
import type { WorkspaceStore } from "@typbase/storage";

import {
  createLichenClient,
  createPublicRepo,
  isSafeLichenSlug,
  LICHEN_APPVIEW_URL,
  lichenSlug,
} from "@typbase/spaces";

import type { SelectOption } from "~/components/ui/Select.vue";
import type { LichenApplyResult, LichenExportPlan, LichenPageAction } from "~/lib/lichen/export";

import SettingsSection from "~/components/settings/SettingsSection.vue";
import { grantedScopeGroups, scopesForGroups } from "~/lib/accountScopes";
import { openExternal } from "~/lib/openExternal";

const props = defineProps<{ store: WorkspaceStore }>();
const open = defineModel<boolean>("open", { default: false });

const { t, locale } = useI18n();
const { atproto, atprotoStatus } = useWorkspace();
const accountDialog = useAccountDialog();
const appviewUrl = LICHEN_APPVIEW_URL;

const canExport = computed(
  () =>
    atprotoStatus.value.signedIn &&
    grantedScopeGroups(atprotoStatus.value.scopes).includes("lichen"),
);

const busy = ref(false);
const granting = ref(false);
const loadingWikis = ref(false);
const error = ref("");
const progress = ref("");
const wikis = ref<LichenWikiView[]>([]);
const targetMode = ref<"existing" | "new">("new");
const existingWikiUri = ref("");
const wikiName = ref("");
const wikiSlug = ref("");
const wikiDescription = ref("");
const wikiLanguage = ref("");
const query = ref("");
const selected = ref(new Set<string>());
const plan = ref<LichenExportPlan | null>(null);
const result = ref<LichenApplyResult | null>(null);

const pages = computed(() => props.store.listPages());
const filteredPages = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return pages.value;

  return pages.value.filter(
    (page) => page.title.toLowerCase().includes(needle) || page.path.toLowerCase().includes(needle),
  );
});

const ownedWikis = computed(() =>
  wikis.value.filter((wiki) => wiki.did === atprotoStatus.value.did),
);
const wikiOptions = computed<SelectOption[]>(() =>
  ownedWikis.value.map((wiki) => ({
    value: wiki.uri,
    label: wiki.name ? `${wiki.name} (${wiki.slug})` : wiki.slug,
  })),
);
const targetOptions = computed(() => [
  { value: "existing", label: t("lichen.existingWiki"), disabled: ownedWikis.value.length === 0 },
  { value: "new", label: t("lichen.newWiki") },
]);

const slugInvalid = computed(
  () => targetMode.value === "new" && !isSafeLichenSlug(wikiSlug.value.trim()),
);
const targetReady = computed(() =>
  targetMode.value === "existing"
    ? Boolean(existingWikiUri.value)
    : wikiName.value.trim().length > 0 && !slugInvalid.value,
);

const allVisibleSelected = computed(() => {
  const visible = filteredPages.value;
  return visible.length > 0 && visible.every((page) => selected.value.has(page.id));
});

const planCounts = computed(() => {
  const counts: Record<LichenPageAction, number> = {
    create: 0,
    update: 0,
    unchanged: 0,
    conflict: 0,
    deleted: 0,
    blocked: 0,
  };
  for (const page of plan.value?.pages ?? []) counts[page.action]++;
  return counts;
});

const wikiUrl = computed(() => {
  const handle = atprotoStatus.value.profile?.handle;
  const slug = result.value?.wiki.slug ?? (plan.value?.target.slug || wikiSlug.value);
  if (!handle || !slug) return appviewUrl;
  return `${appviewUrl}/@${handle}/${slug}`;
});

function actorLabel(action: LichenPageAction): string {
  return t(`lichen.action${action.charAt(0).toUpperCase()}${action.slice(1)}`);
}

type BadgeTone = "neutral" | "accent" | "ok" | "warning" | "danger" | "info";

function actionTone(action: LichenPageAction): BadgeTone {
  if (action === "create" || action === "update") return "accent";
  if (action === "blocked") return "warning";
  if (action === "conflict" || action === "deleted") return "danger";

  return "neutral";
}

const planSummary = computed(() =>
  (Object.entries(planCounts.value) as Array<[LichenPageAction, number]>)
    .filter(([, count]) => count > 0)
    .map(([action, count]) => ({
      action,
      count,
      label: actorLabel(action),
      tone: actionTone(action),
    })),
);

function togglePage(id: string, value: boolean): void {
  const next = new Set(selected.value);
  if (value) next.add(id);
  else next.delete(id);
  selected.value = next;
  plan.value = null;
  result.value = null;
}

function setAll(value: boolean): void {
  const next = new Set(selected.value);
  for (const page of filteredPages.value) {
    if (value) next.add(page.id);
    else next.delete(page.id);
  }
  selected.value = next;
  plan.value = null;
  result.value = null;
}

function resetPlan(): void {
  plan.value = null;
  result.value = null;
}

async function loadWikis(): Promise<void> {
  if (!canExport.value || !atprotoStatus.value.did) return;
  loadingWikis.value = true;
  try {
    const client = createLichenClient({ appviewUrl });
    wikis.value = await client.listWikis(atprotoStatus.value.did);
    if (
      targetMode.value === "existing" &&
      !ownedWikis.value.some((w) => w.uri === existingWikiUri.value)
    ) {
      existingWikiUri.value = ownedWikis.value[0]?.uri ?? "";
    }
    if (targetMode.value === "existing" && !existingWikiUri.value && ownedWikis.value.length) {
      existingWikiUri.value = ownedWikis.value[0]!.uri;
    }
  } catch (cause) {
    error.value = t("lichen.loadFailed", {
      reason: cause instanceof Error ? cause.message : String(cause),
    });
  } finally {
    loadingWikis.value = false;
  }
}

async function initialize(): Promise<void> {
  error.value = "";
  progress.value = "";
  result.value = null;
  plan.value = null;
  query.value = "";
  selected.value = new Set(pages.value.map((page) => page.id));
  const settings = props.store.getSettings();
  const binding = atprotoStatus.value.did
    ? props.store.getLichenBinding(atprotoStatus.value.did)
    : undefined;
  wikiName.value = binding?.wiki?.name || settings.name || "Wiki";
  wikiSlug.value = binding?.wiki?.slug || lichenSlug(wikiName.value);
  wikiDescription.value = "";
  wikiLanguage.value = settings.locale === "auto" ? "en" : settings.locale || locale.value;
  targetMode.value = "new";
  existingWikiUri.value = "";

  if (canExport.value) {
    await loadWikis();
    if (ownedWikis.value.length) {
      const bound = ownedWikis.value.find((wiki) => wiki.uri === binding?.wiki?.uri);
      targetMode.value = "existing";
      existingWikiUri.value = bound?.uri ?? ownedWikis.value[0]!.uri;
    }
  }
}

watch(open, (isOpen) => {
  if (isOpen) void initialize();
});

watch(canExport, (allowed) => {
  if (open.value && allowed) void loadWikis();
});

watch(
  [targetMode, existingWikiUri, wikiName, wikiSlug, wikiDescription, wikiLanguage, selected],
  () => resetPlan(),
);

function selectedTarget(): {
  target: { uri: string; did: string; slug: string; name: string };
  createWiki?: { language: string; description?: string };
} {
  const did = atprotoStatus.value.did;
  if (!did) throw new Error(t("lichen.signIn"));
  if (targetMode.value === "existing") {
    const wiki = ownedWikis.value.find((entry) => entry.uri === existingWikiUri.value);
    if (!wiki) throw new Error(t("lichen.selectTarget"));

    return {
      target: { uri: wiki.uri, did: wiki.did, slug: wiki.slug, name: wiki.name },
    };
  }

  const slug = wikiSlug.value.trim();
  if (!isSafeLichenSlug(slug)) throw new Error(t("lichen.invalidSlug"));
  const name = wikiName.value.trim();
  if (!name) throw new Error(t("lichen.selectTarget"));

  return {
    target: { uri: `at://${did}/wiki.lichen.wiki/${slug}`, did, slug, name },
    createWiki: {
      language: wikiLanguage.value.trim() || "en",
      ...(wikiDescription.value.trim() ? { description: wikiDescription.value.trim() } : {}),
    },
  };
}

function context(): {
  did: string;
  session: OAuthSession;
  client: ReturnType<typeof createLichenClient>;
} {
  const did = atprotoStatus.value.did;
  const session = atproto.value?.session;
  if (!did || !session) throw new Error(t("lichen.signIn"));
  if (!canExport.value) throw new Error(t("lichen.scopeMissing"));

  return {
    did,
    session,
    client: createLichenClient({ appviewUrl }),
  };
}

async function preview(): Promise<void> {
  if (busy.value || !targetReady.value || !selected.value.size) return;
  busy.value = true;
  error.value = "";
  result.value = null;
  progress.value = t("lichen.buildingPlan");
  try {
    const { did, client } = context();
    const choice = selectedTarget();
    const { planLichenExport } = await import("~/lib/lichen/export");
    plan.value = await planLichenExport({
      store: props.store,
      accountDid: did,
      client,
      target: choice.target,
      ...(choice.createWiki ? { createWiki: choice.createWiki } : {}),
      pageIds: [...selected.value],
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
    progress.value = "";
  }
}

async function run(): Promise<void> {
  if (busy.value || !targetReady.value || !selected.value.size) return;
  busy.value = true;
  error.value = "";
  progress.value = t("lichen.working");
  try {
    const { did, session, client } = context();
    let currentPlan = plan.value;
    if (!currentPlan) {
      const choice = selectedTarget();
      progress.value = t("lichen.buildingPlan");
      const { planLichenExport } = await import("~/lib/lichen/export");
      currentPlan = await planLichenExport({
        store: props.store,
        accountDid: did,
        client,
        target: choice.target,
        ...(choice.createWiki ? { createWiki: choice.createWiki } : {}),
        pageIds: [...selected.value],
      });
      plan.value = currentPlan;
    }
    progress.value = t("lichen.uploading");
    const repo = createPublicRepo(session, did);
    const { applyLichenExport } = await import("~/lib/lichen/export");
    result.value = await applyLichenExport({
      store: props.store,
      accountDid: did,
      repo,
      client,
      plan: currentPlan,
      onProgress: (message) => {
        progress.value = message;
      },
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    plan.value = null;
    busy.value = false;
    progress.value = "";
  }
}

async function grantScope(): Promise<void> {
  if (!atproto.value || granting.value) return;
  granting.value = true;
  error.value = "";
  try {
    await atproto.value.ensureScopes(scopesForGroups(["lichen"]));
    await loadWikis();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    granting.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="lichen-dialog"
    layer="nested"
    :title="t('lichen.title')"
    :description="t('lichen.description')"
    mobile-fullscreen
  >
    <div class="lichen-export">
      <UiNotice v-if="!atprotoStatus.signedIn" tone="info">
        {{ t("lichen.signIn") }}
        <template #actions>
          <UiButton variant="plain" icon="login" @click="accountDialog.show('signin')">
            {{ t("account.signIn") }}
          </UiButton>
        </template>
      </UiNotice>

      <template v-else>
        <UiNotice v-if="!canExport" tone="warning">
          {{ t("lichen.scopeMissing") }}
          <template #actions>
            <UiButton variant="plain" :disabled="granting || busy" @click="grantScope">
              {{ granting ? t("lichen.working") : t("lichen.grantScope") }}
            </UiButton>
          </template>
        </UiNotice>

        <UiNotice tone="info" icon="public">{{ t("lichen.publicHint") }}</UiNotice>

        <SettingsSection :title="t('lichen.target')">
          <div class="lichen-export__body">
            <UiTabs
              v-model="targetMode"
              :options="targetOptions"
              :label="t('lichen.target')"
              :disabled="busy"
            />

            <template v-if="targetMode === 'existing'">
              <div v-if="ownedWikis.length" class="lichen-export__field">
                <span>{{ t("lichen.existingWiki") }}</span>
                <UiSelect
                  v-model="existingWikiUri"
                  :options="wikiOptions"
                  :label="t('lichen.existingWiki')"
                  :disabled="busy || loadingWikis"
                />
              </div>
              <p v-else class="lichen-export__hint">{{ t("lichen.noWikis") }}</p>
            </template>

            <template v-else>
              <div class="lichen-export__grid">
                <label class="lichen-export__field">
                  <span>{{ t("lichen.wikiName") }}</span>
                  <UiTextField
                    v-model="wikiName"
                    :aria-label="t('lichen.wikiName')"
                    :disabled="busy"
                    maxlength="256"
                  />
                </label>
                <label class="lichen-export__field">
                  <span>{{ t("lichen.wikiSlug") }}</span>
                  <UiTextField
                    v-model="wikiSlug"
                    :aria-label="t('lichen.wikiSlug')"
                    :disabled="busy"
                    maxlength="256"
                  />
                </label>
                <div class="lichen-export__field">
                  <span>{{ t("lichen.wikiLanguage") }}</span>
                  <LanguagePicker
                    v-model="wikiLanguage"
                    :label="t('lichen.wikiLanguage')"
                    :search-placeholder="t('lichen.wikiLanguageSearch')"
                    :disabled="busy"
                  />
                </div>
                <label class="lichen-export__field lichen-export__field--wide">
                  <span>{{ t("lichen.wikiDescription") }}</span>
                  <UiTextarea
                    v-model="wikiDescription"
                    :aria-label="t('lichen.wikiDescription')"
                    :rows="3"
                    :disabled="busy"
                    maxlength="3000"
                  />
                </label>
              </div>
              <p v-if="slugInvalid" class="lichen-export__field-error" role="alert">
                {{ t("lichen.invalidSlug") }}
              </p>
            </template>
          </div>
        </SettingsSection>

        <SettingsSection :title="t('lichen.pages')">
          <div class="lichen-export__body">
            <div class="lichen-export__toolbar">
              <UiTextField
                v-model="query"
                class="lichen-export__search"
                type="search"
                :placeholder="t('lichen.searchPages')"
                :aria-label="t('lichen.searchPages')"
                :disabled="busy"
              >
                <template #leading>
                  <MsIcon name="search" :size="20" />
                </template>
              </UiTextField>
              <UiButton
                variant="plain"
                :icon="allVisibleSelected ? 'deselect' : 'select_all'"
                :disabled="busy || !filteredPages.length"
                @click="setAll(!allVisibleSelected)"
              >
                {{ allVisibleSelected ? t("lichen.selectNone") : t("lichen.selectAll") }}
              </UiButton>
            </div>

            <div class="lichen-export__filters">
              <span class="lichen-export__count">
                {{ t("exportWorkspace.selectedCount", { count: selected.size }) }}
              </span>
            </div>

            <ul class="lichen-export__pages">
              <li v-if="!filteredPages.length" class="lichen-export__empty">
                {{ t("exportWorkspace.empty") }}
              </li>
              <li v-for="page in filteredPages" :key="page.id">
                <UiCheckbox
                  :model-value="selected.has(page.id)"
                  :disabled="busy"
                  @update:model-value="(value) => togglePage(page.id, value)"
                >
                  <span class="lichen-export__page-title">{{ page.title }}</span>
                  <span class="lichen-export__page-path">{{ page.path }}</span>
                </UiCheckbox>
              </li>
            </ul>
          </div>
        </SettingsSection>

        <SettingsSection v-if="plan" :title="t('lichen.planTitle')">
          <div class="lichen-export__body">
            <div v-if="planSummary.length" class="lichen-export__summary">
              <UiBadge v-for="entry in planSummary" :key="entry.action" :tone="entry.tone">
                {{ entry.label }} · {{ entry.count }}
              </UiBadge>
            </div>

            <UiNotice v-if="plan.warnings.length" tone="warning">
              <ul class="lichen-export__warnings">
                <li v-for="warning in plan.warnings" :key="warning">{{ warning }}</li>
              </ul>
            </UiNotice>

            <ul class="lichen-export__plan-pages">
              <li v-for="page in plan.pages" :key="page.page.id">
                <div class="lichen-export__plan-head">
                  <span class="lichen-export__plan-title">{{ page.title }}</span>
                  <UiBadge :tone="actionTone(page.action)">{{ actorLabel(page.action) }}</UiBadge>
                </div>
                <span class="lichen-export__plan-slug">{{ page.slug }}</span>
                <span v-if="page.reason" class="lichen-export__plan-reason">{{ page.reason }}</span>
              </li>
            </ul>
          </div>
        </SettingsSection>

        <UiNotice v-if="result" tone="ok">
          <div class="lichen-export__result">
            <p>
              {{
                t("lichen.done", {
                  created: result.created,
                  updated: result.updated,
                  unchanged: result.unchanged,
                  skipped: result.skipped,
                })
              }}
            </p>
            <p v-if="result.pending" class="lichen-export__pending">
              {{ t("lichen.pending", { count: result.pending }) }}
            </p>
          </div>
          <template #actions>
            <UiButton variant="plain" icon="open_in_new" @click="openExternal(wikiUrl)">
              {{ t("lichen.openWiki") }}
            </UiButton>
          </template>
        </UiNotice>

        <div v-if="busy && progress" class="lichen-export__progress-box">
          <p class="lichen-export__progress">{{ progress }}</p>
          <UiProgress :value="null" />
        </div>
        <UiNotice v-if="error" tone="danger">{{ error }}</UiNotice>
      </template>

      <div class="lichen-export__actions">
        <UiButton variant="ghost" :disabled="busy" @click="open = false">
          {{ t("common.cancel") }}
        </UiButton>
        <template v-if="atprotoStatus.signedIn">
          <UiButton
            variant="plain"
            icon="visibility"
            :disabled="busy || !canExport || !targetReady || !selected.size"
            @click="preview"
          >
            {{ t("lichen.preview") }}
          </UiButton>
          <UiButton
            variant="primary"
            icon="cloud_upload"
            :disabled="busy || !canExport || !targetReady || !selected.size"
            @click="run"
          >
            {{ busy ? t("lichen.working") : t("lichen.export") }}
          </UiButton>
        </template>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.lichen-dialog {
  inline-size: min(54rem, calc(100vi - var(--space-8)));
}

.lichen-export {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.lichen-export__body {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
}

.lichen-export__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.lichen-export__grid {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  gap: var(--space-3);
}

.lichen-export__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: 0;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.lichen-export__field--wide {
  grid-column: 1 / -1;
}

.lichen-export__field-error {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-danger);
}

.lichen-export__toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
}

.lichen-export__search {
  flex: 1;
  min-inline-size: 0;
}

.lichen-export__count {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.lichen-export__pages,
.lichen-export__plan-pages {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;

  margin: 0;
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  list-style: none;

  background: var(--color-surface);
}

.lichen-export__pages {
  gap: var(--space-0-5);
  block-size: min(34vb, 16rem);
}

.lichen-export__pages > li:not(.lichen-export__empty) {
  flex: none;
}

.lichen-export__plan-pages {
  max-block-size: min(30vb, 14rem);
}

.lichen-export__pages .ui-checkbox {
  align-items: flex-start;

  inline-size: 100%;
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border-radius: var(--radius-xs);
}

.lichen-export__pages .ui-checkbox:hover {
  background: var(--color-surface-2);
}

.lichen-export__page-title {
  display: block flow;
  font-weight: 500;
}

.lichen-export__page-path {
  display: block flow;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.lichen-export__empty {
  display: block flex;
  flex: 1;
  align-items: center;
  justify-content: center;

  padding: var(--space-4);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.lichen-export__summary {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
}

.lichen-export__warnings {
  display: block flex;
  flex-direction: column;
  gap: 2px;

  margin: 0;
  padding-block: 0;
  padding-inline: var(--space-4) 0;

  font-size: var(--text-xs);
}

.lichen-export__plan-pages li {
  display: block flex;
  flex-direction: column;
  gap: var(--space-0-5);

  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
}

.lichen-export__plan-pages li + li {
  border-block-start: 1px solid var(--color-border);
}

.lichen-export__plan-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  min-inline-size: 0;
}

.lichen-export__plan-title {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-sm);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lichen-export__plan-slug {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.lichen-export__plan-reason {
  font-size: var(--text-xs);
  color: var(--color-warning);
}

.lichen-export__result p {
  margin: 0;
}

.lichen-export__result p + p {
  margin-block-start: var(--space-1);
}

.lichen-export__pending {
  color: var(--color-warning);
}

.lichen-export__progress-box {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.lichen-export__progress {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.lichen-export__actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;

  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}
</style>
