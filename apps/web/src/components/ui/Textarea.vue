<script setup lang="ts">
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    /** Accessible name. Use a wrapping label when there is one. */
    label?: string;
    rows?: number;
    disabled?: boolean;
    resize?: boolean;
  }>(),
  { modelValue: undefined, label: undefined, rows: 3, disabled: false, resize: true },
);

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const attrs = useAttrs();

const textareaAttrs = computed(() => {
  const { class: _class, style: _style, ...rest } = attrs;

  return rest;
});

/** Controlled with v-model, uncontrolled with `:value` + `@input`. */
const value = computed(() => props.modelValue ?? (attrs.value as string | undefined) ?? "");

const ariaLabel = computed(() => props.label ?? (attrs["aria-label"] as string | undefined));

function onInput(event: Event): void {
  emit("update:modelValue", (event.target as HTMLTextAreaElement).value);
}
</script>

<template>
  <textarea
    v-bind="textareaAttrs"
    class="ui-textarea"
    :class="[attrs.class, { 'ui-textarea--fixed': !resize }]"
    :style="attrs.style"
    :value="value"
    :rows="rows"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @input="onInput"
  />
</template>

<style>
.ui-textarea {
  resize: block;

  display: block flow;

  inline-size: 100%;
  min-block-size: 4.5rem;
  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font: inherit;
  font-size: var(--text-md);
  line-height: var(--leading-normal);
  color: var(--color-text);

  background: var(--color-surface);
}

.ui-textarea::placeholder {
  color: var(--color-text-secondary);
}

.ui-textarea:focus {
  border-color: var(--color-accent);
  outline: none;
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.ui-textarea:disabled {
  cursor: default;
  opacity: 0.55;
}

.ui-textarea--fixed {
  resize: none;
}
</style>
