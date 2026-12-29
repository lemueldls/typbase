<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

withDefaults(
  defineProps<{
    name: MaterialSymbol;
    /** Icon size in px at the default interface size. The chrome scale multiplies it. */
    size?: number;
    /** Solid fill instead of the outlined style. */
    fill?: boolean;
    /** Variable-font weight, 100-700. */
    weight?: number;
  }>(),
  {
    size: 16,
    fill: false,
    weight: 400,
  },
);
</script>

<template>
  <span
    class="ms-icon material-symbols-rounded"
    :style="{
      'font-size': `calc(${size}px * var(--ui-size, 1))`,
      'font-variation-settings': `'FILL' ${fill ? 1 : 0}, 'wght' ${weight}`,
    }"
    aria-hidden="true"
  >
    {{ name.replaceAll("-", "_") }}
  </span>
</template>

<style>
.ms-icon {
  user-select: none;
  inline-size: 1em;
  block-size: 1em;
  vertical-align: -0.125em;
}
</style>
