import type { Extension } from "@codemirror/state";
import type { FileId, TypstDefinition, TypstDocs, TypstState } from "@typbase/engine";

import { StateEffect, StateField } from "@codemirror/state";
import {
  closeHoverTooltips,
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
} from "@codemirror/view";

import { showReferencesAt } from "./references";

export type OpenTypstDocs = (docs: TypstDocs) => void;
export type OpenTypstDefinition = (target: TypstDefinition) => void;

type SymbolLink =
  | { kind: "docs"; docs: TypstDocs }
  | { kind: "definition"; target: TypstDefinition };

const modifierByView = new WeakMap<EditorView, boolean>();

/** Whether Mod is held over this editor, so hover summaries stay out of the way. */
export function docsModifierHeld(view: EditorView): boolean {
  return modifierByView.get(view) ?? false;
}

interface DocLink {
  from: number;
  to: number;
}

const setDocLink = StateEffect.define<DocLink | null>();

const docLinkField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    if (transaction.docChanged) return Decoration.none;

    for (const effect of transaction.effects) {
      if (!effect.is(setDocLink)) continue;

      return effect.value
        ? Decoration.set([
            Decoration.mark({ class: "cm-typst-doc-link" }).range(
              effect.value.from,
              effect.value.to,
            ),
          ])
        : Decoration.none;
    }

    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
}

function modifierHeld(event: MouseEvent | KeyboardEvent): boolean {
  return isMac() ? event.metaKey : event.ctrlKey;
}

/** Identifier under a source position; based on the characters, not the engine. */
function identifierAt(view: EditorView, pos: number): DocLink | null {
  const line = view.state.doc.lineAt(pos);
  const offset = Math.max(0, Math.min(line.text.length, pos - line.from));
  const isWordChar = (char: string | undefined) => char !== undefined && /[A-Za-z0-9_-]/.test(char);

  let start = offset;
  let end = offset;

  while (start > 0 && isWordChar(line.text[start - 1])) start -= 1;
  while (end < line.text.length && isWordChar(line.text[end])) end += 1;

  if (start === end) return null;

  return { from: line.from + start, to: line.from + end };
}

function isSourceLineTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;

  const element = target instanceof Element ? target : target.parentElement;
  if (!element?.closest(".cm-line")) return false;

  return !element.closest(".typst-render");
}

/** Whether the pointer actually sits on the token glyphs, not nearby whitespace. */
function pointerOverRange(
  view: EditorView,
  pointer: { x: number; y: number },
  range: DocLink,
): boolean {
  const start = view.domAtPos(range.from, 1);
  const end = view.domAtPos(range.to, -1);
  const domRange = view.dom.ownerDocument.createRange();
  try {
    domRange.setStart(start.node, start.offset);
    domRange.setEnd(end.node, end.offset);
  } catch {
    return false;
  }

  for (const rect of domRange.getClientRects()) {
    if (rect.width === 0 || rect.height === 0) continue;
    if (
      pointer.x >= rect.left &&
      pointer.x <= rect.right &&
      pointer.y >= rect.top &&
      pointer.y <= rect.bottom
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Mod+hover underlines symbols that resolve to a definition or stdlib docs,
 * and Mod+click opens them. Queries the engine once per identifier and clears
 * the underline when the modifier, pointer, or document changes.
 */
export const typstDocLinks = (
  fileId: FileId,
  typstState: TypstState,
  onOpenDocs?: OpenTypstDocs,
  onOpenDefinition?: OpenTypstDefinition,
): Extension => [
  docLinkField,
  ViewPlugin.define((view) => {
    let lastPointer: { x: number; y: number } | null = null;
    let decoratedKey = "";
    let cached: { key: string; link: SymbolLink | null } | null = null;
    let pendingClick: { cursor: number; link: SymbolLink } | null = null;
    let suppressLeave = false;

    const dismissHoverTooltips = () => {
      suppressLeave = true;
      try {
        view.dom.dispatchEvent(new MouseEvent("mouseleave"));
      } finally {
        suppressLeave = false;
      }
      view.dispatch({ effects: closeHoverTooltips });
    };

    const setDecoration = (token: DocLink | null) => {
      const length = view.state.doc.length;
      const from = token ? Math.max(0, Math.min(length, token.from)) : 0;
      const to = token ? Math.max(0, Math.min(length, token.to)) : 0;
      const key = token && to > from ? `${from}:${to}` : "";

      if (key === decoratedKey) return;
      decoratedKey = key;

      view.dispatch({
        effects: setDocLink.of(key ? { from, to } : null),
      });
    };

    const tokenCursor = (token: DocLink, pos: number): number =>
      Math.min(token.to - 1, Math.max(token.from, pos));

    const lookup = (token: DocLink, pos: number): SymbolLink | null => {
      const key = `${token.from}:${token.to}`;
      if (cached?.key === key) return cached.link;

      const cursor = tokenCursor(token, pos);
      let target: TypstDefinition | undefined;
      try {
        target =
          typstState.definition(fileId, cursor, 1) ?? typstState.definition(fileId, cursor, -1);
      } catch (error) {
        console.error("[typst] definition lookup panicked:", error);
      }
      if (target) {
        const link: SymbolLink = { kind: "definition", target };
        cached = { key, link };

        return link;
      }

      let docs: TypstDocs | undefined;
      try {
        docs =
          typstState.builtinDocs(fileId, cursor, 1) ?? typstState.builtinDocs(fileId, cursor, -1);
      } catch (error) {
        console.error("[typst] docs lookup panicked:", error);
      }

      const link: SymbolLink | null = docs ? { kind: "docs", docs } : null;
      cached = { key, link };

      return link;
    };

    const refresh = (modifier: boolean) => {
      modifierByView.set(view, modifier);

      if (!modifier || !lastPointer) {
        pendingClick = null;
        setDecoration(null);

        return;
      }

      const pointer = lastPointer;
      const pos = view.posAtCoords({ x: pointer.x, y: pointer.y });
      if (pos === null) {
        pendingClick = null;
        setDecoration(null);

        return;
      }

      const token = identifierAt(view, pos);
      if (!token || !pointerOverRange(view, pointer, token)) {
        pendingClick = null;
        setDecoration(null);

        return;
      }

      setDecoration(lookup(token, pos) ? token : null);
    };

    const clear = () => {
      lastPointer = null;
      pendingClick = null;
      modifierByView.set(view, false);
      setDecoration(null);
    };

    const onMouseMove = (event: MouseEvent) => {
      if (!isSourceLineTarget(event.target)) {
        lastPointer = null;
        pendingClick = null;
        setDecoration(null);

        return;
      }

      lastPointer = { x: event.clientX, y: event.clientY };
      refresh(modifierHeld(event));
    };

    const onMouseLeave = () => {
      if (suppressLeave) return;
      clear();
    };

    const onMouseDown = (event: MouseEvent) => {
      pendingClick = null;

      if (event.button !== 0 || !modifierHeld(event) || !isSourceLineTarget(event.target)) {
        return;
      }

      const pointer = { x: event.clientX, y: event.clientY };
      const pos = view.posAtCoords(pointer);
      if (pos === null) return;

      const token = identifierAt(view, pos);
      if (!token || !pointerOverRange(view, pointer, token)) return;

      const link = lookup(token, pos);
      if (!link) return;

      // Keep CodeMirror from moving the caret or starting a selection.
      event.preventDefault();
      event.stopPropagation();
      pendingClick = { cursor: tokenCursor(token, pos), link };
    };

    const onClick = (event: MouseEvent) => {
      const pending = pendingClick;
      pendingClick = null;
      if (!pending || event.button !== 0) return;

      event.preventDefault();
      event.stopPropagation();
      if (!modifierHeld(event)) return;

      dismissHoverTooltips();
      clear();

      if (pending.link.kind === "definition") {
        if (pending.link.target.type === "references") {
          showReferencesAt(view, fileId, typstState, pending.cursor);
        } else {
          onOpenDefinition?.(pending.link.target);
        }

        return;
      }

      let docs: TypstDocs | undefined;
      try {
        docs =
          typstState.builtinDocsHtml(fileId, pending.cursor, 1) ??
          typstState.builtinDocsHtml(fileId, pending.cursor, -1);
      } catch (error) {
        console.error("[typst] docs render panicked:", error);
      }

      if (docs) onOpenDocs?.(docs);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Control" && event.key !== "Meta") return;

      refresh(modifierHeld(event));
    };

    const onBlur = () => {
      clear();
    };

    const win = view.dom.ownerDocument.defaultView;
    view.dom.addEventListener("mousemove", onMouseMove, true);
    view.dom.addEventListener("mouseleave", onMouseLeave);
    view.dom.addEventListener("mousedown", onMouseDown, true);
    view.dom.addEventListener("click", onClick, true);
    win?.addEventListener("keydown", onKey, true);
    win?.addEventListener("keyup", onKey, true);
    win?.addEventListener("blur", onBlur);

    return {
      update(update) {
        if (update.docChanged) {
          cached = null;
          pendingClick = null;
          decoratedKey = "";
        }
      },
      destroy() {
        modifierByView.delete(view);
        view.dom.removeEventListener("mousemove", onMouseMove, true);
        view.dom.removeEventListener("mouseleave", onMouseLeave);
        view.dom.removeEventListener("mousedown", onMouseDown, true);
        view.dom.removeEventListener("click", onClick, true);
        win?.removeEventListener("keydown", onKey, true);
        win?.removeEventListener("keyup", onKey, true);
        win?.removeEventListener("blur", onBlur);
      },
    };
  }),
];
