<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

defineProps<{
  store: WorkspaceStore;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "open", payload: { pageId: string; from?: number; to?: number }): void;
}>();

/** Touch devices get a drawer they can swipe or tap away. Desktop gets the box. */
const isTouch = useCoarsePointer();

/** The drawer is always mounted open, so any close reason surfaces as one event. */
function onDrawerOpen(open: boolean) {
  if (!open) emit("close");
}
</script>

<template>
  <DrawerRoot v-if="isTouch" :open="true" @update:open="onDrawerOpen">
    <DrawerPortal>
      <DrawerOverlay class="search-palette__backdrop" />
      <DrawerContent class="search-palette__sheet">
        <VisuallyHidden as-child>
          <DrawerTitle>{{ $t("palette.label") }}</DrawerTitle>
        </VisuallyHidden>
        <VisuallyHidden as-child>
          <DrawerDescription>{{ $t("palette.prompt") }}</DrawerDescription>
        </VisuallyHidden>
        <DrawerHandle class="search-palette__handle" />
        <SearchPalettePanel :store="store" @close="emit('close')" @open="emit('open', $event)" />
      </DrawerContent>
    </DrawerPortal>
  </DrawerRoot>

  <div v-else class="search-palette" @click.self="emit('close')">
    <div class="search-palette__box">
      <SearchPalettePanel :store="store" @close="emit('close')" @open="emit('open', $event)" />
    </div>
  </div>
</template>

<style>
.search-palette {
  position: fixed;
  z-index: var(--z-menu);
  inset: 0;

  display: block flex;
  align-items: flex-start;
  justify-content: center;

  padding-block-start: 10dvb;

  background: var(--color-overlay);

  animation: search-palette-fade var(--motion-fast);
}

.search-palette__box {
  /* The input and footer stay put. Only the results scroll. */
  overflow: hidden;
  display: block flex;
  flex-direction: column;

  inline-size: min(560px, calc(100vi - var(--space-8)));

  /* One height, so results do not resize the box under the pointer. */
  block-size: min(62dvb, 520px);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);

  background: var(--color-surface);
  box-shadow: var(--shadow-3);

  animation: search-palette-rise var(--motion-fast);
}

@keyframes search-palette-fade {
  from {
    opacity: 0;
  }
}

@keyframes search-palette-rise {
  from {
    transform: translateY(8px);
    opacity: 0;
  }
}

.search-palette__backdrop {
  position: fixed;
  z-index: var(--z-overlay);
  inset: 0;

  background: var(--color-overlay);

  animation: search-palette-fade var(--motion-fast);
}

.search-palette__sheet {
  /* Extra room past the bottom edge so an upward drag shows the sheet, not the
     page. The negative margin parks it below the viewport. */
  --bleed: 40px;

  position: fixed;
  z-index: var(--z-dialog);
  inset-block-end: 0;
  inset-inline: 0;
  transform: translateY(var(--drawer-swipe-movement-y, 0));

  overflow: hidden;
  display: block flex;
  flex-direction: column;

  /* Same reasoning as the desktop box: a stable height beats resizing under
     the thumb as results stream in. */
  block-size: 88dvb;
  margin-block-end: calc(-1 * var(--bleed));
  padding-block: var(--space-1) calc(var(--safe-bottom) + var(--space-2) + var(--bleed));
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-block-end: 0;
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;

  background: var(--color-surface);
  box-shadow: var(--shadow-3);

  transition: transform var(--motion-slow);
  animation: search-palette-sheet-in var(--motion-slow) both;
}

.search-palette__sheet[data-swiping] {
  transition-duration: 0ms;
}

@keyframes search-palette-sheet-in {
  from {
    translate: 0 100%;
  }
}

.search-palette__handle {
  flex: none;

  inline-size: 40px;
  block-size: 4px;
  margin-block: 0 var(--space-1-5);
  margin-inline: auto;
  border-radius: 2px;

  background: var(--color-border-strong);
}
</style>
