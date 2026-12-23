/** A parsed `[[target]]`, `[[target#anchor|alias]]`, or `![[target]]` snippet. */
export interface WikilinkMatch {
  /** Offset of the leading `!` for embeds, or of the first `[`. */
  from: number;
  /** Offset after the closing `]]`, or the cursor when not closed yet. */
  to: number;
  /** Page text before `#` and `|`, trimmed. */
  query: string;
  /** Anchor text after `#` and before `|`, trimmed. */
  anchor: string;
  /** True when the target contains a `#`, even with an empty anchor. */
  hasAnchor: boolean;
  /** Text after `|`, trimmed. Empty when absent. */
  alias: string;
  /** True when a closing `]]` is present in the line. */
  closed: boolean;
  /** True for `![[target]]` embeds. */
  embed: boolean;
}

export interface WikilinkPage {
  id: string;
  title: string;
  path: string;
  /** Other titles that should match this page. */
  aliases?: readonly string[];
}

/** One heading or label that a wikilink can jump to. */
export interface WikilinkAnchor {
  id: string;
  title: string;
  kind?: string;
  level?: number;
}

/** Finds an open or closed page-link or embed snippet around the cursor. */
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

  const embed = open > 0 && before.charAt(open - 1) === "!";
  const after = text.slice(clamped, lineEnd);
  const close = after.startsWith("]]") ? 0 : after.indexOf("]]");
  const to = close >= 0 ? clamped + close + 2 : clamped;
  const pipe = raw.indexOf("|");
  const target = (pipe >= 0 ? raw.slice(0, pipe) : raw).trim();
  const hash = target.indexOf("#");
  const query = (hash >= 0 ? target.slice(0, hash) : target).trim();
  const anchor = (hash >= 0 ? target.slice(hash + 1) : "").trim();
  const alias = (pipe >= 0 ? raw.slice(pipe + 1) : "").trim();

  return {
    from: lineStart + open - (embed ? 1 : 0),
    to,
    query,
    anchor,
    hasAnchor: hash >= 0,
    alias,
    closed: close >= 0,
    embed,
  };
}

function typstString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Typst source for a page link, with an optional anchor and display text. */
export function formatPageLink(pageId: string, alias = "", anchor = ""): string {
  const target = anchor ? `${pageId}#${anchor}` : pageId;
  const body = alias ? `[${alias}]` : "";

  return `#typbase.page-link("${typstString(target)}")${body}`;
}

/** Typst source for an embed of another page. */
export function formatEmbed(pageId: string): string {
  return `#typbase.embed("${typstString(pageId)}")`;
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
    const id = page.id.toLocaleLowerCase();
    const aliases = (page.aliases ?? []).map((alias) => alias.toLocaleLowerCase());
    let score = 0;
    if (title === needle || id === needle || aliases.includes(needle)) score = 0;
    else if (title.startsWith(needle)) score = 10 + title.length - needle.length;
    else {
      const alias = bestAliasScore(aliases, needle);
      if (alias !== null) score = alias;
      else if (title.includes(needle)) score = 20 + title.indexOf(needle);
      else if (path.includes(needle)) score = 30 + path.indexOf(needle);
      else if (id.includes(needle)) score = 40;
      else continue;
    }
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

function bestAliasScore(aliases: readonly string[], needle: string): number | null {
  let best: number | null = null;
  for (const alias of aliases) {
    let score: number | null = null;
    if (alias.startsWith(needle)) score = 15 + alias.length - needle.length;
    else if (alias.includes(needle)) score = 25 + alias.indexOf(needle);
    if (score === null) continue;
    if (best === null || score < best) best = score;
  }

  return best;
}
