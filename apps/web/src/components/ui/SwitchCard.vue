<script setup lang="ts">
const model = defineModel<boolean>({ default: false });

withDefaults(
  defineProps<{
    label?: string;
    hint?: string;
    disabled?: boolean;
  }>(),
  { label: undefined, hint: undefined, disabled: false },
);
</script>

<template>
  <UiSwitch v-model="model" class="ui-switch-card" :disabled="disabled">
    <span class="ui-switch-card__copy">
      <span class="ui-switch-card__label"><slot name="label">{{ label }}</slot></span>
      <span v-if="hint || $slots.hint" class="ui-switch-card__hint">
        <slot name="hint">{{ hint }}</slot>
      </span>
    </span>
  </UiSwitch>
</template>

<style>
.ui-switch.ui-switch-card {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  align-items: flex-start;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  text-align: left;
}

.ui-switch-card .ui-switch__label {
  flex: 1;
  min-width: 0;
}

.ui-switch-card__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ui-switch-card__label {
  font-size: var(--text-sm);
  font-weight: 550;
  color: var(--color-text);
}

.ui-switch-card__hint {
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}

.ui-switch-card .ui-switch__track {
  flex: none;
  margin-top: 1px;
}
</style>
