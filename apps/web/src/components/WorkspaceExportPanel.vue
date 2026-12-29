<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import type { TabOption } from "~/components/ui/Tabs.vue";

import SettingsSection from "~/components/settings/SettingsSection.vue";
import { pushToast } from "~/composables/toasts";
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

    const { name, files, warnings } = await buildWorkspaceExport(props.store, [...selected.value], {
      ...options.value,
    });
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
    <!-- <p class="workspace-export__intro">{{ $t("exportWorkspace.description") }}</p> -->

    <SettingsSection :title="$t('exportWorkspace.pagesTitle')">
      <div class="workspace-export__body">
        <div class="workspace-export__toolbar">
          <UiTextField
            v-model="query"
            class="workspace-export__search"
            type="search"
            :placeholder="$t('exportWorkspace.search')"
            :aria-label="$t('exportWorkspace.search')"
            :disabled="busy"
          >
            <template #leading>
              <MsIcon class="workspace-export__search-icon" name="search" :size="20" />
            </template>
          </UiTextField>
          <UiButton
            variant="plain"
            :icon="allSelected ? 'deselect' : 'select_all'"
            :disabled="busy || !filtered.length"
            @click="setAll(!allSelected)"
          >
            {{ allSelected ? $t("exportWorkspace.none") : $t("exportWorkspace.all") }}
          </UiButton>
        </div>

        <div class="workspace-export__filters">
          <UiCheckbox v-model="dailyOnly" :label="$t('exportWorkspace.daily')" :disabled="busy" />
          <span class="workspace-export__count">
            {{ $t("exportWorkspace.selectedCount", { count: selected.size }) }}
          </span>
        </div>

        <ul class="workspace-export__pages">
          <li v-if="!filtered.length" class="workspace-export__empty">
            {{ $t("exportWorkspace.empty") }}
          </li>
          <li v-for="page in filtered" :key="page.id">
            <UiCheckbox
              :model-value="selected.has(page.id)"
              :disabled="busy"
              @update:model-value="(value) => setSelected(page.id, value)"
            >
              <span class="workspace-export__page-title">{{ page.title }}</span>
              <span class="workspace-export__page-meta">
                {{ page.path }} · {{ formatDate(page.updatedAt) }}
              </span>
            </UiCheckbox>
          </li>
        </ul>
      </div>
    </SettingsSection>

    <SettingsSection :title="$t('exportPage.formatsTitle')">
      <div class="workspace-export__body">
        <ExportFormats :options="options" :disabled="busy" @update:options="applyOptions" />
      </div>
    </SettingsSection>

    <SettingsSection :title="$t('exportPage.renderingTitle')">
      <div class="workspace-export__body">
        <ExportRendering :options="options" :disabled="busy" @update:options="applyOptions" />
      </div>
    </SettingsSection>

    <SettingsSection :title="$t('exportWorkspace.outputTitle')">
      <div class="workspace-export__body">
        <p class="workspace-export__hint">{{ $t("exportWorkspace.outputHint") }}</p>
        <UiTabs
          v-model="outputMode"
          :options="outputOptions"
          :label="$t('exportWorkspace.outputTitle')"
          :disabled="busy"
        />
        <p class="workspace-export__hint">{{ $t("exportWorkspace.hint") }}</p>
        <UiNotice v-if="error" tone="danger">{{ error }}</UiNotice>
        <UiProgress v-if="busy" :value="null" />
        <div class="workspace-export__actions">
          <UiButton
            variant="primary"
            icon="download"
            :disabled="busy || !selected.size || !hasArtifacts"
            @click="run"
          >
            {{ busy ? $t("exportPage.working") : $t("exportWorkspace.export") }}
          </UiButton>
        </div>
      </div>
    </SettingsSection>
  </div>
</template>

<style>
.workspace-export {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.workspace-export__intro {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__body {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
}

.workspace-export__toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
}

.workspace-export__search {
  flex: 1;
  min-inline-size: 0;
}

.workspace-export__search-icon {
  color: var(--color-text-secondary);
}

.workspace-export__filters {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2-5);
  align-items: center;
  justify-content: space-between;
}

.workspace-export__count {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__pages {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-0-5);

  block-size: min(34vb, 16rem);
  margin: 0;
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  list-style: none;

  background: var(--color-surface);
}

.workspace-export__pages > li:not(.workspace-export__empty) {
  flex: none;
}

.workspace-export__pages .ui-checkbox {
  align-items: flex-start;

  inline-size: 100%;
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border-radius: var(--radius-xs);
}

.workspace-export__pages .ui-checkbox:hover {
  background: var(--color-surface-2);
}

.workspace-export__page-title {
  display: block flow;
  font-weight: 500;
}

.workspace-export__page-meta {
  display: block flow;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.workspace-export__empty {
  display: block flex;
  flex: 1;
  align-items: center;
  justify-content: center;

  padding: var(--space-4);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.workspace-export__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.workspace-export__actions {
  display: block flex;
  justify-content: flex-end;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}
</style>
