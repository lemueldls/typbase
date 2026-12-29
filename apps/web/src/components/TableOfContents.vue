<script setup lang="ts">
import type { TextRef } from "@typbase/codemirror";
import type { FileId, HeadingSpan, TypstState } from "@typbase/engine";

import { headingsOf } from "~/lib/engineSyntax";

/**
 * The page outline. It extracts only while the popup is mounted, and parses
 * through the engine's shared tree (the same one highlight and the syntax
 * passes use), so an open outline does not add a parse per keystroke.
 */
const props = defineProps<{
  fileId: FileId;
  text: TextRef;
  typstState: TypstState;
}>();

const emit = defineEmits<{
  (e: "jump", heading: HeadingSpan): void;
  (e: "close"): void;
}>();

const { t } = useI18n();
const root = useTemplateRef<HTMLElement>("root");
const searchInput = useTemplateRef<HTMLInputElement>("searchInput");
const headings = ref<HeadingSpan[]>([]);
const query = ref("");
const selected = ref(0);
const failed = ref(false);

const needle = computed(() => query.value.trim().toLocaleLowerCase());
const filtered = computed(() =>
  needle.value
    ? headings.value.filter((heading) => heading.title.toLocaleLowerCase().includes(needle.value))
    : headings.value,
);
const showSearch = computed(() => headings.value.length >= 6);
const count = computed(() => filtered.value.length);

watch(query, () => {
  selected.value = 0;
  scrollSelected();
});
watch(
  () => filtered.value.length,
  (length) => {
    selected.value = Math.min(selected.value, Math.max(0, length - 1));
  },
);

function extract(): void {
  try {
    headings.value = headingsOf(props.typstState, props.fileId, props.text.value);
    failed.value = false;
  } catch (cause) {
    console.error("[toc] extraction failed:", cause);
    headings.value = [];
    failed.value = true;
  }
}

const scheduleExtract = useDebounceFn(extract, 200);

onMounted(() => {
  extract();
  void nextTick(() => {
    (searchInput.value ?? root.value)?.focus();
  });
});
watch(() => props.text.value, scheduleExtract);
watch([() => props.typstState, () => props.fileId], () => {
  failed.value = false;
  extract();
});

function titleParts(title: string): Array<{ text: string; match: boolean }> {
  if (!needle.value) return [{ text: title, match: false }];

  const index = title.toLocaleLowerCase().indexOf(needle.value);
  if (index < 0) return [{ text: title, match: false }];

  const end = index + needle.value.length;
  return [
    { text: title.slice(0, index), match: false },
    { text: title.slice(index, end), match: true },
    { text: title.slice(end), match: false },
  ].filter((part) => part.text.length > 0);
}

function scrollSelected(): void {
  void nextTick(() => {
    const row = root.value?.querySelectorAll<HTMLElement>(".toc__row")[selected.value];
    row?.scrollIntoView({ block: "nearest" });
  });
}

function moveSelection(delta: number): void {
  const total = filtered.value.length;
  if (!total) return;

  selected.value = (selected.value + delta + total) % total;
  scrollSelected();
}

function jumpSelected(): void {
  const heading = filtered.value[selected.value];
  if (heading) emit("jump", heading);
}

function onKeydown(event: KeyboardEvent): void {
  if (!filtered.value.length) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    moveSelection(1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    moveSelection(-1);
    return;
  }
  if (event.key === "Enter" && (event.target as HTMLElement | null)?.tagName !== "BUTTON") {
    event.preventDefault();
    jumpSelected();
  }
}
</script>

<template>
  <div ref="root" class="toc" tabindex="-1" @keydown="onKeydown">
    <header class="toc__header">
      <span class="toc__icon" aria-hidden="true">
        <MsIcon name="toc" :size="18" />
      </span>
      <div class="toc__heading">
        <span class="toc__title">{{ t("toc.title") }}</span>
        <span class="toc__count">{{ t("toc.count", { count }) }}</span>
      </div>
      <button
        type="button"
        class="toc__close"
        :aria-label="t('common.close')"
        @click="emit('close')"
      >
        <MsIcon name="close" :size="18" />
      </button>
    </header>

    <label v-if="showSearch && !failed && headings.length" class="toc__search">
      <MsIcon name="search" :size="18" aria-hidden="true" />
      <input
        ref="searchInput"
        v-model="query"
        type="text"
        inputmode="search"
        :placeholder="t('toc.search')"
        :aria-label="t('toc.search')"
        autocomplete="off"
        spellcheck="false"
      />
      <button
        v-if="query"
        type="button"
        class="toc__clear"
        :aria-label="t('toc.clearSearch')"
        @click="query = ''"
      >
        <MsIcon name="close" :size="16" />
      </button>
    </label>

    <div v-if="failed" class="toc__empty">
      <MsIcon name="warning" :size="24" aria-hidden="true" />
      <p>{{ t("toc.unavailable") }}</p>
    </div>
    <div v-else-if="headings.length === 0" class="toc__empty">
      <MsIcon name="segment" :size="24" aria-hidden="true" />
      <p>{{ t("toc.empty") }}</p>
    </div>
    <div v-else-if="filtered.length === 0" class="toc__empty">
      <MsIcon name="search_off" :size="24" aria-hidden="true" />
      <p>{{ t("toc.noMatches") }}</p>
    </div>

    <nav v-else class="toc__list" :aria-label="t('toc.title')">
      <button
        v-for="(heading, index) in filtered"
        :key="heading.from"
        type="button"
        class="toc__row"
        :class="[`toc__row--${heading.level}`, { 'toc__row--selected': index === selected }]"
        :style="{ '--toc-indent': `${heading.level - 1}` }"
        :title="heading.title"
        @click="emit('jump', heading)"
        @mouseenter="selected = index"
      >
        <span class="toc__row-title">
          <template v-for="(part, partIndex) in titleParts(heading.title)" :key="partIndex">
            <mark v-if="part.match" class="toc__match">{{ part.text }}</mark>
            <template v-else>{{ part.text }}</template>
          </template>
        </span>
        <MsIcon name="chevron_right" :size="16" class="toc__row-arrow" aria-hidden="true" />
      </button>
    </nav>
  </div>
</template>

<style>
.toc {
  display: flex;
  flex-direction: column;

  width: 100%;
  min-width: 0;
  max-height: min(65vh, 28rem);

  outline: none;
}

.toc__header {
  display: flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;

  padding: var(--space-2-5) var(--space-2) var(--space-2-5) var(--space-3);
  border-bottom: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.toc__icon {
  display: grid;
  flex: none;
  place-items: center;

  width: 2rem;
  height: 2rem;
  border-radius: var(--radius-md);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.toc__heading {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;

  min-width: 0;
}

.toc__title {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: var(--leading-tight);
  color: var(--color-text);
}

.toc__count {
  font-size: var(--text-xs);
  line-height: var(--leading-tight);
  color: var(--color-text-secondary);
}

.toc__close,
.toc__clear {
  cursor: pointer;

  display: grid;
  flex: none;
  place-items: center;

  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);

  color: var(--color-text-secondary);

  background: transparent;
}

.toc__close {
  width: var(--control-sm);
  height: var(--control-sm);
}

.toc__close:hover,
.toc__clear:hover {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.toc__close:focus-visible,
.toc__clear:focus-visible,
.toc__row:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.toc__search {
  display: flex;
  flex: none;
  gap: var(--space-1-5);
  align-items: center;

  height: var(--control-md);
  margin: var(--space-2) var(--space-2) 0;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: var(--color-surface);

  transition:
    border-color var(--motion-fast),
    box-shadow var(--motion-fast);
}

.toc__search:focus-within {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-accent-soft);
}

.toc__search input {
  flex: 1;

  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;

  font: inherit;
  color: var(--color-text);

  background: transparent;
  outline: none;
}

.toc__search input::placeholder {
  color: var(--color-text-secondary);
}

.toc__clear {
  width: 1.5rem;
  height: 1.5rem;
}

.toc__list {
  scrollbar-width: thin;

  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 1px;

  min-height: 0;
  padding: var(--space-1-5);
}

.toc__row {
  cursor: pointer;

  overflow: hidden;
  display: flex;
  flex: none;
  gap: var(--space-1-5);
  align-items: center;

  width: 100%;
  padding: var(--space-2) var(--space-2);
  padding-left: calc(var(--space-2) + var(--toc-indent) * var(--space-3));
  border: none;
  border-radius: var(--radius-md);

  font-family: inherit;
  font-size: var(--text-sm);
  line-height: var(--leading-tight);
  color: var(--color-text-secondary);
  text-align: left;

  background: transparent;

  transition:
    color var(--motion-fast),
    background var(--motion-fast);
}

.toc__row:hover,
.toc__row--selected {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.toc__row--selected {
  background: var(--color-accent-soft);
}

.toc__row--1 {
  font-weight: 600;
  color: var(--color-text);
}

.toc__row--2 {
  font-weight: 500;
}

.toc__row-title {
  overflow: hidden;
  flex: 1;

  min-width: 0;

  text-overflow: ellipsis;
  white-space: nowrap;
}

.toc__match {
  font-weight: 600;
  color: var(--color-accent);
  background: transparent;
}

.toc__row-arrow {
  flex: none;
  color: var(--color-text-secondary);
  opacity: 0;
  transition: opacity var(--motion-fast);
}

.toc__row:hover .toc__row-arrow,
.toc__row--selected .toc__row-arrow {
  opacity: 0.7;
}

.toc__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;

  min-height: 8rem;
  padding: var(--space-5) var(--space-4);

  color: var(--color-text-secondary);
  text-align: center;
}

.toc__empty p {
  max-width: 18rem;
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}
</style>
