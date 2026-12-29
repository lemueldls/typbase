<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import type { BacklinkGroup, LinkRecord } from "~/lib/links";

import { requestReveal } from "~/lib/reveal";

const props = defineProps<{
  pageId: string;
  store: WorkspaceStore;
  /** Fill a side rail instead of the page's bottom panel. */
  rail?: boolean;
}>();

const emit = defineEmits<{
  (e: "openPage", id: string): void;
  (e: "openGraph"): void;
  (e: "close"): void;
}>();

const { t } = useI18n();
const { index, status, ensure, setWanted, clearWanted } = useLinks();

/**
 * Backlinks come from other pages' query loops, so while the panel is open
 * it wants every pending dynamic page resolved.
 */
const owner = Symbol("links-panel");

const resolving = computed(() => {
  const value = status.value;

  return Boolean(value && (value.resolving !== null || value.pending > 0));
});

/** Records and backlinks re-read when the index emits. The page id rebinds. */
const records = computed(() => {
  void status.value;
  void props.pageId;

  return index.value?.recordsFor(props.pageId) ?? [];
});

const backlinks = computed(() => {
  void status.value;
  void props.pageId;

  return index.value?.backlinksFor(props.pageId) ?? [];
});

const failing = computed(() => Boolean(status.value?.error) && !status.value?.ready);

onMounted(() => {
  void ensure(props.store);
  setWanted(owner);
});
watch(
  () => props.store,
  (store) => {
    void ensure(store);
    setWanted(owner);
  },
);
onBeforeUnmount(() => clearWanted(owner));

function title(pageId: string): string {
  return props.store.getPage(pageId)?.title ?? pageId;
}

function openRecord(record: LinkRecord): void {
  if (record.targetId) emit("openPage", record.targetId);
}

/** Backlink mentions jump to the linking call, not the top of the note. */
function openMention(pageId: string, mention: LinkRecord): void {
  emit("openPage", pageId);
  requestReveal(pageId, mention.from, mention.to);
}

function mentionCount(group: BacklinkGroup): string {
  return t("links.mentions", { count: group.mentions.length });
}
</script>

<template>
  <section class="links" :class="{ 'links--rail': rail }" :aria-label="t('links.title')">
    <header class="links__header">
      <!-- <MsIcon name="link" :size="20" /> -->
      <span class="links__title">{{ t("links.title") }}</span>
      <!-- <UiTruncatedText class="links__context" :text="title(pageId)" /> -->
      <span class="links__counts">
        {{ t("links.countOutgoing", { count: records.length }) }} ·
        {{ t("links.countBacklinks", { count: backlinks.length }) }}
      </span>
      <!-- <span v-if="resolving" class="links__resolving" aria-live="polite">
        {{ t("links.resolving", { count: status?.pending ?? 0 }) }}
      </span> -->
      <div class="links__actions">
        <slot name="rail-actions" />
        <UiIconButton
          icon="hub"
          :label="t('links.openGraph')"
          variant="ghost"
          :size="20"
          @click="emit('openGraph')"
        />
        <UiIconButton
          icon="close"
          :label="t('links.collapse')"
          variant="ghost"
          :size="20"
          @click="emit('close')"
        />
      </div>
    </header>

    <p v-if="failing" class="links__empty">{{ t("links.degraded") }}</p>

    <div v-else class="links__body">
      <section class="links__section" :aria-label="t('links.outgoing')">
        <h3 class="links__section-title">
          <span>{{ t("links.outgoing") }}</span>
          <span class="links__section-count">{{ records.length }}</span>
        </h3>
        <p v-if="records.length === 0" class="links__empty">{{ t("links.noOutgoing") }}</p>
        <ul v-else class="links__list">
          <li v-for="record in records" :key="`${record.sourceId}:${record.from}`">
            <button type="button" class="links__row" @click="openRecord(record)">
              <MsIcon
                :name="record.kind === 'embed' ? 'article' : 'link'"
                :size="16"
                class="links__row-icon"
              />
              <span class="links__row-body">
                <UiTruncatedText
                  class="links__row-title"
                  :text="record.targetId ? title(record.targetId) : record.target"
                />
              </span>
            </button>
          </li>
        </ul>
      </section>

      <section class="links__section" :aria-label="t('links.backlinks')">
        <h3 class="links__section-title">
          <span>{{ t("links.backlinks") }}</span>
          <span class="links__section-count">{{ backlinks.length }}</span>
        </h3>
        <p v-if="backlinks.length === 0" class="links__empty">{{ t("links.noBacklinks") }}</p>
        <ul v-else class="links__list">
          <li v-for="group in backlinks" :key="group.pageId" class="links__group">
            <button type="button" class="links__group-head" @click="emit('openPage', group.pageId)">
              <MsIcon name="description" :size="16" class="links__row-icon" />
              <UiTruncatedText class="links__row-title" :text="title(group.pageId)" />
              <!-- <span class="links__mentions">{{ mentionCount(group) }}</span> -->
            </button>
            <ul class="links__mentions-list">
              <li v-for="mention in group.mentions" :key="mention.from">
                <button
                  type="button"
                  class="links__row links__row--mention"
                  @click="openMention(group.pageId, mention)"
                >
                  <span class="links__snippet"
                    ><span>{{ mention.snippet.text.slice(0, mention.snippet.from) }}</span
                    ><mark class="links__mark">{{
                      mention.snippet.text.slice(mention.snippet.from, mention.snippet.to)
                    }}</mark
                    ><span>{{ mention.snippet.text.slice(mention.snippet.to) }}</span></span
                  >
                </button>
              </li>
            </ul>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>

<style>
.links {
  display: block flex;
  flex: none;
  flex-direction: column;

  block-size: min(40%, 22rem);
  min-block-size: 0;
  border-block-start: 1px solid var(--color-border);

  background: var(--color-surface);
}

.links--rail {
  block-size: 100%;
  border-block-start: 0;
}

.links--rail .links__body {
  grid-template-columns: minmax(0, 1fr);
}

.links--rail .links__counts {
  display: none;
}

.links__header {
  display: block flex;
  gap: var(--space-3);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.links__title {
  margin-inline-start: var(--space-2);
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--color-text);
}

.links__context {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.links__counts {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.links__resolving {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (width <= 48rem) {
  .links__resolving {
    display: none;
  }
}

.links__actions {
  display: inline flex;
  gap: var(--space-0-5);
  align-items: center;
  margin-inline-start: auto;
}

.links__body {
  overflow-block: auto;
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--space-2);

  min-block-size: 0;
  padding: var(--space-2);
}

.links__section {
  min-inline-size: 0;
}

.links__section-title {
  display: block flex;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;

  margin-block: 0 var(--space-1);
  margin-inline: 0;

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.links__section-count {
  flex: none;
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0;
}

.links__list,
.links__mentions-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.links__row {
  cursor: pointer;

  display: block flex;
  gap: var(--space-1);
  align-items: flex-start;

  inline-size: 100%;
  padding: var(--space-1);
  border: none;
  border-radius: var(--radius-sm);

  font-family: inherit;
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.links__row:hover {
  background: var(--color-surface-2);
}

.links__row--mention {
  padding-inline-start: var(--space-4);
}

.links__row-icon {
  flex: none;
  margin-block-start: 2px;
  color: var(--color-text-secondary);
}

.links__row-body {
  display: block flex;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.links__row-head {
  display: inline flex;
  gap: var(--space-1);
  align-items: baseline;
  min-inline-size: 0;
}

.links__row-title,
.links__group-head .links__row-title {
  font-size: var(--text-md);
  font-weight: 500;
}

.links__dangling {
  flex: none;
  font-size: var(--text-xs);
  color: var(--color-warning);
}

/* A target from the last resolution: the row stays put and says so, instead of
   vanishing until the query link resolves again. */
.links__stale {
  flex: none;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.links__snippet {
  overflow: hidden;
  display: block flow;

  max-inline-size: 100%;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.links__mark {
  padding-block: 0;
  padding-inline: 2px;
  border-radius: var(--radius-sm);

  color: var(--color-text);

  background: var(--color-accent-soft);
}

.links__group-head {
  cursor: pointer;

  display: block flex;
  gap: var(--space-1);
  align-items: center;

  inline-size: 100%;
  padding: var(--space-1);
  border: none;
  border-radius: var(--radius-sm);

  font-family: inherit;
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.links__group-head:hover {
  background: var(--color-surface-2);
}

.links__mentions {
  flex: none;
  margin-inline: auto var(--space-1);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.links__empty {
  margin: 0;
  padding: var(--space-1);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
</style>
