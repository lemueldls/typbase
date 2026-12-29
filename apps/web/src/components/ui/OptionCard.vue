<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

withDefaults(
  defineProps<{
    label: string;
    hint?: string;
    icon?: MaterialSymbol;
    selected?: boolean;
    disabled?: boolean;
  }>(),
  { hint: undefined, icon: undefined, selected: false, disabled: false },
);

const emit = defineEmits<{ (e: "select"): void }>();
</script>

<template>
  <button
    type="button"
    class="ui-option-card"
    :class="{ 'ui-option-card--selected': selected }"
    :aria-pressed="selected"
    :disabled="disabled"
    @click="emit('select')"
  >
    <span v-if="icon" class="ui-option-card__icon">
      <MsIcon :name="icon" :size="22" />
    </span>
    <span class="ui-option-card__copy">
      <span class="ui-option-card__label">{{ label }}</span>
      <span v-if="hint" class="ui-option-card__hint">{{ hint }}</span>
    </span>
    <MsIcon v-if="selected" class="ui-option-card__check" name="check" :size="20" :weight="600" />
  </button>
</template>

<style>
.ui-option-card {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2-5);
  align-items: flex-start;

  inline-size: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font: inherit;
  color: inherit;
  text-align: start;

  background: var(--color-surface);

  transition:
    border-color var(--motion-fast),
    background var(--motion-fast);
}

.ui-option-card:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}

.ui-option-card--selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 1px var(--color-accent);
}

.ui-option-card:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.ui-option-card:disabled {
  cursor: default;
  opacity: 0.55;
}

.ui-option-card__icon {
  display: block grid;
  flex: none;
  place-items: center;

  inline-size: var(--control-md);
  block-size: var(--control-md);
  border-radius: var(--radius-sm);

  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.ui-option-card--selected .ui-option-card__icon {
  color: var(--color-accent);
  background: var(--color-surface);
}

.ui-option-card__copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;

  min-inline-size: 0;
}

.ui-option-card__label {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.ui-option-card__hint {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.ui-option-card__check {
  flex: none;
  margin-block-start: 2px;
  color: var(--color-accent);
}
</style>
