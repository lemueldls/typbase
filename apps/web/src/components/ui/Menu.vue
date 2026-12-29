<script setup lang="ts">
/**
 * Dropdown menu shell: trigger slot, portaled content styled as a menu.
 * Put `UiMenuItem`s (and `UiMenuSeparator`s) in the default slot.
 */
withDefaults(
  defineProps<{
    align?: "start" | "center" | "end";
    side?: "top" | "right" | "bottom" | "left";
    sideOffset?: number;
  }>(),
  { align: "end", side: "bottom", sideOffset: 4 },
);

/** Optional so menus that close themselves on select can be controlled too. */
const open = defineModel<boolean>("open", { default: false });

useBackLayer(open);
</script>

<template>
  <DropdownMenuRoot v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot name="trigger" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="menu" :align="align" :side="side" :side-offset="sideOffset">
        <slot />
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style>
.menu {
  z-index: var(--z-menu);

  overflow-block: auto;
  display: block flex;
  flex-direction: column;

  min-inline-size: 10rem;
  max-block-size: calc(100dvb - var(--space-8));
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

.menu {
  gap: var(--space-0-5);
}

.menu {
  animation: ui-overlay-fade-in var(--motion-fast);
}

.menu[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}

.menu [data-reka-collection-item],
.menu [data-placeholder] {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border-radius: max(0px, calc(var(--radius-md) - var(--space-1)));

  font-size: var(--text-md);

  outline: none;
}

.menu [data-reka-collection-item][data-highlighted] {
  background: var(--color-accent-soft);
}

.menu .menu__item:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.menu .menu__item {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding: var(--space-2);
  border: none;
  border-radius: max(0px, calc(var(--radius-md) - var(--space-1)));

  font-family: inherit;
  font-size: var(--text-md);
  text-align: start;

  background: transparent;
}

.menu .menu__item:hover {
  background: var(--color-accent-soft);
}

.menu [data-reka-collection-item][data-disabled],
.menu .menu__item:disabled {
  cursor: default;
  opacity: 0.5;
}

.menu [data-reka-collection-item][data-disabled]:hover,
.menu .menu__item:disabled:hover {
  background: transparent;
}

.menu__danger {
  color: var(--color-danger);
}

.menu .menu__danger:hover {
  background: var(--color-danger-soft);
}

.menu__separator {
  flex: none;

  block-size: 1px;
  margin-block: var(--space-0-5);
  margin-inline: 0;

  background: var(--color-border);
}

.menu > .menu__separator:first-child,
.menu > .menu__separator:last-child,
.menu > .menu__separator + .menu__separator {
  display: none;
}
</style>
