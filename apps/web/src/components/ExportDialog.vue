<script setup lang="ts">
import type { TypstState } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";

import { pushToast } from "~/composables/toasts";
import { engineAvailable } from "~/lib/engineHealth";
import { buildExport, saveExport, type ExportOptions } from "~/lib/exportPage";

const props = defineProps<{
  pageId: string;
  store: WorkspaceStore;
  /** Live engine, used for the stdlib source in the project export. */
  typstState?: TypstState;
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
  stripMarkers: false,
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
    const { base, files, warnings } = await buildExport(
      props.store,
      props.pageId,
      { ...options.value },
      props.typstState,
    );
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
      <ExportOptionsForm v-model:options="options" />

      <p v-if="error" class="export__error" role="alert">{{ error }}</p>

      <div class="export__actions">
        <UiButton variant="ghost" :disabled="busy" @click="open = false">
          {{ $t("common.cancel") }}
        </UiButton>
        <UiButton variant="primary" :disabled="busy || !hasArtifacts" @click="run">
          {{ busy ? $t("exportPage.working") : $t("exportPage.export") }}
        </UiButton>
      </div>
    </div>
  </UiDialog>
</template>

<style>
/* .dialog.export-dialog {
  width: min(48rem, calc(100vw - var(--space-8)));
} */

.export {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.export__error {
  max-height: 10rem;
  margin: 0;
  overflow: auto;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-danger);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.export__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-border);
}
</style>
