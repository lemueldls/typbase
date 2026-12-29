<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

export type AuxiliaryPanel = "chat" | "links";

const props = withDefaults(
  defineProps<{
    side: "left" | "right";
    panels: AuxiliaryPanel[];
    active: AuxiliaryPanel;
    chatId: string | null;
    pageId: string | null;
    store: WorkspaceStore;
    /** Render as an overlay drawer instead of an inline splitter panel. */
    floating?: boolean;
    /** Sit on the workspace plane instead of reading as a card. */
    flat?: boolean;
    /** Floating rails slide between the closed and open transforms. */
    open?: boolean;
  }>(),
  { floating: false, flat: false, open: true },
);

const emit = defineEmits<{
  (e: "closePanel", panel: AuxiliaryPanel): void;
  (e: "expandChat"): void;
  (e: "openThread", id: string): void;
  (e: "openPage", id: string): void;
  (e: "openGraph"): void;
  (e: "move", side: "left" | "right"): void;
  (e: "update:active", panel: AuxiliaryPanel): void;
  (e: "close"): void;
  (e: "afterClose"): void;
}>();

const { t } = useI18n();

const rail = ref<HTMLElement | null>(null);
const backdrop = ref<HTMLElement | null>(null);
useSwipeDrawer({
  side: computed(() => props.side),
  open: computed(() => props.open),
  drawer: rail,
  backdrop,
  enabled: computed(() => props.floating),
  onChange: (open) => {
    if (!open) emit("close");
  },
});

const showTabs = computed(() => props.panels.length > 1);

const moveLabel = computed(() => (props.side === "left" ? t("aux.moveRight") : t("aux.moveLeft")));

function labelFor(panel: AuxiliaryPanel): string {
  return panel === "chat" ? t("aux.chat") : t("aux.links");
}

function iconFor(panel: AuxiliaryPanel): "forum" | "link" {
  return panel === "chat" ? "forum" : "link";
}

function onMove(): void {
  emit("move", props.side === "left" ? "right" : "left");
}

/** A floating links rail is a page-context overlay. Following a link leaves it. */
function openLinkPage(id: string): void {
  if (props.floating) emit("closePanel", "links");
  emit("openPage", id);
}

/** The shell clears the last panel after the floating rail has slid out. */
function onAsideTransitionEnd(event: TransitionEvent): void {
  if (!props.floating || props.open) return;
  if (event.target !== event.currentTarget || event.propertyName !== "transform") return;

  emit("afterClose");
}

let drag: { pointerId: number; startX: number } | null = null;

function startDrag(event: PointerEvent): void {
  if (event.pointerType !== "mouse" || event.button !== 0) return;

  drag = { pointerId: event.pointerId, startX: event.clientX };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  event.preventDefault();
}

function endDrag(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.pointerId) return;

  const moved = event.clientX - drag.startX;
  drag = null;
  if (Math.abs(moved) < 24) return;

  const target = event.clientX < window.innerWidth / 2 ? "left" : "right";
  if (target !== props.side) emit("move", target);
}
</script>

<template>
  <div class="aux-rail__layer">
    <button
      v-if="floating"
      ref="backdrop"
      type="button"
      class="aux-rail__backdrop"
      :class="{ 'aux-rail__backdrop--open': open }"
      :tabindex="open ? 0 : -1"
      :aria-hidden="open ? undefined : 'true'"
      :aria-label="$t('common.close')"
      @click="emit('close')"
    />
    <aside
      ref="rail"
      class="aux-rail"
      :class="[
        `aux-rail--${side}`,
        {
          'aux-rail--floating': floating,
          'aux-rail--tabs': showTabs,
          'aux-rail--flat': flat,
          'aux-rail--open': open,
        },
      ]"
      :aria-label="$t('aux.title')"
      @transitionend="onAsideTransitionEnd"
    >
      <div
        v-if="!floating"
        class="aux-rail__grip"
        role="separator"
        aria-orientation="vertical"
        :aria-label="moveLabel"
        tabindex="0"
        @pointerdown="startDrag"
        @pointerup="endDrag"
        @pointercancel="drag = null"
        @keydown.left.prevent="side === 'right' && emit('move', 'left')"
        @keydown.right.prevent="side === 'left' && emit('move', 'right')"
      />

      <div v-if="showTabs" class="aux-rail__tabs">
        <button
          v-for="panel in panels"
          :key="panel"
          type="button"
          class="aux-rail__tab"
          :class="{ 'aux-rail__tab--active': active === panel }"
          :aria-pressed="active === panel"
          @click="emit('update:active', panel)"
        >
          <MsIcon :name="iconFor(panel)" :size="16" />
          <span>{{ labelFor(panel) }}</span>
        </button>
        <UiIconButton
          icon="swap_horiz"
          :label="moveLabel"
          variant="ghost"
          class="aux-rail__move"
          @click="onMove"
        />
        <UiIconButton
          icon="close"
          :label="$t('common.close')"
          variant="ghost"
          @click="floating ? emit('close') : emit('closePanel', active)"
        />
      </div>

      <div v-if="active === 'chat' && chatId" class="aux-rail__body">
        <ChatPane
          :key="chatId"
          :thread-id="chatId"
          docked
          @close="emit('closePanel', 'chat')"
          @expand="emit('expandChat')"
          @open-page="emit('openPage', $event)"
          @open-thread="emit('openThread', $event)"
        >
          <template v-if="!showTabs" #rail-actions>
            <UiIconButton icon="swap_horiz" :label="moveLabel" variant="ghost" @click="onMove" />
          </template>
        </ChatPane>
      </div>

      <div v-else-if="active === 'links' && pageId" class="aux-rail__body">
        <LinksPanel
          :page-id="pageId"
          :store="store"
          rail
          @close="emit('closePanel', 'links')"
          @open-page="openLinkPage"
          @open-graph="emit('openGraph')"
        >
          <template v-if="!showTabs" #rail-actions>
            <UiIconButton icon="swap_horiz" :label="moveLabel" variant="ghost" @click="onMove" />
          </template>
        </LinksPanel>
      </div>
    </aside>
  </div>
</template>

<style>
/* One root for the component. `display: contents` leaves the inline splitter
   layout unchanged and lets the fixed floating children position normally. */
.aux-rail__layer {
  display: contents;
}

.aux-rail {
  position: relative;

  display: flex;
  flex-direction: column;

  height: 100%;
  min-height: 0;

  background: var(--color-surface);
}

/* The floating rail follows the workspace sidebar: always mounted, transformed
   by an `open` class, with an instant backdrop. */
.aux-rail--floating {
  position: fixed;
  z-index: var(--z-drawer);
  top: 0;
  bottom: 0;

  overflow: hidden;
  overscroll-behavior: contain;

  width: min(92vw, 380px);
  padding-top: var(--safe-top);
  padding-bottom: var(--safe-bottom);

  box-shadow: var(--shadow-3);

  transition: transform var(--motion-base);
}

.aux-rail--floating.aux-rail--left {
  left: 0;
  transform: translateX(calc(-100% + var(--drawer-swipe-x, 0px)));
  border-radius: 0 var(--radius-lg) var(--radius-lg) 0;
}

.aux-rail--floating.aux-rail--right {
  right: 0;
  transform: translateX(calc(100% + var(--drawer-swipe-x, 0px)));
  border-radius: var(--radius-lg) 0 0 var(--radius-lg);
}

.aux-rail--floating.aux-rail--open {
  transform: translateX(var(--drawer-swipe-x, 0));
}

.aux-rail--floating[data-swiping] {
  will-change: transform;
  transition: none;
}

.aux-rail--flat {
  background: transparent;
}

.aux-rail--flat .aux-rail__tabs {
  background: var(--color-backdrop);
}

.aux-rail__backdrop {
  pointer-events: none;
  touch-action: none;

  position: fixed;
  z-index: calc(var(--z-drawer) - 1);
  inset: 0;

  padding: 0;
  border: 0;

  opacity: 0;
  background: var(--color-overlay);

  transition: opacity var(--motion-fast);
}

.aux-rail__backdrop--open {
  pointer-events: auto;
  opacity: 1;
}

.aux-rail__backdrop[data-swiping] {
  opacity: var(--drawer-progress, 0);
  transition: none;
}

.aux-rail__grip {
  touch-action: none;
  cursor: grab;

  position: absolute;
  z-index: 3;
  top: 0;
  left: 50%;
  transform: translateX(-50%);

  width: 44px;
  height: 12px;
}

.aux-rail__grip::before {
  content: "";

  position: absolute;
  top: 4px;
  left: 50%;
  transform: translateX(-50%);

  width: 24px;
  height: 2px;
  border-radius: var(--radius-full);

  opacity: 0;
  background: var(--color-border-strong);

  transition: opacity var(--motion-fast);
}

.aux-rail__grip:hover::before,
.aux-rail__grip:focus-visible::before {
  opacity: 1;
}

.aux-rail__tabs {
  display: flex;
  flex: none;
  gap: var(--space-1);
  align-items: center;

  min-height: var(--control-md);
  padding: var(--space-1) var(--space-2);

  background: var(--color-surface-2);
}

.aux-rail__tab {
  cursor: pointer;

  display: inline-flex;
  gap: var(--space-1-5);
  align-items: center;

  height: var(--control-sm);
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: transparent;
}

.aux-rail__tab:hover {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.aux-rail__tab--active {
  color: var(--color-text);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.aux-rail__move {
  margin-left: auto;
}

.aux-rail__body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.aux-rail__body > * {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
</style>
