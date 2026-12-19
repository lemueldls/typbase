/** A parsed `[[target]]` or `[[target|alias]]` page-link snippet. */
export interface WikilinkMatch {
  /** Offset of the first `[`. */
  from: number;
  /** Offset after the closing `]]`, or the cursor when not closed yet. */
  to: number;
  /** Text before `|`, trimmed. */
  query: string;
  /** Text after `|`, trimmed. Empty when absent. */
  alias: string;
  /** True when a closing `]]` is present in the line. */
  closed: boolean;
}

export interface WikilinkPage {
  id: string;
  title: string;
  path: string;
}

/** Finds an open or closed wikilink snippet around the cursor. */
export function matchWikilink(text: string, pos: number): WikilinkMatch | null {
  const clamped = Math.max(0, Math.min(pos, text.length));
  const lineStart = text.lastIndexOf("\n", Math.max(0, clamped - 1)) + 1;
  const nextBreak = text.indexOf("\n", clamped);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const before = text.slice(lineStart, clamped);
  const open = before.lastIndexOf("[[");
  if (open < 0) return null;

  const raw = before.slice(open + 2);
  if (raw.includes("]]")) return null;

  const after = text.slice(clamped, lineEnd);
  const close = after.startsWith("]]") ? 0 : after.indexOf("]]");
  const to = close >= 0 ? clamped + close + 2 : clamped;
  const pipe = raw.indexOf("|");
  const query = (pipe >= 0 ? raw.slice(0, pipe) : raw).trim();
  const alias = (pipe >= 0 ? raw.slice(pipe + 1) : "").trim();

  return {
    from: lineStart + open,
    to,
    query,
    alias,
    closed: close >= 0,
  };
}

/** Typst source for a page link, with optional display text. */
export function formatPageLink(pageId: string, alias = ""): string {
  const escaped = pageId.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const body = alias ? `[${alias}]` : "";

  return `#typbase.page-link("${escaped}")${body}`;
}

/** Ranks pages for a wikilink query. Empty query returns all pages by title. */
export function rankWikilinkPages<T extends WikilinkPage>(pages: readonly T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase();
  const scored: Array<{ page: T; score: number }> = [];

  for (const page of pages) {
    if (!needle) {
      scored.push({ page, score: 50 });
      continue;
    }
    const title = (page.title || page.path).toLocaleLowerCase();
    const path = page.path.toLocaleLowerCase();
    let score = 0;
    if (title === needle || page.id.toLocaleLowerCase() === needle) score = 0;
    else if (title.startsWith(needle)) score = 10 + title.length - needle.length;
    else if (title.includes(needle)) score = 20 + title.indexOf(needle);
    else if (path.includes(needle)) score = 30 + path.indexOf(needle);
    else if (page.id.toLocaleLowerCase().includes(needle)) score = 40;
    else continue;
    scored.push({ page, score });
  }

  return scored
    .sort(
      (left, right) =>
        left.score - right.score ||
        (left.page.title || left.page.path).localeCompare(right.page.title || right.page.path),
    )
    .map((entry) => entry.page);
}
