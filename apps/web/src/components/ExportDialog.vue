<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import { pushToast } from "~/composables/toasts";
import { engineAvailable } from "~/lib/engineHealth";
import { buildExport, saveExport, type ExportOptions } from "~/lib/exportPage";

const props = defineProps<{
  pageId: string;
  store: WorkspaceStore;
  /** Flushes pending editor text so the export sees the latest source. */
  beforeExport?: () => Promise<void> | void;
}>();

const { t } = useI18n();

/** Dialog state. The app bar opens it from the overflow menu or a trigger. */
const open = defineModel<boolean>("open", { default: false });
const busy = ref(false);
const error = ref("");

const DEFAULTS: ExportOptions = {
  html: true,
  pdf: true,
  svg: false,
  svgMerged: true,
  markdown: false,
  markdownDialect: "obsidian",
  markdownEmbedHtml: false,
  project: true,
  fonts: true,
  theme: "light",
  pageSize: "a4",
  documentStyle: props.store.getSettings().documentStyle,
  preserveNewlines: false,
};

const stored = useLocalStorage<ExportOptions>("typbase:exportOptions", DEFAULTS);
const options = ref<ExportOptions>({ ...DEFAULTS, ...stored.value });
watch(
  options,
  () => {
    stored.value = { ...options.value };
  },
  { deep: true },
);

const hasArtifacts = computed(
  () =>
    options.value.html ||
    options.value.pdf ||
    options.value.svg ||
    options.value.markdown ||
    options.value.project,
);

function applyOptions(value: ExportOptions): void {
  options.value = { ...options.value, ...value };
}

async function run(): Promise<void> {
  if (busy.value || !hasArtifacts.value) return;

  busy.value = true;
  error.value = "";
  try {
    if (!engineAvailable()) {
      // The project export reads the stdlib out of the engine. The render
      // worker is separate, but a half-built project bundle is worse than an
      // honest stop. The failed toast includes the recovery actions.
      error.value = t("engine.failedBody");

      return;
    }

    await props.beforeExport?.();
    const { base, files, warnings } = await buildExport(props.store, props.pageId, {
      ...options.value,
    });
    await saveExport(base, files);
    if (warnings.length) {
      pushToast({ title: warnings.join(" "), variant: "warning", duration: 10_000 });
    }
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="export-dialog"
    :title="$t('exportPage.title')"
    :description="$t('exportPage.description')"
    mobile-fullscreen
  >
    <template v-if="$slots.default" #trigger>
      <slot />
    </template>

    <div class="export">
      <ExportOptionsForm :options="options" :disabled="busy" @update:options="applyOptions" />

      <UiNotice v-if="error" tone="danger">{{ error }}</UiNotice>
      <UiProgress v-if="busy" :value="null" />

      <div class="export__actions">
        <UiButton variant="ghost" :disabled="busy" @click="open = false">
          {{ $t("common.cancel") }}
        </UiButton>
        <UiButton variant="primary" icon="download" :disabled="busy || !hasArtifacts" @click="run">
          {{ busy ? $t("exportPage.working") : $t("exportPage.export") }}
        </UiButton>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.export-dialog {
  inline-size: min(46rem, calc(100vi - var(--space-8)));
}

.export {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.export__actions {
  display: block flex;
  gap: var(--space-2);
  justify-content: flex-end;

  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}
</style>
