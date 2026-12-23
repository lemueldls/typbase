<script setup lang="ts">
/**
 * Popover shell: trigger slot, portaled content. Attrs (including `class`)
 * land on the content, so callers style the surface. Menu-shaped popovers
 * use `class="menu"`, matching `UiMenu`.
 */
defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    align?: "start" | "center" | "end";
    side?: "top" | "right" | "bottom" | "left";
    sideOffset?: number;
    /** Trap focus and block outside pointer events until dismissed. */
    modal?: boolean;
  }>(),
  { align: "center", side: "bottom", sideOffset: 4, modal: false },
);

/** Optional so popovers that close themselves on select can be controlled too. */
const open = defineModel<boolean>("open", { default: false });

// Back closes the popover before it navigates.
useBackLayer(open);
</script>

<template>
  <PopoverRoot v-model:open="open" :modal="modal">
    <PopoverTrigger as-child>
      <slot name="trigger" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent v-bind="$attrs" :align="align" :side="side" :side-offset="sideOffset">
        <slot />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
