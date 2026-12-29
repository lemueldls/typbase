<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Allow closing the open item by clicking it again. */
    collapsible?: boolean;
    disabled?: boolean;
  }>(),
  { collapsible: true, disabled: false },
);

/** Value of the open item, or undefined when every item is closed. */
const open = defineModel<string>();
</script>

<template>
  <AccordionRoot
    v-model="open"
    type="single"
    :collapsible="collapsible"
    :disabled="disabled"
    class="ui-accordion"
  >
    <slot />
  </AccordionRoot>
</template>

<style>
.ui-accordion {
  display: block flex;
  flex-direction: column;
  min-inline-size: 0;
}

.ui-accordion__item {
  min-inline-size: 0;
}

.ui-accordion__header {
  display: block flex;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
  margin: 0;

  font: inherit;
}

.ui-accordion__trigger {
  cursor: pointer;

  display: block flex;
  flex: 1;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
  padding: 0;
  border: 0;

  font: inherit;
  color: inherit;
  text-align: start;

  background: transparent;
}

.ui-accordion__trigger:focus-visible {
  border-radius: var(--radius-xs);
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.ui-accordion__chevron {
  flex: none;
  color: var(--color-text-secondary);
  transition: transform var(--motion-fast) var(--ease-out);
}

.ui-accordion__trigger[data-state="open"] .ui-accordion__chevron {
  transform: rotate(90deg);
}

.ui-accordion__actions {
  display: block flex;
  flex: none;
  gap: var(--space-0-5);
}

.ui-accordion__content {
  overflow: hidden;
  min-inline-size: 0;
}
</style>
