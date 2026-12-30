<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

import { isFsaSupported } from "@typbase/storage";

import type { ImportBundle, ImportPlan } from "~/lib/import/types";

import { pushToast } from "~/composables/toasts";
import { applyImportPlan } from "~/lib/import/apply";
import { readLichenWiki } from "~/lib/import/lichen";
import { pickObsidianVault, readObsidianZip } from "~/lib/import/obsidian";
import { buildImportPlan } from "~/lib/import/plan";
import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

const emit = defineEmits<{
  (e: "done", pageId?: string): void;
  (e: "cancel"): void;
}>();

const { t } = useI18n();
const { createWorkspace, workspace } = useWorkspace();

const zipInput = useTemplateRef<HTMLInputElement>("zipInput");
const dropZone = ref<HTMLElement | null>(null);
const source = ref<"obsidian" | "lichen">("obsidian");
const lichenUrl = ref("");
const bundle = ref<ImportBundle>();
const plan = ref<ImportPlan>();
const workspaceName = ref("");
const icon = ref<MaterialSymbol>(DEFAULT_WORKSPACE_ICON);
const foldersAsCategories = ref(true);
const busy = ref(false);
const progress = ref("");
const error = ref("");
const canPickFolder = ref(false);

const summary = computed(() => {
  const current = plan.value;
  if (!current) return null;

  return {
    pages: current.pages.length,
    assets: current.assets.length,
    categories: current.categories.length,
    warnings: current.warnings,
  };
});

const { isOverDropZone } = useDropZone(dropZone, (files) => {
  if (busy.value || !files?.length) return;
  const zip = files.find(
    (file) => file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip",
  );
  if (!zip) {
    error.value = t("importDialog.zipOnly");

    return;
  }
  void readSource(() => readObsidianZip(zip));
});

onMounted(() => {
  canPickFolder.value = isFsaSupported();
});

async function rebuildPlan(): Promise<void> {
  const current = bundle.value;
  if (!current) return;
  plan.value = await buildImportPlan(
    current,
    current.kind === "obsidian" ? { foldersAsCategories: foldersAsCategories.value } : {},
  );
}

async function acceptBundle(next: ImportBundle): Promise<void> {
  bundle.value = next;
  plan.value = undefined;
  workspaceName.value = next.name;
  icon.value = DEFAULT_WORKSPACE_ICON;
  foldersAsCategories.value = true;
  error.value = "";
  await rebuildPlan();
}

async function readSource(action: () => Promise<ImportBundle | null>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  progress.value = t("importDialog.reading");
  try {
    const next = await action();
    if (next) await acceptBundle(next);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
    progress.value = "";
  }
}

function setSource(next: "obsidian" | "lichen"): void {
  if (busy.value) return;
  source.value = next;
  error.value = "";
}

function chooseZip(): void {
  zipInput.value?.click();
}

async function onZipChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  await readSource(() => readObsidianZip(file));
}

async function chooseFolder(): Promise<void> {
  await readSource(() => pickObsidianVault());
}

async function fetchLichen(): Promise<void> {
  const value = lichenUrl.value.trim();
  if (!value) {
    error.value = t("importDialog.lichenRequired");

    return;
  }
  await readSource(() => readLichenWiki(value));
}

watch(foldersAsCategories, () => {
  if (bundle.value?.kind !== "obsidian" || busy.value) return;
  error.value = "";
  void rebuildPlan().catch((cause) => {
    error.value = cause instanceof Error ? cause.message : String(cause);
  });
});

function resetPreview(): void {
  bundle.value = undefined;
  plan.value = undefined;
  workspaceName.value = "";
  icon.value = DEFAULT_WORKSPACE_ICON;
  foldersAsCategories.value = true;
  error.value = "";
}

async function runImport(): Promise<void> {
  const current = plan.value;
  if (!current || busy.value) return;

  busy.value = true;
  error.value = "";
  progress.value = t("importDialog.creating");
  try {
    await createWorkspace(workspaceName.value.trim() || current.name, icon.value, {
      seed: false,
    });
    const store = workspace.value;
    if (!store) throw new Error(t("importDialog.workspaceFailed"));
    progress.value = t("importDialog.importing");
    const result = await applyImportPlan(store, current, {
      name: workspaceName.value.trim() || current.name,
    });
    pushToast({ title: t("importDialog.imported"), variant: "ok", duration: 3200 });
    emit("done", result.homePageId ?? undefined);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
    progress.value = "";
  }
}
</script>

<template>
  <div class="import-form">
    <template v-if="!bundle">
      <div class="import-form__sources" role="group" :aria-label="t('importDialog.sourceTitle')">
        <UiOptionCard
          icon="folder_zip"
          :label="t('importDialog.obsidian')"
          :hint="t('importDialog.obsidianCardHint')"
          :selected="source === 'obsidian'"
          :disabled="busy"
          @select="setSource('obsidian')"
        />
        <UiOptionCard
          icon="public"
          :label="t('importDialog.lichen')"
          :hint="t('importDialog.lichenCardHint')"
          :selected="source === 'lichen'"
          :disabled="busy"
          @select="setSource('lichen')"
        />
      </div>

      <div v-if="source === 'obsidian'" class="import-form__source">
        <div
          ref="dropZone"
          class="import-form__drop"
          :class="{ 'import-form__drop--over': isOverDropZone }"
        >
          <span class="import-form__drop-icon" aria-hidden="true">
            <MsIcon name="folder_zip" :size="28" />
          </span>
          <span class="import-form__drop-copy">
            <span class="import-form__drop-title">{{ t("importDialog.dropZip") }}</span>
            <span class="import-form__drop-hint">{{ t("importDialog.obsidianHint") }}</span>
          </span>
          <span class="import-form__drop-actions">
            <UiButton icon="folder_zip" :disabled="busy" @click="chooseZip">
              {{ t("importDialog.chooseZip") }}
            </UiButton>
            <UiButton
              v-if="canPickFolder"
              icon="folder_open"
              :disabled="busy"
              @click="chooseFolder"
            >
              {{ t("importDialog.chooseFolder") }}
            </UiButton>
          </span>
        </div>
        <input
          ref="zipInput"
          type="file"
          accept=".zip,application/zip"
          class="import-form__file"
          @change="onZipChange"
        />
      </div>

      <form v-else class="import-form__source" @submit.prevent="fetchLichen">
        <label class="dialog__field">
          <span>{{ t("importDialog.lichenLabel") }}</span>
          <div class="import-form__url-row">
            <UiTextField
              v-model="lichenUrl"
              :aria-label="t('importDialog.lichenLabel')"
              :placeholder="t('importDialog.lichenPlaceholder')"
              :disabled="busy"
            />
            <UiButton variant="primary" type="submit" :disabled="busy">
              {{ t("importDialog.read") }}
            </UiButton>
          </div>
        </label>
        <p class="dialog__hint">{{ t("importDialog.lichenHint") }}</p>
      </form>

      <div v-if="busy && progress" class="import-form__progress">
        <p class="import-form__progress-text">{{ progress }}</p>
        <UiProgress :value="null" />
      </div>
      <UiNotice v-if="error" tone="danger">{{ error }}</UiNotice>
    </template>

    <template v-else>
      <label class="dialog__field">
        <span>{{ t("importDialog.workspaceName") }}</span>
        <UiTextField v-model="workspaceName" :disabled="busy" maxlength="80" />
      </label>

      <div class="dialog__field">
        <span class="dialog__field-label">{{ t("switcher.iconLabel") }}</span>
        <IconPicker v-model="icon" size="compact" />
      </div>

      <div v-if="summary" class="import-form__summary">
        <UiBadge tone="accent">{{ t("importDialog.pages", { count: summary.pages }) }}</UiBadge>
        <UiBadge>{{ t("importDialog.assets", { count: summary.assets }) }}</UiBadge>
        <UiBadge v-if="summary.categories">
          {{ t("importDialog.categories", { count: summary.categories }) }}
        </UiBadge>
        <UiBadge :tone="summary.warnings.length ? 'warning' : 'ok'">
          {{ t("importDialog.warnings", { count: summary.warnings.length }) }}
        </UiBadge>
      </div>

      <UiSwitchCard
        v-if="bundle.kind === 'obsidian'"
        v-model="foldersAsCategories"
        :label="t('importDialog.foldersAsCategories')"
        :hint="t('importDialog.foldersAsCategoriesHint')"
        :disabled="busy"
      />

      <UiNotice
        v-if="summary?.warnings.length"
        tone="warning"
        :title="t('importDialog.warningsTitle')"
      >
        <ul class="import-form__warnings">
          <li v-for="(warning, index) in summary.warnings.slice(0, 8)" :key="index">
            <span v-if="warning.file" class="import-form__warning-file">{{ warning.file }}</span>
            <span>{{ warning.message }}</span>
          </li>
          <li v-if="summary.warnings.length > 8" class="import-form__warning-more">
            {{ t("importDialog.moreWarnings", { count: summary.warnings.length - 8 }) }}
          </li>
        </ul>
      </UiNotice>

      <div v-if="busy && progress" class="import-form__progress">
        <p class="import-form__progress-text">{{ progress }}</p>
        <UiProgress :value="null" />
      </div>
      <UiNotice v-if="error" tone="danger">{{ error }}</UiNotice>
    </template>

    <div class="import-form__actions">
      <div class="import-form__actions-start">
        <UiButton
          v-if="bundle"
          variant="ghost"
          icon="arrow_back"
          :disabled="busy"
          @click="resetPreview"
        >
          {{ t("importDialog.back") }}
        </UiButton>
      </div>
      <div class="import-form__actions-end">
        <UiButton variant="ghost" :disabled="busy" @click="emit('cancel')">
          {{ t("common.cancel") }}
        </UiButton>
        <UiButton variant="primary" :disabled="busy || !plan" @click="runImport">
          {{ busy ? t("importDialog.importing") : t("importDialog.import") }}
        </UiButton>
      </div>
    </div>
  </div>
</template>

<style>
.import-form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  min-block-size: 0;
}

.import-form__sources {
  display: block grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.import-form__source {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
}

.import-form__drop {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2-5);
  align-items: center;
  justify-content: center;

  padding-block: var(--space-5);
  padding-inline: var(--space-4);
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);

  text-align: center;

  background: var(--color-surface);

  transition:
    border-color var(--motion-fast),
    background var(--motion-fast);
}

.import-form__drop--over {
  border-color: var(--color-accent);
  border-style: solid;
  background: var(--color-accent-soft);
}

.import-form__drop-icon {
  display: block grid;
  place-items: center;

  inline-size: 3rem;
  block-size: 3rem;
  border-radius: 50%;

  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.import-form__drop--over .import-form__drop-icon {
  color: var(--color-accent);
}

.import-form__drop-copy {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  max-inline-size: 24rem;
}

.import-form__drop-title {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.import-form__drop-hint {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.import-form__drop-actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: center;
}

.import-form__file {
  display: none;
}

.import-form__url-row {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
}

.import-form__url-row .ui-text-field {
  flex: 1;
  min-inline-size: 0;
}

.import-form__summary {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
}

.import-form__warnings {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  max-block-size: 8rem;
  margin: 0;
  padding: 0;

  list-style: none;
}

.import-form__warning-file {
  margin-inline-end: var(--space-1-5);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.import-form__warning-more {
  color: var(--color-text-secondary);
}

.import-form__progress {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.import-form__progress-text {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.import-form__actions {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  margin-block-start: auto;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.import-form__actions-start,
.import-form__actions-end {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
}

@media (width <= 32rem) {
  .import-form__sources {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
