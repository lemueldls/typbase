import type { EditorView, Tooltip } from "@codemirror/view";
import type { ViewUpdate } from "@codemirror/view";

import { StateEffect, StateField } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";
import { showTooltip } from "@codemirror/view";

import { tooltipInteractionActive } from "./frames";
import { sanitizeTypstHtml } from "./sanitize";
import { type RenderedTooltip, isPositionedMathTooltip, isMathmlTooltip } from "./types";
import { replacedFrameAt, tooltipsStateEffect, tooltipsStateField } from "./widgets";

const tooltipStateEffect = StateEffect.define<Tooltip | null>();

interface DismissedTooltip {
  selectionFrom: number;
  selectionTo: number;
  tooltips: readonly RenderedTooltip[];
}

const dismissedTooltips = new WeakMap<EditorView, DismissedTooltip>();
const activeTooltipViews = new Set<EditorView>();

function dismissalMatches(view: EditorView): boolean {
  const dismissed = dismissedTooltips.get(view);
  if (!dismissed) return false;

  const selection = view.state.selection.main;
  const overlays = view.state.field(tooltipsStateField, false);
  if (
    dismissed.selectionFrom === selection.from &&
    dismissed.selectionTo === selection.to &&
    dismissed.tooltips === overlays?.tooltips
  ) {
    return true;
  }

  dismissedTooltips.delete(view);

  return false;
}

export function dismissTypstTooltip(view: EditorView): boolean {
  if (!view.state.field(tooltipStateField, false)) return false;

  const selection = view.state.selection.main;
  const overlays = view.state.field(tooltipsStateField, false);
  if (overlays) {
    dismissedTooltips.set(view, {
      selectionFrom: selection.from,
      selectionTo: selection.to,
      tooltips: overlays.tooltips,
    });
  }
  view.dispatch({ effects: tooltipStateEffect.of(null) });

  return true;
}

if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".cm-tooltip")) return;

      for (const view of activeTooltipViews) dismissTypstTooltip(view);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;

      for (const view of activeTooltipViews) {
        if (!view.dom.contains(event.target as Node | null)) dismissTypstTooltip(view);
      }
    },
    true,
  );
}

export const tooltipStateField = StateField.define<Tooltip | null>({
  create() {
    return null;
  },
  update(tooltip, transaction) {
    const effect = transaction.effects.find((e) => e.is(tooltipStateEffect));
    if (effect) return effect.value;

    return tooltip;
  },
  provide: (field) => showTooltip.from(field),
});

export const tooltipViewPlugin = () =>
  ViewPlugin.define((view) => {
    activeTooltipViews.add(view);
    let scheduled = false;

    return {
      update(update: ViewUpdate) {
        const tooltipsChanged = update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(tooltipsStateEffect)),
        );
        if (
          !update.selectionSet &&
          !update.docChanged &&
          !update.focusChanged &&
          !tooltipsChanged
        ) {
          return;
        }

        if (dismissalMatches(view) || scheduled) return;
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          if (dismissalMatches(view)) return;

          if (!view.hasFocus) {
            if (tooltipInteractionActive()) return;

            if (view.state.field(tooltipStateField)) {
              view.dispatch({ effects: tooltipStateEffect.of(null) });
            }

            return;
          }

          const state = view.state;
          const pos = state.selection.main.from;

          // A replaced frame has no source text to anchor to. The equation is
          // not visible, so a popup would only land at the frame's right edge.
          if (replacedFrameAt(state, pos)) {
            if (state.field(tooltipStateField)) {
              view.dispatch({ effects: tooltipStateEffect.of(null) });
            }

            return;
          }

          const overlays = state.field(tooltipsStateField);
          const { tooltips } = overlays;

          if (!tooltips.some(({ range }) => pos >= range.start && pos <= range.end)) {
            if (state.field(tooltipStateField)) {
              view.dispatch({ effects: tooltipStateEffect.of(null) });
            }

            return;
          }

          let tooltip: Tooltip | null = null;

          // Find which frame contains the cursor
          for (const item of tooltips) {
            const { range } = item;
            const { start, end } = range;
            if (pos < start || pos > end) continue;

            if (isMathmlTooltip(item) || isPositionedMathTooltip(item)) {
              const container = document.createElement("div");
              container.classList.add("typst-popup-render", "typst-html");
              container.innerHTML = sanitizeTypstHtml(item.html);

              tooltip = {
                pos: Math.min(start, state.doc.length),
                end: Math.min(end, state.doc.length),
                create(tooltipView) {
                  return {
                    dom: container,
                    offset: { x: 0, y: 4 },
                    getCoords(_pos) {
                      const docLength = tooltipView.state.doc.length;
                      const content = tooltipView.contentDOM.getBoundingClientRect();
                      const startCoords = tooltipView.coordsAtPos(Math.min(start, docLength));
                      const endCoords = tooltipView.coordsAtPos(Math.min(end, docLength));
                      const top = Math.max(
                        content.top,
                        Math.min(content.bottom, startCoords?.top ?? content.top),
                      );
                      const bottom = Math.max(
                        top,
                        Math.min(content.bottom, endCoords?.bottom ?? startCoords?.bottom ?? top),
                      );
                      const left = Math.max(
                        content.left,
                        Math.min(content.right, startCoords?.left ?? content.left),
                      );
                      const right = Math.max(
                        left,
                        Math.min(content.right, endCoords?.right ?? left),
                      );

                      return { left, right, top, bottom };
                    },
                  };
                },
              };

              break;
            }

            const { render } = item;
            if (render) {
              const container = document.createElement("div");
              container.classList.add("typst-popup-render");

              const svg = document.createElement("div");
              svg.style.width = render.width + "px";
              svg.style.height = render.height + "px";
              svg.style.transform = `translateX(-${render.xOffset}px)`;
              svg.setHTMLUnsafe(render.svg);

              container.append(svg);

              tooltip = {
                pos: Math.min(start, state.doc.length),
                end: Math.min(end, state.doc.length),
                create(tooltipView) {
                  return {
                    dom: container,
                    offset: { x: 0, y: 4 },
                    getCoords(_pos) {
                      const docLength = tooltipView.state.doc.length;
                      const content = tooltipView.contentDOM.getBoundingClientRect();
                      const startCoords = tooltipView.coordsAtPos(Math.min(start, docLength));
                      const endCoords = tooltipView.coordsAtPos(Math.min(end, docLength));
                      const top = Math.max(
                        content.top,
                        Math.min(content.bottom, startCoords?.top ?? content.top),
                      );
                      const bottom = Math.max(
                        top,
                        Math.min(content.bottom, endCoords?.bottom ?? startCoords?.bottom ?? top),
                      );
                      const left = Math.max(
                        content.left,
                        Math.min(content.right, startCoords?.left ?? content.left),
                      );
                      const right = Math.max(
                        left,
                        Math.min(content.right, endCoords?.right ?? left),
                      );

                      return { left, right, top, bottom };
                    },
                  };
                },
              };

              break;
            }
          }

          view.dispatch({ effects: tooltipStateEffect.of(tooltip) });
        });
      },
      destroy() {
        activeTooltipViews.delete(view);
        dismissedTooltips.delete(view);
      },
    };
  });
