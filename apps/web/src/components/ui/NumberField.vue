<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Accessible name for the input. The step buttons use reka's labels. */
    label: string;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    size?: "default" | "small" | "large";
  }>(),
  { min: undefined, max: undefined, step: 1, disabled: false, size: "default" },
);

const model = defineModel<number | null>({ required: true });
</script>

<template>
  <NumberFieldRoot
    v-model="model"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    class="ui-number"
    :class="{ 'ui-number--small': size === 'small', 'ui-number--large': size === 'large' }"
  >
    <NumberFieldInput class="ui-number__input" :aria-label="label" />
    <div class="ui-number__steps">
      <NumberFieldIncrement class="ui-number__step">
        <MsIcon name="add" :size="16" />
      </NumberFieldIncrement>
      <NumberFieldDecrement class="ui-number__step">
        <MsIcon name="remove" :size="16" />
      </NumberFieldDecrement>
    </div>
  </NumberFieldRoot>
</template>

<style>
.ui-number {
  display: block grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: stretch;

  min-inline-size: 0;
  block-size: var(--control-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.ui-number:focus-within {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.ui-number__input {
  min-inline-size: 0;
  padding-block: 0;
  padding-inline: var(--space-3);
  border: none;

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);

  background: transparent;
  outline: none;
}

.ui-number--small {
  block-size: var(--control-sm);
}

.ui-number--small .ui-number__input {
  padding-block: 0;
  padding-inline: var(--space-2-5);
  font-size: var(--text-sm);
}

.ui-number--large {
  block-size: var(--control-lg);
  border-radius: var(--radius-md);
}

.ui-number--large .ui-number__step:first-child {
  border-start-end-radius: calc(var(--radius-md) - 1px);
}

.ui-number--large .ui-number__step:last-child {
  border-end-end-radius: calc(var(--radius-md) - 1px);
}

.ui-number--large .ui-number__input {
  padding-block: 0;
  padding-inline: var(--space-4);
  font-size: var(--text-lg);
}

.ui-number__steps {
  display: block flex;
  flex-direction: column;
  border-inline-start: 1px solid var(--color-border);
}

.ui-number__step {
  cursor: pointer;

  display: inline flex;
  flex: 1;
  align-items: center;
  justify-content: center;

  inline-size: 1.6rem;
  padding: 0;
  border: none;

  color: var(--color-text-secondary);

  background: transparent;
}

.ui-number__step:first-child {
  border-start-end-radius: calc(var(--radius-sm) - 1px);
}

.ui-number__step:last-child {
  border-end-end-radius: calc(var(--radius-sm) - 1px);
}

.ui-number__step:hover:not(:disabled) {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.ui-number__step:disabled {
  cursor: default;
  opacity: 0.55;
}
</style>
