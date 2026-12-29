<script setup lang="ts">
/**
 * Floating plugin windows. The host manages the frame, geometry, stacking, and
 * close button, so plugin authors never position fixed elements. Geometry
 * lives in device-local state (pluginWindows), not the synced plugin doc.
 */
import type { MaterialSymbol } from "material-symbols";

const plugins = usePlugins();

const openWindows = computed(() =>
  plugins.instancesWithSurface("window").filter((instance) => plugins.windowOf(instance.id).open),
);

// Back closes the top floating window before it navigates. One entry covers
// the group: closing the last window consumes it, and closing one of several
// re-arms it for the next back.
const windowsOpen = computed(() => openWindows.value.length > 0);

function closeTopWindow(): void {
  const list = openWindows.value;
  if (!list.length) return;

  const top = list.reduce((candidate, instance) =>
    plugins.windowOf(instance.id).z >= plugins.windowOf(candidate.id).z ? instance : candidate,
  );
  plugins.closeWindow(top.id);

  if (openWindows.value.length > 0) windowsLayer.push();
}

const windowsLayer = useBackLayer(windowsOpen, closeTopWindow);

function titleOf(instanceId: string): string {
  const instance = plugins.instanceById(instanceId);
  return instance ? (plugins.manifestOf(instance.pluginId)?.name ?? instance.title) : "";
}

function iconOf(instanceId: string): MaterialSymbol {
  const instance = plugins.instanceById(instanceId);
  const icon = instance?.icon || plugins.manifestOf(instance?.pluginId ?? "")?.icon;
  return (icon as MaterialSymbol | undefined) ?? "extension";
}

interface DragState {
  id: string;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  originWidth: number;
  originHeight: number;
}

const drag = ref<DragState | null>(null);

function startMove(event: PointerEvent, instanceId: string): void {
  if (event.button !== 0) return;
  const placement = plugins.windowOf(instanceId);
  drag.value = {
    id: instanceId,
    mode: "move",
    startX: event.clientX,
    startY: event.clientY,
    originX: placement.x,
    originY: placement.y,
    originWidth: placement.width,
    originHeight: placement.height,
  };
  plugins.focusWindow(instanceId);
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  event.preventDefault();
}

function startResize(event: PointerEvent, instanceId: string): void {
  if (event.button !== 0) return;
  const placement = plugins.windowOf(instanceId);
  drag.value = {
    id: instanceId,
    mode: "resize",
    startX: event.clientX,
    startY: event.clientY,
    originX: placement.x,
    originY: placement.y,
    originWidth: placement.width,
    originHeight: placement.height,
  };
  plugins.focusWindow(instanceId);
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  event.preventDefault();
  event.stopPropagation();
}

function onPointerMove(event: PointerEvent): void {
  const active = drag.value;
  if (!active) return;

  const dx = event.clientX - active.startX;
  const dy = event.clientY - active.startY;
  if (active.mode === "move")
    plugins.moveWindow(active.id, active.originX + dx, active.originY + dy);
  else plugins.resizeWindow(active.id, active.originWidth + dx, active.originHeight + dy);
}

function endDrag(): void {
  drag.value = null;
}
</script>

<template>
  <div
    v-if="openWindows.length"
    class="plugin-windows"
    @pointermove="onPointerMove"
    @pointerup="endDrag"
    @pointercancel="endDrag"
  >
    <div
      v-for="instance in openWindows"
      :key="instance.id"
      class="plugin-window"
      :class="{ 'plugin-window--active': drag?.id === instance.id }"
      :style="{
        left: `${plugins.windowOf(instance.id).x}px`,
        top: `${plugins.windowOf(instance.id).y}px`,
        width: `${plugins.windowOf(instance.id).width}px`,
        height: `${plugins.windowOf(instance.id).height}px`,
        zIndex: 45 + plugins.windowOf(instance.id).z,
      }"
      @pointerdown="plugins.focusWindow(instance.id)"
    >
      <header class="plugin-window__header" @pointerdown="startMove($event, instance.id)">
        <MsIcon :name="iconOf(instance.id)" :size="20" />
        <UiTruncatedText class="plugin-window__title" :text="titleOf(instance.id)" />
        <UiIconButton
          icon="close"
          :label="$t('plugins.close')"
          @pointerdown.stop
          @click="plugins.closeWindow(instance.id)"
        />
      </header>

      <div class="plugin-window__body">
        <PluginSurface :instance-id="instance.id" surface="window" :title="titleOf(instance.id)" />
      </div>

      <div
        class="plugin-window__resize"
        :aria-label="$t('plugins.resize')"
        @pointerdown="startResize($event, instance.id)"
      />
    </div>
  </div>
</template>

<style>
.plugin-windows {
  pointer-events: none;
  position: fixed;
  z-index: var(--z-floating);
  inset: 0;
}

.plugin-window {
  pointer-events: auto;

  position: fixed;

  overflow: hidden;
  display: block flex;
  flex-direction: column;

  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-3);
}

.plugin-window__header {
  touch-action: none;
  cursor: grab;
  user-select: none;

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding-block: 0;
  padding-inline: var(--space-3) var(--space-2);

  background: var(--color-surface-2);
}

.plugin-window--active .plugin-window__header {
  cursor: grabbing;
}

.plugin-window__title {
  flex: 1;
  min-inline-size: 0;
  font-size: var(--text-md);
  font-weight: 600;
}

.plugin-window__body {
  flex: 1;
  min-block-size: 0;
  padding: var(--space-1-5);
}

.plugin-window__resize {
  touch-action: none;
  cursor: nwse-resize;

  position: absolute;
  inset-block-end: 0;
  inset-inline-end: 0;

  inline-size: var(--space-4);
  block-size: var(--space-4);
}
</style>
