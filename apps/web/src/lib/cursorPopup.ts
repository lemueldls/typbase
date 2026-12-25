import type { EditorView } from "@codemirror/view";

/** Screen offsets that place a popup beside the editor line at the cursor. */
export interface CursorPopupAnchor {
  /** Caret x relative to the pane's left edge. */
  x: number;
  /** Line top relative to the pane's top edge. */
  top: number;
  /** Line bottom relative to the pane's top edge. */
  bottom: number;
  paneWidth: number;
  /** Bottom of the editor viewport relative to the pane's top edge. */
  paneHeight: number;
}

/**
 * Position of the line at `pos`, or null when CodeMirror has not laid it out
 * yet. Coordinates are relative to the pane that hosts the editor.
 */
export function cursorPopupAnchor(
  view: EditorView,
  pane: HTMLElement,
  pos: number,
): CursorPopupAnchor | null {
  const coords = view.coordsAtPos(pos);
  if (!coords) return null;

  const paneRect = pane.getBoundingClientRect();
  const editorRect = view.dom.getBoundingClientRect();

  return {
    x: coords.left - paneRect.left,
    top: coords.top - paneRect.top,
    bottom: coords.bottom - paneRect.top,
    paneWidth: paneRect.width,
    paneHeight: editorRect.bottom - paneRect.top,
  };
}
