<script lang="ts">
/** One choice in a `UiTabs` segmented selector. */
export interface TabOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}
</script>

<script setup lang="ts" generic="T extends string">
import { useId } from "vue";

withDefaults(
  defineProps<{
    options: TabOption<T>[];
    /** Accessible name for the radio group. */
    label: string;
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const model = defineModel<T>({ required: true });
const groupName = useId();
</script>

<template>
  <div class="ui-tabs" role="radiogroup" :aria-label="label">
    <label
      v-for="option in options"
      :key="option.value"
      class="ui-tabs__tab"
      :class="{
        'ui-tabs__tab--active': model === option.value,
        'ui-tabs__tab--disabled': disabled || option.disabled,
      }"
    >
      <input
        v-model="model"
        class="ui-tabs__input"
        type="radio"
        :name="groupName"
        :value="option.value"
        :disabled="disabled || option.disabled"
      />
      <span>{{ option.label }}</span>
    </label>
  </div>
</template>

<style>
.ui-tabs {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);

  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.ui-tabs__tab {
  cursor: pointer;

  position: relative;

  display: block flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;

  min-inline-size: 5.5rem;
  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius-xs);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast),
    color var(--motion-fast);
}

.ui-tabs__tab:hover {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.ui-tabs__tab--active {
  border-color: var(--color-accent);
  color: var(--color-text);
  background: var(--color-surface-2);
  box-shadow: var(--shadow-1);
}

.ui-tabs__tab:focus-within {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.ui-tabs__tab--disabled {
  cursor: default;
  opacity: 0.55;
}

.ui-tabs__input {
  pointer-events: none;

  position: absolute;

  inline-size: 1px;
  block-size: 1px;

  opacity: 0;
}
</style>
