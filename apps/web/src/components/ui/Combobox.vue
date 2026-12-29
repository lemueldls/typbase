<script lang="ts">
/** One row of a combobox list. */
export interface ComboboxOption {
  value: string;
  label: string;
  /** Optional second line under the label, for provenance or a path. */
  description?: string;
}
</script>

<script setup lang="ts">
defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    options: ComboboxOption[];
    placeholder?: string;
    /** Shown when `options` is empty. */
    empty?: string;
    /** Tooltip text for the trigger. An empty string disables it. */
    label?: string;
    disabled?: boolean;
    align?: "start" | "center" | "end";
    side?: "top" | "right" | "bottom" | "left";
    sideOffset?: number;
  }>(),
  {
    placeholder: "",
    empty: "",
    label: "",
    disabled: false,
    align: "start",
    side: "bottom",
    sideOffset: 4,
  },
);

const open = defineModel<boolean>("open", { default: false });
/** The input text. Bind it to filter `options` in the caller. */
const query = defineModel<string>({ default: "" });

// Back closes the combobox before it navigates.
useBackLayer(open);

const emit = defineEmits<{ (e: "select", value: string): void }>();
</script>

<template>
  <ComboboxRoot
    v-model:open="open"
    :disabled="disabled"
    ignore-filter
    reset-search-term-on-blur
    reset-search-term-on-select
  >
    <ComboboxAnchor as-child>
      <span class="combobox__anchor">
        <UiTooltip :text="label" :disabled="!label">
          <ComboboxTrigger as-child>
            <slot name="trigger" />
          </ComboboxTrigger>
        </UiTooltip>
      </span>
    </ComboboxAnchor>

    <ComboboxPortal>
      <ComboboxContent
        v-bind="$attrs"
        class="combobox"
        position="popper"
        :align="align"
        :side="side"
        :side-offset="sideOffset"
        :body-lock="false"
      >
        <ComboboxInput v-model="query" class="combobox__input" :placeholder="placeholder" />
        <ComboboxViewport class="combobox__viewport">
          <ComboboxItem
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            :text-value="option.label"
            class="combobox__item"
            @select.prevent="emit('select', option.value)"
          >
            <slot name="option" :option="option">
              <span class="combobox__item-label">{{ option.label }}</span>
              <span v-if="option.description" class="combobox__item-description">
                {{ option.description }}
              </span>
            </slot>
          </ComboboxItem>
        </ComboboxViewport>
        <ComboboxEmpty class="combobox__empty">{{ empty }}</ComboboxEmpty>
        <slot name="footer" />
      </ComboboxContent>
    </ComboboxPortal>
  </ComboboxRoot>
</template>

<style>
.combobox__anchor {
  display: inline flex;
}

.combobox {
  z-index: var(--z-menu);

  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: var(--reka-combobox-trigger-width);
  max-inline-size: min(24rem, calc(100vi - var(--space-8)));
  max-block-size: calc(50dvb - var(--space-8));
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);

  animation: ui-overlay-fade-in var(--motion-fast);
}

.combobox[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}

.combobox__input {
  inline-size: 100%;
  block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);

  background: var(--color-surface);
}

.combobox__input:focus {
  outline: 2px solid var(--color-accent);
  outline-offset: -1px;
}

.combobox__viewport {
  overflow-block: auto;
  max-block-size: 260px;
}

.combobox__item {
  cursor: pointer;
  user-select: none;

  display: block flex;
  flex-direction: column;
  gap: 1px;

  padding: var(--space-2);
  border-radius: max(0px, calc(var(--radius-md) - var(--space-1)));

  font-size: var(--text-md);
  color: var(--color-text);
}

.combobox__item-label,
.combobox__item-description {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combobox__item-description {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.combobox__item[data-highlighted] {
  background: var(--color-surface-2);
}

.combobox__empty {
  padding: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
</style>
