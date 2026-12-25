import type { Extension, EditorState } from "@codemirror/state";
import type { FileId, TypstDefinition, TypstState } from "@typbase/engine";

import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin } from "@codemirror/view";

export interface ReferenceRange {
  from: number;
  to: number;
}

const setReferences = StateEffect.define<readonly ReferenceRange[]>();

/** Active reference ranges, read by frame activation so rendered blocks reveal source. */
export const referenceRangesField = StateField.define<readonly ReferenceRange[]>({
  create() {
    return [];
  },
  update(ranges, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setReferences)) return effect.value;
    }

    if (transaction.docChanged) return [];

    return ranges;
  },
});

const referenceDecorations = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setReferences)) continue;
      if (effect.value.length === 0) return Decoration.none;

      return Decoration.set(
        effect.value.map((range) =>
          Decoration.mark({ class: "cm-typst-reference" }).range(range.from, range.to),
        ),
        true,
      );
    }

    if (transaction.docChanged) return Decoration.none;

    return decorations;
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});

export function hasReferencesInRange(state: EditorState, from: number, to: number): boolean {
  const ranges = state.field(referenceRangesField, false);

  return ranges?.some((range) => range.from < to && range.to > from) ?? false;
}

/** Reveals references for the token at `cursor`, or the main selection head. */
export function showReferencesAt(
  view: EditorView,
  fileId: FileId,
  typstState: TypstState,
  cursor = view.state.selection.main.head,
): void {
  let found: [number, number][];
  try {
    found = typstState.references(fileId, cursor).ranges;
  } catch (error) {
    console.error("[typst] references lookup panicked:", error);
    return;
  }

  const length = view.state.doc.length;
  const ranges = found
    .map(([from, to]) => ({
      from: Math.max(0, Math.min(length, from)),
      to: Math.max(0, Math.min(length, to)),
    }))
    .filter((range) => range.from < range.to);

  if (ranges.length === 0) {
    view.dispatch({ effects: setReferences.of([]) });

    return;
  }

  const first = ranges[0]!;
  view.dispatch({
    effects: [setReferences.of(ranges), EditorView.scrollIntoView(first.from, { y: "center" })],
    selection: { anchor: first.from, head: first.to },
  });
}

/** Clears active reference marks without touching the editor selection. */
export function clearTypstReferences(view: EditorView): void {
  if (view.state.field(referenceRangesField).length === 0) return;

  view.dispatch({ effects: setReferences.of([]) });
}

function resolveDefinition(
  view: EditorView,
  fileId: FileId,
  typstState: TypstState,
  onDefinition?: (target: TypstDefinition) => void,
): void {
  const cursor = view.state.selection.main.head;
  let target: TypstDefinition | undefined;
  try {
    target = typstState.definition(fileId, cursor, 1) ?? typstState.definition(fileId, cursor, -1);
  } catch (error) {
    console.error("[typst] definition lookup panicked:", error);
  }

  if (!target) return;
  if (target.type === "references") {
    showReferencesAt(view, fileId, typstState, cursor);

    return;
  }

  onDefinition?.(target);
}

function clearReferences(view: EditorView): boolean {
  if (view.state.field(referenceRangesField).length === 0) return false;

  clearTypstReferences(view);

  return true;
}

/** F12 definition, Shift-F12 references, and temporary reference marks. */
export const typstReferences = (
  fileId: FileId,
  typstState: TypstState,
  onDefinition?: (target: TypstDefinition) => void,
  onReferences?: (ranges: readonly ReferenceRange[]) => void,
): Extension => [
  referenceRangesField,
  referenceDecorations,
  ViewPlugin.define((view) => {
    let lastRanges = view.state.field(referenceRangesField);

    return {
      update(update) {
        const ranges = update.state.field(referenceRangesField);
        if (ranges === lastRanges) return;
        if (ranges.length === 0 && lastRanges.length === 0) {
          lastRanges = ranges;

          return;
        }

        lastRanges = ranges;
        onReferences?.(ranges);
      },
      destroy() {
        if (lastRanges.length > 0) onReferences?.([]);
      },
    };
  }),
  Prec.high(
    keymap.of([
      {
        key: "F12",
        run: (view) => {
          resolveDefinition(view, fileId, typstState, onDefinition);

          return true;
        },
      },
      {
        key: "Shift-F12",
        run: (view) => {
          showReferencesAt(view, fileId, typstState);

          return true;
        },
      },
      {
        key: "Escape",
        run: clearReferences,
      },
    ]),
  ),
];
