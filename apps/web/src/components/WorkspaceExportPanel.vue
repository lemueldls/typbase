<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import type { TabOption } from "~/components/ui/Tabs.vue";

import { pushToast } from "~/composables/toasts";
import { useTypst } from "~/composables/typst";
import { engineAvailable } from "~/lib/engineHealth";
import { saveExport, type ExportOptions } from "~/lib/exportPage";
import { buildWorkspaceExport, type WorkspaceExportOptions } from "~/lib/exportWorkspace";

const props = defineProps<{ store: WorkspaceStore }>();

const { t } = useI18n();

const busy = ref(false);
const error = ref("");
const query = ref("");
const dailyOnly = ref(false);
const selected = ref(new Set<string>());

const DEFAULTS: WorkspaceExportOptions = {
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
  separate: true,
  combined: false,
};

const stored = useLocalStorage<WorkspaceExportOptions>("typbase:workspaceExportOptions", DEFAULTS);
const initial = { ...DEFAULTS, ...stored.value };
if (!initial.separate && !initial.combined) initial.separate = true;
const options = ref<WorkspaceExportOptions>(initial);

type OutputMode = "separate" | "combined" | "both";
const outputMode = computed<OutputMode>({
  get: () => {
    if (options.value.separate && options.value.combined) return "both";

    return options.value.combined ? "combined" : "separate";
  },
  set: (value) => {
    options.value = {
      ...options.value,
      separate: value !== "combined",
      combined: value !== "separate",
    };
  },
});

const outputOptions = computed<TabOption<OutputMode>[]>(() => [
  { value: "separate", label: t("exportWorkspace.outputSeparate") },
  { value: "combined", label: t("exportWorkspace.outputCombined") },
  { value: "both", label: t("exportWorkspace.outputBoth") },
]);
watch(
  options,
  () => {
    stored.value = { ...options.value };
  },
  { deep: true },
);

const pages = computed(() => props.store.listPages());

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();

  return pages.value.filter((page) => {
    if (dailyOnly.value && !page.path.startsWith("daily/")) return false;
    if (!needle) return true;

    return page.title.toLowerCase().includes(needle) || page.path.toLowerCase().includes(needle);
  });
});

const allSelected = computed(() => {
  const visible = filtered.value;
  return visible.length > 0 && visible.every((page) => selected.value.has(page.id));
});

const hasArtifacts = computed(
  () =>
    (options.value.html ||
      options.value.pdf ||
      options.value.svg ||
      options.value.markdown ||
      options.value.project) &&
    (options.value.separate || options.value.combined),
);

function applyOptions(value: ExportOptions): void {
  options.value = { ...options.value, ...value };
}

function setAll(value: boolean): void {
  const next = new Set(selected.value);
  for (const page of filtered.value) {
    if (value) next.add(page.id);
    else next.delete(page.id);
  }
  selected.value = next;
}

function setSelected(id: string, value: boolean): void {
  const next = new Set(selected.value);
  if (value) next.add(id);
  else next.delete(id);
  selected.value = next;
}

// The settings dialog mounts its panels on open, so this panel selects every
// page when the export opens.
onMounted(() => {
  selected.value = new Set(pages.value.map((page) => page.id));
});

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(timestamp));
}

async function run(): Promise<void> {
  if (busy.value || !selected.value.size || !hasArtifacts.value) return;

  busy.value = true;
  error.value = "";
  try {
    if (!engineAvailable()) {
      // Project exports read the stdlib out of the engine. Rendering would
      // work in the worker, but stop instead of writing a bundle without it.
      error.value = t("engine.failedBody");

      return;
    }

    const typstState = await useTypst();
    const { name, files, warnings } = await buildWorkspaceExport(
      props.store,
      [...selected.value],
      { ...options.value },
      typstState,
    );
    await saveExport(name, files);
    if (warnings.length) {
      pushToast({ title: warnings.join(" "), variant: "warning", duration: 10_000 });
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="workspace-export">
    <p class="workspace-export__intro">{{ $t("exportWorkspace.description") }}</p>

    <section class="export-section">
      <div class="workspace-export__section-head">
        <h3 class="export-section__title">{{ $t("exportWorkspace.pagesTitle") }}</h3>
        <span class="workspace-export__count">
          {{ $t("exportWorkspace.selectedCount", { count: selected.size }) }}
        </span>
      </div>

      <div class="workspace-export__toolbar">
        <UiTextField
          v-model="query"
          class="workspace-export__search"
          type="search"
          :placeholder="$t('exportWorkspace.search')"
          :aria-label="$t('exportWorkspace.search')"
        >
          <template #leading>
            <MsIcon class="workspace-export__search-icon" name="search" :size="20" />
          </template>
        </UiTextField>
        <UiButton variant="plain" @click="setAll(!allSelected)">
          {{ allSelected ? $t("exportWorkspace.none") : $t("exportWorkspace.all") }}
        </UiButton>
      </div>

      <div class="workspace-export__filters">
        <UiCheckbox v-model="dailyOnly" :label="$t('exportWorkspace.daily')" />
      </div>

      <p v-if="!filtered.length" class="workspace-export__hint">
        {{ $t("exportWorkspace.empty") }}
      </p>
      <ul v-else class="workspace-export__pages">
        <li v-for="page in filtered" :key="page.id">
          <UiCheckbox
            :model-value="selected.has(page.id)"
            @update:model-value="(value) => setSelected(page.id, value)"
          >
            <span class="workspace-export__page-title">{{ page.title }}</span>
            <span class="workspace-export__page-meta">
              {{ page.path }} · {{ formatDate(page.updatedAt) }}
            </span>
          </UiCheckbox>
        </li>
      </ul>
    </section>

    <ExportOptionsForm :options="options" @update:options="applyOptions" />

    <section class="export-section">
      <div class="export-section__heading">
        <h3 class="export-section__title">{{ $t("exportWorkspace.outputTitle") }}</h3>
        <p class="export-section__hint">{{ $t("exportWorkspace.outputHint") }}</p>
      </div>

      <UiTabs
        v-model="outputMode"
        :options="outputOptions"
        :label="$t('exportWorkspace.outputTitle')"
      />
    </section>

    <p class="workspace-export__hint">{{ $t("exportWorkspace.hint") }}</p>
    <p v-if="error" class="workspace-export__error" role="alert">{{ error }}</p>

    <div class="workspace-export__actions">
      <UiButton variant="primary" :disabled="busy || !selected.size || !hasArtifacts" @click="run">
        {{ busy ? $t("exportPage.working") : $t("exportPage.export") }}
      </UiButton>
    </div>
  </div>
</template>

<style>
.workspace-export {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.workspace-export__intro {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

.workspace-export__toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.workspace-export__search {
  flex: 1;
  min-width: 0;
}

.workspace-export__search-icon {
  color: var(--color-text-secondary);
}

.workspace-export__filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.workspace-export__count {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__pages {
  list-style: none;
  margin: 0;
  padding: var(--space-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-0-5);
  max-height: min(34vh, 15rem);
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.workspace-export__pages .ui-checkbox {
  width: 100%;
  align-items: flex-start;
  padding: var(--space-1) var(--space-1-5);
  border-radius: var(--radius-sm);
}

.workspace-export__pages .ui-checkbox:hover {
  background: var(--color-surface-2);
}

.workspace-export__page-title {
  display: block;
}

.workspace-export__page-meta {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.workspace-export__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__error {
  max-height: 10rem;
  margin: 0;
  overflow: auto;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-danger);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.workspace-export__actions {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-border);
}
</style>
