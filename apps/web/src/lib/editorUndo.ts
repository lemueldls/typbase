import type { EditorView } from "@codemirror/view";

export interface EditorUndoHandler {
  undo: () => boolean;
  redo: () => boolean;
}

const handlers = new WeakMap<EditorView, EditorUndoHandler>();

export function setEditorUndoHandler(view: EditorView, handler: EditorUndoHandler): void {
  handlers.set(view, handler);
}

export function clearEditorUndoHandler(view: EditorView): void {
  handlers.delete(view);
}

export function editorUndo(view: EditorView): boolean {
  return handlers.get(view)?.undo() ?? false;
}

export function editorRedo(view: EditorView): boolean {
  return handlers.get(view)?.redo() ?? false;
}
