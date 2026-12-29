<script setup lang="ts">
import type { CursorPopupAnchor } from "~/lib/cursorPopup";

const props = withDefaults(
  defineProps<{
    anchor: CursorPopupAnchor;
    /** Width cap; narrows inside the pane margins. */
    width?: string;
    /** Height assumed before the content is measured. */
    estimate?: number;
    /** Distance from the cursor line. */
    gap?: number;
  }>(),
  { width: "22rem", estimate: 160, gap: 6 },
);

const root = useTemplateRef<HTMLElement>("root");
const size = ref({ width: 0, height: 0 });
let observer: ResizeObserver | undefined;

function measure(element: HTMLElement): void {
  size.value = { width: element.offsetWidth, height: element.offsetHeight };
}

watch(
  root,
  (element) => {
    observer?.disconnect();
    observer = undefined;
    if (!element) return;
    measure(element);
    if (typeof ResizeObserver === "undefined") return;

    observer = new ResizeObserver(() => measure(element));
    observer.observe(element);
  },
  { flush: "post" },
);

onBeforeUnmount(() => observer?.disconnect());

const above = computed(() => {
  const { anchor, gap, estimate } = props;
  const height = size.value.height || estimate;
  const below = anchor.paneHeight - anchor.bottom - gap;
  const top = anchor.top - gap;

  return below < height && top > below;
});

const style = computed(() => {
  const { anchor, gap, width, estimate } = props;
  const margin = 8;
  const height = size.value.height || estimate;
  const top = above.value ? anchor.top - gap - height : anchor.bottom + gap;
  const maxLeft = Math.max(margin, anchor.paneWidth - size.value.width - margin);
  const left = Math.max(margin, Math.min(anchor.x, maxLeft));

  return {
    left: `${left}px`,
    top: `${Math.max(margin, top)}px`,
    width: `min(${width}, calc(100% - var(--space-4)))`,
  };
});
</script>

<template>
  <div ref="root" class="ui-cursor-popup" :style="style">
    <slot />
  </div>
</template>

<style>
.ui-cursor-popup {
  position: absolute;
  z-index: calc(var(--z-tooltip) + 1);

  overflow: hidden;

  box-sizing: border-box;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);

  color: var(--color-text);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}
</style>
