/** Callout kinds `#typbase.callout` recognizes, in menu order. */
export const CALLOUT_KINDS = [
  "note",
  "info",
  "tip",
  "success",
  "warning",
  "danger",
  "question",
  "quote",
] as const;

export type CalloutKind = (typeof CALLOUT_KINDS)[number];

/** A parsed `> [!kind]` marker at the start of the cursor's line. */
export interface CalloutSnippetMatch {
  /** Offset of `>`, leaving any indentation untouched. */
  from: number;
  /** Offset after the closing `]`, or the cursor when not closed yet. */
  to: number;
  /** Text typed after `[!`, trimmed. */
  query: string;
}

const CALLOUT_MARKER = /^(\s*)> \[!([^\]]*)$/;

/** Finds a callout marker around the cursor. */
export function matchCalloutSnippet(text: string, pos: number): CalloutSnippetMatch | null {
  const clamped = Math.max(0, Math.min(pos, text.length));
  const lineStart = text.lastIndexOf("\n", Math.max(0, clamped - 1)) + 1;
  const nextBreak = text.indexOf("\n", clamped);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const before = text.slice(lineStart, clamped);
  const match = CALLOUT_MARKER.exec(before);
  if (!match) return null;

  const after = text.slice(clamped, lineEnd);

  return {
    from: lineStart + match[1]!.length,
    to: after.startsWith("]") ? clamped + 1 : clamped,
    query: match[2]!.trim(),
  };
}

/** Typst source for an empty callout, with the caret expected inside `[]`. */
export function formatCallout(kind: string): string {
  const escaped = kind.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

  return `#typbase.callout(kind: "${escaped}")[]`;
}
