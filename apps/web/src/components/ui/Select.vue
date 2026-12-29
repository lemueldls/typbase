<script lang="ts">
/** One choice in a `UiSelect`. The value type is inferred from the options. */
export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}
</script>

<script setup lang="ts" generic="T extends string">
defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    options: SelectOption<T>[];
    /** Accessible name, since the trigger has no visible label. */
    label: string;
    /** Shown when no value is selected. */
    placeholder?: string;
    disabled?: boolean;
    size?: "default" | "small" | "large";
  }>(),
  { placeholder: undefined, disabled: false, size: "default" },
);

const model = defineModel<T>({ required: true });
const open = ref(false);

// Back closes the list before it navigates.
useBackLayer(open);
</script>

<template>
  <SelectRoot v-model="model" v-model:open="open" :disabled="disabled">
    <SelectTrigger
      v-bind="$attrs"
      class="ui-select__trigger"
      :class="{
        'ui-select__trigger--small': size === 'small',
        'ui-select__trigger--large': size === 'large',
      }"
      :aria-label="label"
    >
      <SelectValue class="ui-select__value" :placeholder="placeholder" />
      <SelectIcon class="ui-select__icon">
        <MsIcon name="keyboard_arrow_down" :size="20" />
      </SelectIcon>
    </SelectTrigger>

    <SelectPortal>
      <SelectContent class="ui-select__content" position="popper">
        <SelectViewport class="ui-select__viewport">
          <SelectItem
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            :disabled="option.disabled"
            class="ui-select__item"
          >
            <SelectItemText>{{ option.label }}</SelectItemText>
            <SelectItemIndicator class="ui-select__indicator">
              <MsIcon name="check" :size="20" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>

<style>
.ui-select__content {
  z-index: var(--z-menu);

  min-inline-size: var(--reka-select-trigger-width);
  max-block-size: calc(50dvb - var(--space-8));
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

.ui-select__content {
  animation: ui-overlay-fade-in var(--motion-fast);
}

.ui-select__content[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}

.ui-select__viewport {
  display: block flex;
  flex-direction: column;
  gap: var(--space-0-5);
}

.ui-select__item {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border-radius: max(0px, calc(var(--radius-md) - var(--space-1)));

  font-size: var(--text-md);

  outline: none;
}

.ui-select__item[data-highlighted] {
  background: var(--color-accent-soft);
}

.ui-select__item[data-disabled] {
  cursor: default;
  opacity: 0.5;
}

.ui-select__indicator {
  display: inline flex;
  color: var(--color-accent);
}

.ui-select__trigger {
  cursor: pointer;

  display: inline flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  min-inline-size: 0;
  block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-3) var(--space-1-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);

  background: var(--color-surface);
}

.ui-select__trigger:hover {
  background: var(--color-surface-2);
}

.ui-select__trigger:disabled {
  cursor: default;
  opacity: 0.55;
}

.ui-select__trigger--small {
  gap: var(--space-1-5);

  block-size: var(--control-sm);
  padding-block: 0;
  padding-inline: var(--space-2-5);

  font-size: var(--text-sm);
}

.ui-select__trigger--large {
  gap: var(--space-2);

  block-size: var(--control-lg);
  padding-block: 0;
  padding-inline: var(--space-4);
  border-radius: var(--radius-md);

  font-size: var(--text-lg);
}

.ui-select__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-select__icon {
  display: inline flex;
  color: var(--color-text-secondary);
}
</style>
