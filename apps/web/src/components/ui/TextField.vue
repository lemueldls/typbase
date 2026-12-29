<script setup lang="ts">
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    /** Accessible name. Use a wrapping label when there is one. */
    label?: string;
    disabled?: boolean;
    size?: "small" | "default" | "large";
  }>(),
  { modelValue: undefined, label: undefined, disabled: false, size: "default" },
);

const emit = defineEmits<{ (e: "update:modelValue", value: string): void }>();

const attrs = useAttrs();
const input = useTemplateRef<HTMLInputElement>("input");

// class/style size the field (the root). Everything else is input semantics.
const inputAttrs = computed(() => {
  const { class: _class, style: _style, ...rest } = attrs;

  return rest;
});

/** Controlled with v-model, uncontrolled with `:value` + `@change`. */
const value = computed(() => props.modelValue ?? (attrs.value as string | undefined) ?? undefined);

/** The `label` prop or a passed-through `aria-label`. */
const ariaLabel = computed(() => props.label ?? (attrs["aria-label"] as string | undefined));

function onInput(event: Event) {
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}

function focusField(event: MouseEvent): void {
  const target = event.target as Element | null;
  if (target?.closest("input, button, a, select, textarea")) return;
  input.value?.focus();
}

defineExpose({ input, focus: () => input.value?.focus() });
</script>

<template>
  <span
    class="ui-text-field"
    :class="[`ui-text-field--${size}`, { 'ui-text-field--disabled': disabled }, attrs.class]"
    :style="attrs.style"
    @click="focusField"
  >
    <slot name="leading" />
    <input
      ref="input"
      v-bind="inputAttrs"
      :value="value"
      :disabled="disabled"
      class="ui-text-field__input"
      :aria-label="ariaLabel"
      @input="onInput"
    />
    <slot name="trailing" />
  </span>
</template>

<style>
.ui-text-field {
  --field-pad-x: var(--space-3);
  --field-pad-start: var(--field-pad-x);
  --field-icon-inset: var(--space-1-5);

  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  inline-size: 100%;
  min-inline-size: 0;
  block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--field-pad-start) var(--field-pad-x);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-md);
  color: var(--color-text);

  background: var(--color-surface);
}

.ui-text-field:has(> .ms-icon:first-child) {
  --field-pad-start: var(--field-icon-inset);
}

.ui-text-field:focus-within {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.ui-text-field--disabled {
  opacity: 0.55;
}

.ui-text-field--small {
  --field-pad-x: var(--space-2-5);
  --field-icon-inset: var(--space-2);

  gap: var(--space-1-5);
  block-size: var(--control-sm);
  font-size: var(--text-sm);
}

.ui-text-field--large {
  --field-pad-x: var(--space-4);
  --field-icon-inset: var(--space-2-5);

  gap: var(--space-2);
  block-size: var(--control-lg);
  border-radius: var(--radius-md);
  font-size: var(--text-lg);
}

.ui-text-field__input {
  flex: 1;

  min-inline-size: 0;
  padding: 0;
  border: none;

  font-family: inherit;
  color: inherit;

  background: transparent;
  outline: none;
}

.ui-text-field__input::placeholder {
  color: var(--color-text-secondary);
}
</style>
