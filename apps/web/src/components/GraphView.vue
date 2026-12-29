<script setup lang="ts">
import type { GraphSettings } from "@typbase/typing";

import { DEFAULT_SETTINGS } from "@typbase/typing";

import { buildGraph } from "~/lib/graph";
import { testApi } from "~/lib/testApi";
import { resolveTheme } from "~/lib/themes";

const props = defineProps<{
  pageId: string | null;
}>();

const emit = defineEmits<{
  (e: "openPage", id: string): void;
  (e: "close"): void;
}>();

const { t } = useI18n();
const { workspace } = useWorkspace();
const { index, status, ensure, setWanted, clearWanted } = useLinks();

/**
 * The graph wants its visible pages resolved: a query loop inside the view
 * is an edge like any other. Pages outside a local graph stay untouched.
 */
const owner = Symbol("graph");

const resolving = computed(() => {
  const value = status.value;

  return Boolean(value && (value.resolving !== null || value.pending > 0));
});

const graphCanvas = useTemplateRef<{ fit: () => void }>("graphCanvas");
const query = ref("");
const selectedId = ref<string | null>(null);

const settings = useWorkspaceValue(
  workspace,
  ["settings"],
  (store) => store.getSettings().graph ?? DEFAULT_SETTINGS.graph,
  DEFAULT_SETTINGS.graph,
);

const pages = useWorkspaceValue(workspace, ["pages"], (store) => store.listPages(), []);

const categories = useWorkspaceValue(
  workspace,
  ["categories"],
  (store) => store.listCategories(),
  [],
);

const tags = computed(() => {
  const set = new Set<string>();
  for (const page of pages.value) {
    for (const tag of page.tags) set.add(tag);
  }

  return [...set].sort();
});

const graph = computed(() => {
  void status.value;

  return buildGraph(pages.value, index.value?.allRecords() ?? [], {
    local: settings.value.local,
    rootId: props.pageId,
    depth: settings.value.localDepth,
    categoryId: settings.value.categoryId,
    tag: settings.value.tag,
    showOrphans: settings.value.showOrphans,
  });
});

/** The local graph's root page. The header names it so the scope is obvious. */
const rootPage = computed(() => {
  if (!settings.value.local || !props.pageId) return null;

  return pages.value.find((page) => page.id === props.pageId) ?? null;
});

const isLocal = computed(() => rootPage.value !== null);
// const graphTitle = computed(() => (isLocal.value ? t("graph.local") : t("graph.title")));

watch(
  graph,
  (value) =>
    setWanted(
      owner,
      value.nodes.map((node) => node.id),
    ),
  { immediate: true },
);

const palette = useWorkspaceValue(
  workspace,
  ["settings"],
  (store) => resolveTheme(store.getSettings()).palette,
  resolveTheme({ theme: "light" }).palette,
);

const matchIds = computed<Set<string> | null>(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return null;

  return new Set(
    graph.value.nodes
      .filter((node) => node.title.toLowerCase().includes(needle))
      .map((node) => node.id),
  );
});

const categoryOptions = computed(() => [
  { value: "all", label: t("graph.all") },
  ...categories.value.map((category) => ({ value: category.id, label: category.name })),
]);
const tagOptions = computed(() => [
  { value: "all", label: t("graph.all") },
  ...tags.value.map((tag) => ({ value: tag, label: tag })),
]);
const depthOptions = computed(() => [
  { value: "1", label: t("graph.depthOne") },
  { value: "2", label: t("graph.depthTwo") },
]);
const labelOptions = computed(() => [
  { value: "auto", label: t("graph.labelsAuto") },
  { value: "always", label: t("graph.labelsAlways") },
  { value: "never", label: t("graph.labelsNever") },
]);
const groupOptions = computed(() => [
  { value: "none", label: t("graph.groupNone") },
  { value: "category", label: t("graph.groupCategory") },
]);

function update(patch: Partial<GraphSettings>): void {
  const value = workspace.value;
  if (!value) return;

  value.updateSettings({ graph: { ...settings.value, ...patch } });
}

const localChoice = computed({
  get: () => settings.value.local,
  set: (value: boolean) => update({ local: value }),
});
const orphansChoice = computed({
  get: () => settings.value.showOrphans,
  set: (value: boolean) => update({ showOrphans: value }),
});
const depthChoice = computed({
  get: () => String(settings.value.localDepth),
  set: (value: string) => update({ localDepth: Number(value) === 2 ? 2 : 1 }),
});
const categoryChoice = computed({
  get: () => settings.value.categoryId ?? "all",
  set: (value: string) => update({ categoryId: value === "all" ? null : value }),
});
const tagChoice = computed({
  get: () => settings.value.tag ?? "all",
  set: (value: string) => update({ tag: value === "all" ? null : value }),
});
const labelsChoice = computed({
  get: () => settings.value.labels,
  set: (value: string) =>
    update({ labels: value === "always" || value === "never" ? value : "auto" }),
});
const groupChoice = computed({
  get: () => settings.value.groupBy,
  set: (value: string) => update({ groupBy: value === "category" ? "category" : "none" }),
});

/**
 * Non-default filter count for the toolbar badge. Scope depth counts only
 * while local mode is on, since it does nothing otherwise.
 */
const activeFilters = computed(() => {
  const value = settings.value;
  let count = 0;
  if (value.categoryId) count += 1;
  if (value.tag) count += 1;
  if (value.labels !== "auto") count += 1;
  if (value.groupBy !== "none") count += 1;
  if (!value.showOrphans) count += 1;
  if (value.local && value.localDepth !== 1) count += 1;

  return count;
});

onMounted(() => {
  if (workspace.value) ensure(workspace.value);
  testApi.graphStats = () => ({ nodes: graph.value.nodes.length, edges: graph.value.edges.length });
});

watch(workspace, (value) => {
  if (value) {
    ensure(value);
    setWanted(
      owner,
      graph.value.nodes.map((node) => node.id),
    );
  }
});

onBeforeUnmount(() => {
  clearWanted(owner);
  testApi.graphStats = null;
});
</script>

<template>
  <div class="graph">
    <header
      class="graph__header"
      :class="{ 'graph__header--resolving': resolving }"
      data-tauri-drag-region="deep"
    >
      <slot name="nav-toggle" />
      <slot name="scope" />
      <!-- <MsIcon name="hub" :size="20" class="graph__icon" /> -->
      <span class="graph__title">{{ $t("graph.title") }}</span>
      <!-- <UiTooltip v-if="rootPage" :text="t('graph.openContextPage')">
        <button type="button" class="graph__context" @click="emit('openPage', rootPage.id)">
          <MsIcon name="description" :size="14" />
          <span class="graph__context-title">
            {{ t("graph.aroundPage", { title: rootPage.title }) }}
          </span>
        </button>
      </UiTooltip> -->
      <!-- <span class="graph__stats">
        {{ t("graph.stats", { pages: graph.nodes.length, backlinks: graph.edges.length }) }}
      </span> -->
      <!-- <span v-if="resolving" class="graph__resolving" aria-live="polite">
        {{ t("graph.resolving", { count: status?.pending ?? 0 }) }}
      </span> -->
      <div class="graph__actions">
        <UiIconButton
          icon="fit_screen"
          :label="t('graph.fit')"
          variant="ghost"
          :size="20"
          @click="graphCanvas?.fit()"
        />
        <UiIconButton
          icon="close"
          :label="t('graph.close')"
          variant="ghost"
          :size="20"
          @click="emit('close')"
        />
      </div>
    </header>

    <div class="graph__toolbar">
      <UiTextField
        v-model="query"
        class="graph__search"
        :label="t('graph.search')"
        :placeholder="t('graph.search')"
      >
        <template #leading>
          <MsIcon name="search" :size="20" class="graph__search-icon" />
        </template>
      </UiTextField>

      <!-- <UiTooltip v-if="rootPage" :text="t('graph.openContextPage')">
        <button type="button" class="graph__context" @click="emit('openPage', rootPage.id)">
          <MsIcon name="description" :size="14" />
          <span class="graph__context-title">
            {{ t("graph.aroundPage", { title: rootPage.title }) }}
          </span>
        </button>
      </UiTooltip> -->

      <UiSwitch v-model="localChoice" :label="t('graph.local')" />

      <UiPopover class="graph__filters" align="start">
        <template #trigger>
          <UiButton variant="plain">
            <MsIcon name="filter_list" :size="20" />
            {{ t("graph.filters") }}
            <UiBadge
              v-if="activeFilters"
              tone="accent"
              variant="solid"
              size="default"
              class="graph__filters-count"
            >
              {{ activeFilters }}
            </UiBadge>
          </UiButton>
        </template>

        <div class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.depth") }}</span>
          <UiSelect
            v-model="depthChoice"
            class="graph__filter-control"
            :options="depthOptions"
            :label="t('graph.depth')"
            :disabled="!settings.local"
          />
        </div>

        <div class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.category") }}</span>
          <UiSelect
            v-model="categoryChoice"
            class="graph__filter-control"
            :options="categoryOptions"
            :label="t('graph.category')"
          />
        </div>

        <div v-if="tags.length > 0" class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.tag") }}</span>
          <UiSelect
            v-model="tagChoice"
            class="graph__filter-control"
            :options="tagOptions"
            :label="t('graph.tag')"
          />
        </div>

        <div class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.labels") }}</span>
          <UiSelect
            v-model="labelsChoice"
            class="graph__filter-control"
            :options="labelOptions"
            :label="t('graph.labels')"
          />
        </div>

        <div class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.groupBy") }}</span>
          <UiSelect
            v-model="groupChoice"
            class="graph__filter-control"
            :options="groupOptions"
            :label="t('graph.groupBy')"
          />
        </div>

        <div class="graph__filter">
          <span class="graph__filter-label">{{ t("graph.orphans") }}</span>
          <UiSwitch v-model="orphansChoice" :aria-label="t('graph.orphans')" />
        </div>
      </UiPopover>
    </div>

    <div class="graph__body">
      <GraphCanvas
        v-if="graph.nodes.length > 0"
        ref="graphCanvas"
        :data="graph"
        :categories="categories"
        :palette="palette"
        :labels="settings.labels"
        :group-by="settings.groupBy"
        :group-labels="{ general: t('graph.groupGeneral'), orphans: t('graph.groupOrphans') }"
        :root-id="settings.local ? props.pageId : null"
        :match-ids="matchIds"
        :selected-id="selectedId"
        @open="emit('openPage', $event)"
        @select="selectedId = $event"
      />

      <p v-else-if="matchIds" class="graph__empty">{{ t("graph.noMatches") }}</p>
      <p v-else class="graph__empty">{{ t("graph.empty") }}</p>
    </div>

    <footer class="graph__hint">{{ t("graph.hint") }}</footer>
  </div>
</template>

<style>
.graph {
  container-name: graph;
  container-type: inline-size;
  display: block flex;
  flex-direction: column;

  block-size: 100%;
  min-block-size: 0;

  background: var(--color-surface);
}

.graph__header {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding: var(--space-2);

  /* border-bottom: 1px solid var(--color-border); */
  background: var(--color-surface-2);
}

.graph__icon,
.graph__search-icon {
  color: var(--color-text-secondary);
}

.graph__title {
  font-size: var(--text-xl);
  font-weight: 600;
  white-space: nowrap;
}

.graph__header .graph__title:first-child {
  margin-inline-start: var(--space-2);
}

.graph__stats,
.graph__resolving {
  overflow: hidden;

  min-inline-size: 0;
  margin-inline-start: var(--space-4);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.graph__resolving {
  opacity: 0.8;
}

.graph__context {
  cursor: pointer;

  display: inline flex;
  flex: 0 1 auto;
  gap: var(--space-1);
  align-items: center;

  min-inline-size: 0;
  max-inline-size: 18rem;
  margin-inline-start: var(--space-3);
  padding-block: var(--space-0-5);
  padding-inline: var(--space-1-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font-family: inherit;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.graph__context:hover,
.graph__context:focus-visible {
  border-color: var(--color-accent);
  color: var(--color-text);
}

.graph__context-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.graph__actions {
  display: inline flex;
  flex: none;
  gap: var(--space-0-5);
  align-items: center;

  margin-inline-start: auto;
}

/* Phones get one secondary line: the progress text replaces the counts
   instead of wrapping both into a three-line header. */
@media (width <= 48rem) {
  .graph__header--resolving .graph__stats {
    display: none;
  }
}

.graph__toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  /* min-height: var(--pane-header-height); */
  padding: var(--pane-header-pad-x);
  padding-block-start: 0;

  background: var(--color-surface-2);
}

.graph__search {
  flex: 1 1 160px;
  min-inline-size: 0;
  max-inline-size: 320px;
}

/* The local toggle and the filters button are controls, not flexible text.
   Without this the toggle label squeezes into two lines before the search
   field gives up its space. */
.graph__toolbar .ui-switch,
.graph__toolbar .ui-switch__label,
.graph__toolbar .button {
  flex: none;
  white-space: nowrap;
}

/* A narrow graph pane gets two rows: search across the top, controls under it.
   The one-row layout left the search field around 100px on a phone. */
@container graph (max-width: 34rem) {
  .graph__toolbar {
    flex-wrap: wrap;
  }

  .graph__search {
    flex-basis: 100%;
    max-inline-size: none;
  }
}

/* Filters live in a popover: each select gets a visible label, and the
   toolbar keeps its controls readable on narrow panes. */
.graph__filters {
  z-index: 65;

  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  min-inline-size: 16rem;
  padding: var(--space-2-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);

  animation: ui-overlay-fade-in var(--motion-fast);
}

.graph__filters[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}

.graph__filter {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.graph__filter-label {
  font-size: var(--text-md);
  color: var(--color-text);
}

.graph__filter-control {
  min-inline-size: 9rem;
}

.graph__filters-count {
  min-inline-size: 1.05rem;
  block-size: 1.05rem;
  padding: 0;
  line-height: var(--leading-none);
}

.graph__body {
  position: relative;
  flex: 1;
  min-block-size: 0;
}

.graph__empty {
  display: block grid;
  place-content: center;

  block-size: 100%;
  margin: 0;

  color: var(--color-text-secondary);
}

.graph__hint {
  padding-block: var(--space-1);
  padding-inline: var(--space-2);
  border-block-start: 1px solid var(--color-border);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
</style>
