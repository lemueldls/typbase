interface LayerEntry {
  close: () => void;
  consume: () => void;
}

const stack: LayerEntry[] = [];
let ignoredBacks = 0;
/** Reactive depth, so a control can show that back has somewhere to go. */
const layerDepth = ref(0);

function removeEntry(entry: LayerEntry): void {
  const index = stack.indexOf(entry);
  if (index !== -1) stack.splice(index, 1);
  layerDepth.value = stack.length;
}

export interface BackLayerHandle {
  /** Arms a fresh entry for a layer that is still open (see the window layer). */
  push(): void;
  /** Marks this layer's entry as consumed by a navigation and removes it. */
  consume(): void;
}

export function useBackLayer(open: Ref<boolean>, close?: () => void): BackLayerHandle {
  const dismiss = close ?? (() => (open.value = false));
  let pushed = false;
  let consumed = false;
  let closing = false;

  const entry: LayerEntry = {
    close: dismiss,
    consume: () => {
      consumed = true;
      closing = false;
      pushed = false;
      removeEntry(entry);
    },
  };

  function arm(): void {
    pushed = true;
    consumed = false;
    stack.push(entry);
    layerDepth.value = stack.length;
    history.pushState({ ...history.state, typbaseLayer: true }, "");
  }

  watch(
    open,
    (value, previous) => {
      if (value && !pushed) {
        arm();

        return;
      }

      if (value || !pushed || !previous) return;

      pushed = false;
      if (consumed) {
        consumed = false;
        removeEntry(entry);

        return;
      }

      closing = true;
      queueMicrotask(() => {
        if (!closing) return;

        closing = false;
        removeEntry(entry);
        // A newer layer has taken the current entry. Leaving ours behind costs one
        // extra back but must not pop theirs.
        if (stack.length > 0) return;

        ignoredBacks += 1;
        history.back();
      });
    },
    { immediate: true, flush: "sync" },
  );

  onScopeDispose(() => {
    closing = false;
    consumed = false;
    pushed = false;
    removeEntry(entry);
    // No `history.back()` here: the dispose can be part of a route change,
    // and going back would undo it. The entry is left behind. The next back
    // lands on it and re-renders the same state.
  });

  return { push: arm, consume: () => entry.consume() };
}

/** True while an overlay has a history entry. */
export function hasBackLayer(): boolean {
  return stack.length > 0;
}

/** How many overlays have an entry right now. Reactive, unlike `hasBackLayer`. */
export function backLayerDepth(): Ref<number> {
  return layerDepth;
}

/**
 * Marks the top layer's entry as consumed by a navigation. The caller closes
 * the overlay. Its watcher then skips the `history.back()`.
 */
export function consumeTopBackLayer(): boolean {
  const entry = stack.at(-1);
  if (!entry) return false;

  entry.consume();

  return true;
}

/**
 * Drops every open overlay's entry without traversing.
 */
export function resetBackLayers(): void {
  const entries = stack.splice(0);
  for (const entry of entries) entry.consume();
  layerDepth.value = 0;
}

/**
 * Navigate to another route from an open overlay. Consumes the overlay's
 * history entry and replaces it, so its close watcher does not call
 * `history.back()` after the new route loads.
 */
export function navigateFromLayer(to: string): void {
  void navigateTo(to, { replace: consumeTopBackLayer() });
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (ignoredBacks > 0) {
      ignoredBacks -= 1;

      return;
    }

    const entry = stack.at(-1);
    if (!entry) return;

    entry.consume();
    entry.close();
  });
}
