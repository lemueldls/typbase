/**
 * Insertion from plugin surfaces into the open note. A mounted PageView
 * registers a handler, so a plugin window over the editor inserts through
 * CodeMirror and keeps the undo history. When the page has no editor (a plugin
 * pane took the main pane), the host falls back to a store insert at the last
 * caret the page reported.
 */

type InsertHandler = (pageId: string, text: string) => boolean;

let handler: InsertHandler | undefined;

/** Last caret offset per page, in UTF-16 units. Recent pages stay bounded. */
const carets = new Map<string, number>();
const MAX_REMEMBERED_CARETS = 256;

export function setPageInsertHandler(next: InsertHandler | undefined): void {
  handler = next;
}

export function rememberPageCaret(pageId: string, position: number): void {
  carets.delete(pageId);
  carets.set(pageId, position);
  if (carets.size > MAX_REMEMBERED_CARETS) {
    const oldest = carets.keys().next().value;
    if (oldest !== undefined) carets.delete(oldest);
  }
}

export function pageCaret(pageId: string): number | undefined {
  return carets.get(pageId);
}

/**
 * Inserts through the open editor when it owns `pageId`. Returns false when
 * there is no live editor, so the caller can write through storage instead.
 */
export function requestPageInsert(pageId: string, text: string): boolean {
  return handler?.(pageId, text) ?? false;
}
