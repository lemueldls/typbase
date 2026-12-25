import type { Extension } from "@codemirror/state";
import type { FileId, TypstRename, TypstRenameKind, TypstState } from "@typbase/engine";

import { EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

import type { ReferenceRange } from "./references";

export type OpenTypstRename = (rename: TypstRename) => void;

const setRenameRange = StateEffect.define<ReferenceRange | null>();

/**
 * Source range of the open rename target. Rendered blocks overlapping it stay
 * revealed while the prompt holds focus away from the editor.
 */
export const renameRangeField = StateField.define<ReferenceRange | null>({
  create() {
    return null;
  },
  update(range, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setRenameRange)) return effect.value;
    }

    if (range && transaction.docChanged) {
      const from = transaction.changes.mapPos(range.from, -1);
      const to = transaction.changes.mapPos(range.to, 1);

      return from < to ? { from, to } : null;
    }

    return range;
  },
});

export function hasRenameInRange(state: EditorState, from: number, to: number): boolean {
  const range = state.field(renameRangeField, false);

  return range ? range.from < to && range.to > from : false;
}

/** Keeps the rendered block around `cursor` active while renaming it. */
export function activateTypstRename(view: EditorView, rename: TypstRename, cursor: number): void {
  let active: readonly [number, number] | undefined;
  let nearest = Number.POSITIVE_INFINITY;
  for (const range of rename.ranges) {
    const distance =
      cursor < range[0] ? range[0] - cursor : cursor > range[1] ? cursor - range[1] : 0;
    if (distance < nearest) {
      nearest = distance;
      active = range;
    }
  }
  if (!active) return;

  view.dispatch({
    effects: setRenameRange.of({ from: active[0], to: active[1] }),
  });
}

export function clearTypstRename(view: EditorView): void {
  if (!view.state.field(renameRangeField, false)) return;

  view.dispatch({ effects: setRenameRange.of(null) });
}

/** Whether `name` can replace a symbol of the given kind. */
export function isValidTypstRenameName(
  typstState: TypstState,
  kind: TypstRenameKind,
  name: string,
): boolean {
  return typstState.validRenameName(kind, name);
}

/**
 * Replaces every occurrence of the symbol in one transaction, so undo restores
 * the whole rename once.
 */
export function applyTypstRename(
  view: EditorView,
  typstState: TypstState,
  rename: TypstRename,
  name: string,
): boolean {
  if (view.state.facet(EditorState.readOnly)) return false;
  if (!isValidTypstRenameName(typstState, rename.kind, name)) return false;
  if (name === rename.name) return true;
  if (rename.ranges.length === 0) return false;

  const length = view.state.doc.length;
  const ranges = rename.ranges
    .map(([from, to]) => ({ from, to }))
    .sort((left, right) => left.from - right.from);

  let previousTo = 0;
  for (const range of ranges) {
    if (
      range.from < previousTo ||
      range.to > length ||
      range.from >= range.to ||
      view.state.doc.sliceString(range.from, range.to) !== rename.name
    ) {
      return false;
    }
    previousTo = range.to;
  }

  const head = view.state.selection.main.head;
  let targetIndex = ranges.findIndex((range) => head >= range.from && head <= range.to);
  if (targetIndex < 0) targetIndex = 0;

  let shift = 0;
  for (const range of ranges.slice(0, targetIndex)) {
    shift += name.length - (range.to - range.from);
  }
  const targetStart = ranges[targetIndex]!.from + shift;

  view.dispatch({
    changes: ranges.map((range) => ({ from: range.from, to: range.to, insert: name })),
    selection: { anchor: targetStart + name.length },
    effects: EditorView.scrollIntoView(targetStart, { y: "center" }),
    userEvent: "rename",
  });

  return true;
}

/** F2 opens the rename prompt for the symbol under the cursor. */
export const typstRename = (
  fileId: FileId,
  typstState: TypstState,
  onRename?: OpenTypstRename,
): Extension => [
  renameRangeField,
  Prec.high(
    keymap.of([
      {
        key: "F2",
        run: (view) => {
          if (view.state.facet(EditorState.readOnly)) return false;

          let rename: TypstRename | undefined;
          try {
            rename = typstState.rename(fileId, view.state.selection.main.head);
          } catch (error) {
            console.error("[typst] rename lookup panicked:", error);
          }
          if (!rename) return false;

          onRename?.(rename);
          return true;
        },
      },
    ]),
  ),
];
