<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import { DEFAULT_SETTINGS } from "@typbase/typing";

import type { SearchQueryMode, SearchResultItem } from "~/lib/search";

import { searchQueryMode } from "~/lib/search";

const props = defineProps<{
  store: WorkspaceStore;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "open", payload: { pageId: string; from?: number; to?: number }): void;
}>();

const { t } = useI18n();
const { ensure, search, status } = useSearch();

/** Touch devices lose the keyboard hints. The shell turns into a drawer. */
const isTouch = useCoarsePointer();

/** One recent page. Hits come from the search index instead. */
interface RecentItem {
  pageId: string;
  path: string;
  title: string;
}

interface HitEntry {
  hit: SearchResultItem;
  /** Position in the flat hit order the arrow keys walk. */
  index: number;
}

interface HitGroup {
  pageId: string;
  path: string;
  title: string;
  hits: HitEntry[];
}

const query = ref("");
const results = ref<SearchResultItem[]>([]);
const recent = ref<RecentItem[]>([]);
const active = ref(0);
const searching = ref(false);
const loose = ref(false);
const panel = ref<"results" | "settings">("results");

/** Hits grouped by page, ordered by each page's best hit. */
const groups = computed<HitGroup[]>(() => {
  const map = new Map<string, HitGroup>();
  for (const hit of results.value) {
    let group = map.get(hit.docId);
    if (!group) {
      group = { pageId: hit.docId, path: hit.path, title: hit.title, hits: [] };
      map.set(hit.docId, group);
    }
    group.hits.push({ hit, index: 0 });
  }

  const list = [...map.values()];
  for (const group of list) group.hits.sort((a, b) => b.hit.score - a.hit.score);
  list.sort((a, b) => (b.hits[0]?.hit.score ?? 0) - (a.hits[0]?.hit.score ?? 0));

  let index = 0;
  for (const group of list) {
    for (const entry of group.hits) entry.index = index++;
  }

  return list;
});

/** Flat hit order, matching the `index` on each entry. */
const flatHits = computed(() =>
  groups.value.flatMap((group) => group.hits.map((entry) => entry.hit)),
);

const settings = computed(() => props.store.getSearchSettings());
const semantic = computed(() => status.value?.semantic ?? settings.value.semantic);
const vecReady = computed(() => status.value?.vecReady ?? false);

const modeKey = computed(() => {
  const keys: Record<SearchQueryMode, string> = {
    text: "palette.modeText",
    hybrid: "palette.modeHybrid",
    loading: "palette.modeLoading",
    unavailable: "palette.modeUnavailable",
  };

  return keys[searchQueryMode(status.value)];
});

/** The chip shows a short label. The tooltip keeps the full mode sentence. */
const chipLabel = computed(() => {
  const s = status.value;
  if (s?.model === "downloading") {
    return s.modelProgress == null
      ? t("palette.chipLoadingUnknown")
      : t("palette.chipLoading", { progress: Math.round(s.modelProgress) });
  }

  return semantic.value ? t("palette.chipSemantic") : t("palette.chipText");
});

const chipTooltip = computed(() =>
  !vecReady.value && !semantic.value ? t("palette.noVec") : t(modeKey.value),
);

const modelStatus = computed(() => {
  const s = status.value;
  if (!s) return "";
  if (s.model === "downloading") {
    return s.modelProgress == null
      ? t("palette.modelDownloadingUnknown")
      : t("palette.modelDownloading", { progress: Math.round(s.modelProgress) });
  }
  if (s.model === "ready") return t("palette.modelReady");
  if (s.model === "error") return t("palette.modelError", { error: s.error ?? "" });

  return t("palette.modelIdle");
});

const indexStats = computed(() => {
  const s = status.value;
  if (!s) return t("palette.indexStarting");

  return t("palette.indexStats", {
    docs: s.docs,
    blocks: s.blocks,
    mode: s.mode === "opfs" ? t("palette.storagePersistent") : t("palette.storageMemory"),
  });
});

/** Progress reported by the manager while it indexes or rebuilds. */
const indexProgress = computed(() => {
  const progress = status.value?.indexing;
  if (!progress || status.value?.indexError) return null;

  return {
    ...progress,
    percent: progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0,
  };
});

const indexingLabel = computed(() => {
  const progress = status.value?.indexing;
  if (!progress) return "";

  const key =
    progress.reason === "checking"
      ? "palette.checkingIndex"
      : progress.reason === "rebuild"
        ? "palette.rebuildingProgress"
        : "palette.indexingProgress";

  return t(key, { done: progress.done, total: progress.total });
});

const modelDraft = ref(settings.value.embeddingModel);

/** Block kinds worth naming, since "other" is the default paragraph. */
function kindKey(kind: string): string | null {
  const keys: Record<string, string> = {
    heading: "palette.kindHeading",
    list: "palette.kindList",
    raw: "palette.kindRaw",
    math: "palette.kindMath",
  };

  return keys[kind] ?? null;
}

const input = useTemplateRef("input");
const root = useTemplateRef("root");
const resultsEl = useTemplateRef("resultsEl");

const runSearch = useDebounceFn(async (value: string) => {
  // A debounced call can land after the input was cleared or changed.
  if (value !== query.value) return;

  const s = search.value;
  if (!s) {
    results.value = [];
    searching.value = false;
    loose.value = false;

    return;
  }

  searching.value = true;
  try {
    const result = await s.query(value);
    // A slow query must not replace the results for a newer input.
    if (value !== query.value) return;

    results.value = result.items;
    loose.value = result.loose;
    active.value = 0;
  } finally {
    if (value === query.value) searching.value = false;
  }
}, 220);

watch(query, (value) => {
  active.value = 0;
  loose.value = false;
  if (!value.trim()) {
    results.value = [];
    searching.value = false;
    return;
  }

  void runSearch(value);
});

// The index worker queues queries behind sqlite init, so a search that lands
// before the index is ready returns nothing. Run it again once ready lands,
// and once per index batch while the first build is still filling in.
watch(
  () => [status.value?.ready, status.value?.blocks] as const,
  ([ready]) => {
    if (ready && query.value.trim()) void runSearch(query.value);
  },
);

// Arrow keys move past the visible area otherwise.
watch(active, () => {
  void nextTick(() => {
    resultsEl.value
      ?.querySelector(`[data-hit="${active.value}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
});

onMounted(() => {
  input.value?.focus();
  // The settings panel has no focused input, so listen at the window instead
  // of relying on keydown bubbling through the panel root.
  window.addEventListener("keydown", onKeydown);
  // The toolbar menu that opened the palette restores focus to its trigger
  // once it finishes closing, and a palette without focus sends keystrokes to
  // the editor behind it. Pull focus back while the palette is open.
  window.addEventListener("focusin", onFocusIn);

  recent.value = props.store
    .listPages()
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8)
    .map((page) => ({ pageId: page.id, path: page.path, title: page.title }));
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("focusin", onFocusIn);
});

function onFocusIn(event: FocusEvent) {
  const target = event.target as Node | null;
  if (target && root.value?.contains(target)) return;

  input.value?.focus();
}

function onKeydown(event: KeyboardEvent) {
  if (panel.value === "settings") {
    if (event.key === "Escape") {
      event.preventDefault();
      void showResults();
    }

    return;
  }

  const list: Array<SearchResultItem | RecentItem> = query.value.trim()
    ? flatHits.value
    : recent.value;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    active.value = Math.min(list.length - 1, active.value + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    active.value = Math.max(0, active.value - 1);
  } else if (event.key === "Enter") {
    // Cancel the default: opening a result focuses the editor while this key
    // is still being processed, and an uncancelled Enter would land there as
    // a newline and replace the selection.
    event.preventDefault();
    const item = list[active.value];
    if (item) openEntry(item);
  } else if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
  }
}

async function openEntry(item: SearchResultItem | RecentItem) {
  if ("docId" in item) {
    const range = item.rawRange ?? (await search.value?.resolveRange(item)) ?? null;
    emit("open", {
      pageId: item.docId,
      from: range?.from,
      to: range?.to,
    });
  } else {
    emit("open", { pageId: item.pageId });
  }
}

function showSettings() {
  panel.value = "settings";
}

async function showResults() {
  panel.value = "results";
  await nextTick();
  input.value?.focus();
}

async function toggleSemantic(enabled: boolean) {
  if (enabled === semantic.value) return;
  if (enabled && !vecReady.value) return;

  props.store.updateSettings({
    search: { ...props.store.getSearchSettings(), semantic: enabled },
  });
  if (enabled) {
    const manager = search.value ?? (await ensure(props.store));
    await manager.reembedAll();
  }
}

async function applyModel() {
  const value = modelDraft.value.trim() || DEFAULT_SETTINGS.search.embeddingModel;
  modelDraft.value = value;
  if (value === settings.value.embeddingModel) return;

  props.store.updateSettings({ search: { ...settings.value, embeddingModel: value } });
  if (semantic.value) {
    const manager = search.value ?? (await ensure(props.store));
    await manager.reembedAll();
  }
}

async function resetModel() {
  modelDraft.value = DEFAULT_SETTINGS.search.embeddingModel;
  await applyModel();
}

async function rebuildIndex() {
  await (search.value ?? (await ensure(props.store))).rebuild();
}

async function retryIndex() {
  const manager = search.value ?? (await ensure(props.store));
  manager.restart();
}
</script>

<template>
  <div ref="root" class="search-palette-panel">
    <template v-if="panel === 'results'">
      <UiTextField
        ref="input"
        v-model="query"
        size="large"
        :placeholder="$t('palette.placeholder')"
        :aria-label="$t('palette.label')"
        role="combobox"
        aria-expanded="true"
        aria-controls="search-results"
        class="search-palette-panel__input"
      >
        <template #leading>
          <MsIcon name="search" :size="20" class="search-palette-panel__icon" />
        </template>
        <template #trailing>
          <MsIcon
            v-if="searching"
            name="progress_activity"
            :size="20"
            class="search-palette-panel__spinner"
          />
        </template>
      </UiTextField>
      <span v-if="searching" class="visually-hidden" role="status">
        {{ $t("palette.searching") }}
      </span>

      <div
        v-if="indexProgress"
        class="search-palette-panel__indexing"
        role="status"
        aria-live="polite"
      >
        <span class="search-palette-panel__indexing-label">{{ indexingLabel }}</span>
        <UiProgress
          class="search-palette-panel__progress"
          :value="indexProgress.percent"
          :aria-label="indexingLabel"
        />
      </div>

      <div v-if="status?.indexError" class="search-palette-panel__error" role="alert">
        <span>{{ $t("palette.indexError", { error: status.indexError }) }}</span>
        <UiButton size="small" variant="ghost" @click="retryIndex">
          {{ $t("palette.retry") }}
        </UiButton>
      </div>

      <div class="search-palette-panel__body">
        <p v-if="loose && query.trim() && groups.length" class="search-palette-panel__loose">
          {{ $t("palette.looseMatches") }}
        </p>

        <div
          v-if="query.trim() && groups.length"
          id="search-results"
          ref="resultsEl"
          role="listbox"
        >
          <section v-for="group in groups" :key="group.pageId" class="search-palette-panel__group">
            <header class="search-palette-panel__page">
              <span class="search-palette-panel__page-title">{{ group.title || group.path }}</span>
              <span class="search-palette-panel__page-path">{{ group.path }}</span>
            </header>
            <ul class="search-palette-panel__hits">
              <li
                v-for="entry in group.hits"
                :key="`${group.pageId}:${entry.index}`"
                role="option"
                :data-hit="entry.index"
                :aria-selected="entry.index === active"
                class="search-palette-panel__result"
                :class="{ 'search-palette-panel__result--active': entry.index === active }"
                @mousemove="active = entry.index"
                @click="openEntry(entry.hit)"
              >
                <UiBadge v-if="kindKey(entry.hit.kind)" variant="outline" shape="rounded">
                  {{ $t(kindKey(entry.hit.kind)!) }}
                </UiBadge>
                <div class="search-palette-panel__snippet">
                  <template
                    v-for="(segment, segmentIndex) in entry.hit.snippet"
                    :key="segmentIndex"
                  >
                    <mark v-if="segment.match" class="search-palette-panel__match">
                      {{ segment.text }}
                    </mark>
                    <span v-else>{{ segment.text }}</span>
                  </template>
                </div>
              </li>
            </ul>
          </section>
        </div>

        <template v-else-if="!query.trim() && recent.length">
          <p class="search-palette-panel__section">{{ $t("palette.recent") }}</p>
          <ul class="search-palette-panel__results" role="listbox">
            <li
              v-for="(item, index) in recent"
              :key="item.pageId"
              role="option"
              :aria-selected="index === active"
              class="search-palette-panel__result"
              :class="{ 'search-palette-panel__result--active': index === active }"
              @mousemove="active = index"
              @click="openEntry(item)"
            >
              <div class="search-palette-panel__title">
                <span class="search-palette-panel__name">{{ item.title || item.path }}</span>
              </div>
              <div class="search-palette-panel__path">{{ item.path }}</div>
            </li>
          </ul>
        </template>

        <p v-else-if="query.trim() && indexProgress" class="search-palette-panel__hint">
          {{ indexingLabel }}
        </p>
        <p v-else-if="query.trim() && !status?.ready" class="search-palette-panel__hint">
          {{ $t("palette.indexing") }}
        </p>
        <p v-else-if="searching" class="search-palette-panel__hint">
          {{ $t("palette.searching") }}
        </p>
        <p v-else-if="query.trim()" class="search-palette-panel__hint">
          {{ $t("palette.noMatches") }}
        </p>
        <p v-else class="search-palette-panel__hint">{{ $t("palette.prompt") }}</p>
      </div>

      <footer class="search-palette-panel__footer">
        <span v-if="!isTouch" class="search-palette-panel__keys">
          {{ $t("palette.hintKeys") }}
        </span>
        <span class="search-palette-panel__actions">
          <span v-if="query.trim() && results.length" class="search-palette-panel__count">
            {{
              $t(
                "palette.resultCount",
                { count: results.length, pages: groups.length },
                results.length,
              )
            }}
          </span>
          <!-- <UiTooltip :text="chipTooltip" side="top">
            <button
              type="button"
              class="button button--ghost search-palette-panel__mode"
              :class="{
                'search-palette-panel__mode--on': semantic,
                'search-palette-panel__mode--error': status?.model === 'error',
              }"
              :aria-disabled="!vecReady && !semantic"
              :aria-pressed="semantic"
              @click="toggleSemantic(!semantic)"
            >
              <MsIcon
                :name="status?.model === 'downloading' ? 'progress_activity' : 'stars'"
                :size="16"
                :class="{ 'search-palette-panel__spinner': status?.model === 'downloading' }"
              />
              <span class="search-palette-panel__mode-label">{{ chipLabel }}</span>
            </button>
          </UiTooltip> -->
          <UiIconButton
            icon="tune"
            :label="$t('palette.settings')"
            variant="ghost"
            :size="20"
            @click="showSettings"
          />
        </span>
      </footer>
    </template>

    <template v-else>
      <header class="search-palette-panel__header">
        <UiIconButton
          icon="arrow_back"
          :label="$t('palette.back')"
          variant="ghost"
          :size="20"
          @click="showResults"
        />
        <h2 class="search-palette-panel__heading">{{ $t("palette.settings") }}</h2>
      </header>

      <div class="search-palette-panel__body search-palette-panel__settings">
        <UiSwitch
          :model-value="semantic"
          :label="$t('palette.semantic')"
          :disabled="!vecReady && !semantic"
          @update:model-value="toggleSemantic"
        />
        <p class="search-palette-panel__hint">{{ $t("palette.semanticHint") }}</p>
        <p v-if="!vecReady" class="search-palette-panel__hint search-palette-panel__hint--error">
          {{ $t("palette.noVec") }}
        </p>
        <p v-else-if="semantic" class="search-palette-panel__hint">{{ modelStatus }}</p>
        <UiProgress
          v-if="semantic && status?.model === 'downloading' && status.modelProgress != null"
          class="search-palette-panel__progress search-palette-panel__progress--inline"
          :value="status.modelProgress"
        />

        <label class="search-palette-panel__field">
          <span class="search-palette-panel__field-label">{{ $t("palette.model") }}</span>
          <UiTextField v-model="modelDraft" @change="applyModel" />
        </label>
        <p class="search-palette-panel__hint">{{ $t("palette.modelHint") }}</p>
        <div class="search-palette-panel__buttons">
          <UiButton size="small" variant="ghost" @click="resetModel">
            {{ $t("palette.modelReset") }}
          </UiButton>
        </div>

        <div class="search-palette-panel__divider" />

        <p class="search-palette-panel__hint">{{ indexStats }}</p>
        <div
          v-if="indexProgress"
          class="search-palette-panel__indexing"
          role="status"
          aria-live="polite"
        >
          <span class="search-palette-panel__indexing-label">{{ indexingLabel }}</span>
          <UiProgress
            class="search-palette-panel__progress"
            :value="indexProgress.percent"
            :aria-label="indexingLabel"
          />
        </div>
        <p
          v-if="status?.indexError"
          class="search-palette-panel__hint search-palette-panel__hint--error"
        >
          {{ $t("palette.indexError", { error: status.indexError }) }}
        </p>
        <div class="search-palette-panel__buttons">
          <UiButton size="small" @click="rebuildIndex">{{ $t("palette.rebuild") }}</UiButton>
          <span class="search-palette-panel__hint search-palette-panel__hint--inline">
            {{ $t("palette.rebuildHint") }}
          </span>
        </div>
      </div>
    </template>
  </div>
</template>

<style>
.search-palette-panel {
  display: block flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.search-palette-panel__input {
  flex: none;
}

.search-palette-panel__icon {
  color: var(--color-text-secondary);
}

.search-palette-panel__actions {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
  margin-inline-start: auto;
}

.search-palette-panel__spinner {
  color: var(--color-text-secondary);
  animation: search-palette-panel-spin 0.9s linear infinite;
}

@keyframes search-palette-panel-spin {
  to {
    transform: rotate(360deg);
  }
}

.search-palette-panel__indexing {
  display: block flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-1);

  padding-block: var(--space-1-5) var(--space-1);
  padding-inline: var(--space-2-5);
}

.search-palette-panel__indexing-label {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.search-palette-panel__progress {
  flex: none;
  margin: 0;
}

.search-palette-panel__progress--inline {
  margin: 0;
}

.search-palette-panel__error {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  margin-block: 0 var(--space-1);
  margin-inline: var(--space-2);
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border: 1px solid color-mix(in srgb, var(--color-danger) 32%, transparent);
  border-radius: var(--radius-sm);

  font-size: var(--text-xs);
  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.search-palette-panel__loose {
  margin-block: var(--space-1) 0;
  margin-inline: var(--space-2-5);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.search-palette-panel__body {
  overflow-block: auto;
  flex: 1 1 auto;
  min-block-size: 0;
}

.search-palette-panel__section {
  margin-block: var(--space-2-5) var(--space-1);
  margin-inline: var(--space-2-5);

  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.search-palette-panel__hint {
  margin: var(--space-2-5);
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.search-palette-panel__hint--inline {
  margin: 0;
  font-size: var(--text-xs);
}

.search-palette-panel__hint--error {
  color: var(--color-danger);
}

.search-palette-panel__footer {
  display: block flex;
  flex: none;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-border);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.search-palette-panel__keys {
  padding-inline-start: var(--space-3);
  white-space: nowrap;
}

.search-palette-panel__count {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.search-palette-panel__mode {
  /* Same control height and rhythm as the footer's icon buttons. */
  block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-2);
  color: var(--color-text-secondary);
}

.search-palette-panel__mode-label {
  white-space: nowrap;
}

.search-palette-panel__mode--on {
  color: var(--color-accent);
}

.search-palette-panel__mode--error {
  color: var(--color-danger);
}

.search-palette-panel__mode[aria-disabled="true"] {
  cursor: default;
  opacity: 0.55;
}

.search-palette-panel__mode[aria-disabled="true"]:hover {
  background: transparent;
}

.search-palette-panel__header {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;

  padding-block: var(--space-1);
  padding-inline: var(--space-1-5);
}

.search-palette-panel__heading {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
}

.search-palette-panel__settings {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);

  padding-block: var(--space-1) var(--space-2);
  padding-inline: var(--space-2-5);
}

.search-palette-panel__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
}

.search-palette-panel__field-label {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.search-palette-panel__buttons {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.search-palette-panel__divider {
  block-size: 1px;
  margin-block: var(--space-1);
  margin-inline: 0;
  background: var(--color-border);
}

.search-palette-panel__results,
.search-palette-panel__hits {
  margin: 0;
  padding: 0;
  list-style: none;
}

.search-palette-panel__group {
  padding-block-start: var(--space-1);
}

.search-palette-panel__page {
  display: block flex;
  gap: var(--space-2);
  align-items: baseline;

  padding-block: var(--space-1-5) var(--space-0-5);
  padding-inline: var(--space-2-5);
}

.search-palette-panel__page-title {
  flex: none;

  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.search-palette-panel__page-path {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-2xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;

  opacity: 0.8;
}

.search-palette-panel__result {
  cursor: pointer;
  padding-block: var(--space-2);
  padding-inline: var(--space-2-5);
  border-radius: max(0px, calc(var(--radius-lg) - var(--space-2)));
}

.search-palette-panel__result--active {
  background: var(--color-accent-soft);
}

.search-palette-panel__title {
  display: block flex;
  gap: var(--space-4);
  justify-content: space-between;

  font-size: var(--text-md);
  font-weight: 600;
}

.search-palette-panel__name {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-palette-panel__path {
  overflow: hidden;

  margin-block-start: var(--space-0-5);

  font-size: var(--text-2xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-palette-panel__snippet {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.search-palette-panel__match {
  padding-block: 0;
  padding-inline: 1px;
  border-radius: var(--radius-xs);

  color: inherit;

  background: var(--color-warning-soft);
}

@media (width <= 40rem) {
  .search-palette-panel__result {
    padding: var(--space-3);
    border-radius: max(0px, calc(var(--radius-lg) - var(--space-3)));
  }

  .search-palette-panel__footer {
    flex-wrap: wrap;
    padding-block-end: var(--space-1);
  }

  .search-palette-panel__mode-label {
    display: none;
  }
}
</style>
