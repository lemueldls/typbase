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
  display: flex;
  align-items: flex-start;
  gap: var(--space-2-5);
  width: 100%;
  padding: var(--space-3);
  font: inherit;
  text-align: left;
  color: inherit;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition:
    border-color var(--motion-fast),
    background var(--motion-fast);
}

.ui-option-card:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}

.ui-option-card--selected {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  box-shadow: inset 0 0 0 1px var(--color-accent);
}

.ui-option-card:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.ui-option-card:disabled {
  opacity: 0.55;
  cursor: default;
}

.ui-option-card__icon {
  display: grid;
  place-items: center;
  width: var(--control-md);
  height: var(--control-md);
  flex: none;
  color: var(--color-text-secondary);
  background: var(--color-surface-2);
  border-radius: var(--radius-sm);
}

.ui-option-card--selected .ui-option-card__icon {
  color: var(--color-accent);
  background: var(--color-surface);
}

.ui-option-card__copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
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
  margin-top: 2px;
  color: var(--color-accent);
}
</style>
