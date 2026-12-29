<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

const model = defineModel<boolean>({ default: false });

withDefaults(
  defineProps<{
    label?: string;
    hint?: string;
    icon?: MaterialSymbol;
    disabled?: boolean;
  }>(),
  { label: undefined, hint: undefined, icon: undefined, disabled: false },
);
</script>

<template>
  <article
    class="ui-checkbox-card"
    :class="{
      'ui-checkbox-card--active': model,
      'ui-checkbox-card--disabled': disabled,
    }"
  >
    <UiCheckbox v-model="model" class="ui-checkbox-card__check" :disabled="disabled">
      <span class="ui-checkbox-card__content">
        <!-- <span v-if="icon || $slots.icon" class="ui-checkbox-card__icon">
          <slot name="icon"><MsIcon v-if="icon" :name="icon" :size="20" /></slot>
        </span> -->
        <span class="ui-checkbox-card__copy">
          <span class="ui-checkbox-card__title"><slot name="label">{{ label }}</slot></span>
          <span v-if="hint || $slots.hint" class="ui-checkbox-card__hint">
            <slot name="hint">{{ hint }}</slot>
          </span>
        </span>
      </span>
    </UiCheckbox>

    <div v-if="model && $slots.default" class="ui-checkbox-card__body">
      <slot />
    </div>
  </article>
</template>

<style>
.ui-checkbox-card {
  overflow: hidden;

  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);

  transition:
    border-color var(--motion-fast),
    background var(--motion-fast);
}

.ui-checkbox-card--active {
  border-color: var(--color-accent);
  background: var(--color-surface-2);
}

.ui-checkbox-card--disabled {
  opacity: 0.55;
}

.ui-checkbox-card__check {
  align-items: flex-start;
  inline-size: 100%;
  padding: var(--space-3);
}

.ui-checkbox-card__check .ui-checkbox__label {
  flex: 1;
  min-inline-size: 0;
}

.ui-checkbox-card__content {
  display: block flex;
  gap: var(--space-2-5);
  align-items: flex-start;

  inline-size: 100%;
  min-inline-size: 0;
}

.ui-checkbox-card__icon {
  display: inline flex;
  flex: none;
  color: var(--color-text-secondary);
}

.ui-checkbox-card--active .ui-checkbox-card__icon {
  color: var(--color-accent);
}

.ui-checkbox-card__copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 0.15rem;

  min-inline-size: 0;
}

.ui-checkbox-card__title {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.ui-checkbox-card__hint {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.ui-checkbox-card__body {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2-5) var(--space-4);
  align-items: center;

  padding: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}
</style>
