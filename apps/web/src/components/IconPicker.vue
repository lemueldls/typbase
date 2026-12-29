<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

import { searchSymbols, type SymbolEntry } from "~/lib/symbols";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** How many results render before "refine your search" is shown. */
    limit?: number;
    /** Compact uses a shorter grid for inline use in another form. */
    size?: "default" | "compact";
  }>(),
  { limit: 350, size: "default" },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: MaterialSymbol): void;
}>();

const query = ref("");
const gridRef = useTemplateRef<HTMLElement>("grid");

const result = computed(() => searchSymbols(query.value, props.limit));

watch(query, () => {
  gridRef.value?.scrollTo({ top: 0 });
});

function pick(entry: SymbolEntry) {
  emit("update:modelValue", entry.id);
}

const selected = computed(() => props.modelValue as MaterialSymbol);
</script>

<template>
  <div class="icon-picker" :class="{ 'icon-picker--compact': size === 'compact' }">
    <UiTextField
      v-model="query"
      type="search"
      :placeholder="$t('switcher.iconSearch')"
      :aria-label="$t('switcher.iconSearch')"
      @keydown.enter.prevent
    >
      <template #leading>
        <MsIcon name="search" :size="20" class="icon-picker__search-icon" />
      </template>
    </UiTextField>

    <div v-if="result.entries.length" ref="grid" class="icon-picker__grid">
      <UiTooltip v-for="entry in result.entries" :key="entry.id" :text="entry.title">
        <button
          type="button"
          class="icon-picker__cell"
          :class="{ 'icon-picker__cell--selected': entry.id === selected }"
          :aria-pressed="entry.id === selected"
          :aria-label="entry.title"
          @click="pick(entry)"
        >
          <MsIcon :name="entry.id" :size="22" />
        </button>
      </UiTooltip>
    </div>

    <div v-else class="icon-picker__empty" role="status">
      <MsIcon name="search_off" :size="22" />
      <span>
        {{
          query.trim()
            ? $t("switcher.iconEmpty", { query: query.trim() })
            : $t("switcher.iconEmptyAll")
        }}
      </span>
    </div>

    <!-- <p v-if="result.total > result.entries.length" class="icon-picker__hint">
      {{ $t("switcher.iconMore", { shown: result.entries.length, total: result.total }) }}
    </p> -->
  </div>
</template>

<style>
.icon-picker {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  min-inline-size: 0;
}

.icon-picker__search-icon {
  color: var(--color-text-secondary);
}

.icon-picker__grid {
  overflow-block: auto;
  display: block grid;
  grid-template-columns: repeat(auto-fill, minmax(2.4rem, 1fr));
  gap: var(--space-1);
  align-content: start;
  align-items: start;

  block-size: 14rem;
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.icon-picker--compact .icon-picker__grid,
.icon-picker--compact .icon-picker__empty {
  block-size: 8rem;
}

.icon-picker__cell {
  cursor: pointer;

  display: block grid;
  place-content: center;

  aspect-ratio: 1;
  padding: var(--space-1);
  border: 1px solid transparent;
  border-radius: var(--radius-xs);

  color: var(--color-text);

  background: transparent;
}

.icon-picker__cell:hover {
  background: var(--color-surface-3);
}

.icon-picker__cell--selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.icon-picker__hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

/* Search came back empty: same box as the grid so the dialog does not resize. */
.icon-picker__empty {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;

  block-size: 14rem;
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}
</style>
