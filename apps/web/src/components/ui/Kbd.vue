<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Text keycap. The default slot wins when provided. */
    keys?: string;
  }>(),
  { keys: undefined },
);
</script>

<template>
  <kbd class="ui-kbd">
    <slot>{{ keys }}</slot>
  </kbd>
</template>

<style>
.ui-kbd {
  display: inline flex;
  align-items: center;
  justify-content: center;

  min-inline-size: 1.35em;
  padding-block: 1px;
  padding-inline: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);

  font-family: var(--font-mono, monospace);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: var(--leading-snug);
  color: var(--color-text-secondary);
  white-space: nowrap;

  background: var(--color-surface-2);
  box-shadow: 0 1px 0 var(--color-border-strong);
}
</style>
