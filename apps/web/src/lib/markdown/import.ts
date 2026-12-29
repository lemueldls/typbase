import type { StateBlock, StateInline, Token } from "markdown-it";

import { formatEmbed, formatPageLink } from "@typbase/typing";
import MarkdownIt from "markdown-it";
import footnote from "markdown-it-footnote";
import mark from "markdown-it-mark";
import taskLists from "markdown-it-task-lists";
import { tex2typst } from "tex2typst";

import { parseFrontmatter } from "./frontmatter";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

export type { MarkdownDialect } from "./export";

export interface ResolvedImportPage {
  id: string;
  title: string;
  resolveAnchor(anchor: string): string | undefined;
}

export interface ImportedAssetTarget {
  reference: string;
  mime?: string;
}

export interface MarkdownImportContext {
  currentPageId: string;
  currentSourcePath?: string;
  resolvePage(target: string): ResolvedImportPage | null;
  resolveCurrentAnchor(anchor: string): string | undefined;
  resolveAsset(source: string): ImportedAssetTarget | null;
}

export interface MarkdownHeading {
  title: string;
  id: string;
  level: number;
}

export interface MarkdownAnchors {
  headings: MarkdownHeading[];
  blockIds: string[];
}

export interface MarkdownImportResult {
  source: string;
  headings: MarkdownHeading[];
  warnings: string[];
}

export function anchorKey(value: string): string {
  return value.trim().replace(/^#/, "").toLocaleLowerCase();
}

export function slugifyAnchor(text: string): string {
  let out = "";
  let separator = false;
  for (const ch of text.normalize("NFC").toLocaleLowerCase()) {
    if (/[\p{L}\p{N}_]/u.test(ch)) {
      if (separator && out) out += "-";
      separator = false;
      out += ch;
    } else {
      separator = out.length > 0;
    }
  }

  return out || "section";
}

export function typstEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/([#$*_`<>@[\]~])/g, "\\$1")
    .replace(/\r?\n/g, " ");
}

function typstString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}

interface WikilinkMeta {
  target: string;
  anchor: string;
  alias: string;
  embed: boolean;
}

interface CalloutMeta {
  kind: string;
  titleTokens: Token[];
}

const CALLOUT_ALIASES: Record<string, string> = {
  info: "info",
  hint: "tip",
  caution: "warning",
  bug: "danger",
  cite: "quote",
  summary: "note",
  tldr: "note",
  abstract: "note",
  check: "success",
  done: "success",
  help: "question",
  faq: "question",
  fail: "failure",
  missing: "failure",
};

function normalizeCalloutKind(raw: string): string {
  const value = raw.trim().toLowerCase();
  return CALLOUT_ALIASES[value] ?? value;
}

function isEscaped(src: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && src[cursor] === "\\"; cursor--) backslashes++;
  return backslashes % 2 === 1;
}

function unescapePipe(value: string): string {
  return value.replace(/\\\|/g, "|");
}

function splitUnescaped(value: string, delimiter: string): [string, string | null] {
  for (let index = 0; index < value.length; index++) {
    if (value[index] !== delimiter || isEscaped(value, index)) continue;
    return [value.slice(0, index), value.slice(index + 1)];
  }

  return [value, null];
}

function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  let open = start;
  let embed = false;
  if (src[start] === "!" && src[start + 1] === "[" && src[start + 2] === "[") {
    embed = true;
    open = start + 1;
  } else if (src[start] === "[" && src[start + 1] === "[") {
    open = start;
  } else {
    return false;
  }
  if (src[open + 2] === "[") return false;
  const end = src.indexOf("]]", open + 2);
  if (end < 0 || end >= state.posMax) return false;
  const inner = src.slice(open + 2, end);
  if (!inner.trim()) return false;

  const [beforePipe, rawAlias] = splitUnescaped(inner, "|");
  const [rawTarget, rawAnchor] = splitUnescaped(beforePipe, "#");
  const target = rawTarget.trim();
  const anchor = (rawAnchor ?? "").trim();
  const alias = unescapePipe(rawAlias ?? "").trim();
  if (!silent) {
    const token = state.push("wikilink", "", 0);
    token.content = inner;
    token.markup = embed ? "![[" : "[[";
    token.meta = { target, anchor, alias, embed } satisfies WikilinkMeta;
  }
  state.pos = end + 2;

  return true;
}

function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src[start] !== "$") return false;
  const display = src[start + 1] === "$";
  const delimiter = display ? "$$" : "$";
  const contentStart = start + delimiter.length;
  if (contentStart >= state.posMax) return false;
  if (/\s/.test(src[contentStart] ?? "")) return false;

  let cursor = contentStart;
  let end = -1;
  while (cursor < state.posMax) {
    const found = src.indexOf(delimiter, cursor);
    if (found < 0 || found >= state.posMax) break;
    if (isEscaped(src, found)) {
      cursor = found + delimiter.length;
      continue;
    }
    if (found > contentStart && !/\s/.test(src[found - 1] ?? "")) {
      end = found;
      break;
    }
    cursor = found + delimiter.length;
  }
  if (end < 0) return false;
  if (silent) return true;

  const token = state.push(display ? "math_inline_display" : "math_inline", "math", 0);
  token.content = src.slice(contentStart, end);
  token.markup = delimiter;
  state.pos = end + delimiter.length;

  return true;
}

function mathBlockRule(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  const first = state.src.slice(start, state.eMarks[startLine]).trim();
  if (!first.startsWith("$$")) return false;

  let content = "";
  let nextLine = startLine + 1;
  if (first.length > 4 && first.endsWith("$$")) {
    content = first.slice(2, -2).trim();
  } else {
    const lines: string[] = [];
    const rest = first.slice(2).trim();
    if (rest) lines.push(rest);
    let closed = false;
    while (nextLine < endLine) {
      const lineStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
      const text = state.src.slice(lineStart, state.eMarks[nextLine]);
      if (text.trim().endsWith("$$")) {
        const before = text.trim().slice(0, -2).trimEnd();
        if (before) lines.push(before);
        closed = true;
        nextLine++;
        break;
      }
      lines.push(text);
      nextLine++;
    }
    if (!closed) return false;
    content = lines.join("\n");
  }
  if (silent) return true;

  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.content = content;
  token.markup = "$$";
  token.map = [startLine, nextLine];
  state.line = nextLine;

  return true;
}

let parser: MarkdownItInstance | undefined;

function createParser(): MarkdownItInstance {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    typographer: false,
  });
  md.use(footnote);
  md.use(mark);
  md.use(taskLists, { enabled: false });
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  md.inline.ruler.after("escape", "math_inline", mathInlineRule);
  md.block.ruler.before("fence", "math_block", mathBlockRule, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  return md;
}

function getParser(): MarkdownItInstance {
  parser ??= createParser();

  return parser;
}

function matchingClose(tokens: readonly Token[], openIndex: number): number {
  const token = tokens[openIndex];
  if (!token || token.nesting !== 1) return openIndex;
  const base = token.type.replace(/_open$/, "");
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index++) {
    const current = tokens[index]!;
    if (current.type === `${base}_open`) depth++;
    else if (current.type === `${base}_close`) {
      depth--;
      if (depth === 0) return index;
    }
  }

  return tokens.length - 1;
}

function inlineChildrenFromRaw(md: MarkdownItInstance, raw: string): Token[] {
  if (!raw.trim()) return [];
  const parsed = md.parseInline(raw, {});

  return parsed[0]?.children ?? [];
}

function transformCallouts(tokens: Token[], md: MarkdownItInstance): void {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type !== "blockquote_open") continue;
    const closeIndex = matchingClose(tokens, index);
    const firstParagraph = tokens[index + 1];
    const inline = tokens[index + 2];
    if (firstParagraph?.type !== "paragraph_open" || inline?.type !== "inline") continue;

    const newline = inline.content.indexOf("\n");
    const firstLine = newline < 0 ? inline.content : inline.content.slice(0, newline);
    const match = /^\[!([A-Za-z0-9_-]+)\][+-]?(?:[ \t]+(.*))?$/.exec(firstLine.trim());
    if (!match) continue;

    const meta: CalloutMeta = {
      kind: normalizeCalloutKind(match[1]!),
      titleTokens: inlineChildrenFromRaw(md, match[2]?.trim() ?? ""),
    };
    token.type = "callout_open";
    token.meta = { kind: meta.kind, titleTokens: meta.titleTokens };
    const closing = tokens[closeIndex];
    if (closing?.type === "blockquote_close") closing.type = "callout_close";

    const rest = newline < 0 ? "" : inline.content.slice(newline + 1);
    inline.content = rest;
    inline.children = inlineChildrenFromRaw(md, rest);
  }
}

function transformFootnotes(tokens: Token[]): {
  tokens: Token[];
  definitions: Map<string, Token[]>;
} {
  const definitions = new Map<string, Token[]>();
  const output: Token[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type !== "footnote_block_open") {
      output.push(token);
      continue;
    }
    const blockClose = matchingClose(tokens, index);
    for (let cursor = index + 1; cursor < blockClose; cursor++) {
      const current = tokens[cursor]!;
      if (current.type !== "footnote_open") continue;
      const close = matchingClose(tokens, cursor);
      const label = String(current.meta?.label ?? "");
      if (!label) {
        cursor = close;
        continue;
      }
      const body: Token[] = [];
      for (let inner = cursor + 1; inner < close; inner++) {
        const child = tokens[inner]!;
        if (child.type === "footnote_anchor") continue;
        body.push(child);
      }
      definitions.set(label, body);
      cursor = close;
    }
    index = blockClose;
  }

  return { tokens: output, definitions };
}

function plainInlineText(tokens: readonly Token[]): string {
  let out = "";
  for (const token of tokens) {
    if (token.children?.length) {
      out += plainInlineText(token.children);
      continue;
    }
    if (
      token.type === "text" ||
      token.type === "code_inline" ||
      token.type === "math_inline" ||
      token.type === "math_inline_display"
    ) {
      out += token.content;
    } else if (token.type === "wikilink") {
      const meta = token.meta as WikilinkMeta | null;
      if (meta) out += meta.alias || meta.target;
    } else if (token.type === "image") {
      out += token.content;
    } else if (token.type === "softbreak" || token.type === "hardbreak") {
      out += " ";
    }
  }

  return out;
}

function headingPlainText(token: Token | undefined): string {
  if (!token) return "";
  return plainInlineText(token.children ?? [])
    .replace(/\s+/g, " ")
    .trim();
}

function trailingBlockId(inline: Token | undefined): {
  id: string | null;
  changed: boolean;
} {
  if (!inline?.children?.length) return { id: null, changed: false };
  const match = /(?:^|\s)\^([A-Za-z0-9][\w-]*)\s*$/.exec(inline.content);
  if (!match) return { id: null, changed: false };
  const id = match[1]!;
  for (let index = inline.children.length - 1; index >= 0; index--) {
    const child = inline.children[index]!;
    if (child.type !== "text") continue;
    const next = child.content.replace(/\s*\^[A-Za-z0-9][\w-]*\s*$/, "");
    if (next !== child.content) {
      child.content = next;
      if (!next) inline.children.splice(index, 1);
      return { id, changed: true };
    }
  }

  return { id, changed: false };
}

/** Removes Obsidian %% comments while leaving code spans and fences intact. */
function stripObsidianComments(markdown: string): string {
  let out = "";
  let index = 0;
  let fence: { char: string; length: number } | null = null;
  let atLineStart = true;
  while (index < markdown.length) {
    if (atLineStart) {
      const lineEnd = markdown.indexOf("\n", index);
      const end = lineEnd < 0 ? markdown.length : lineEnd;
      const line = markdown.slice(index, end);
      if (fence) {
        out += line;
        const match = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
        if (match && match[1]![0] === fence.char && match[1]!.length >= fence.length) {
          fence = null;
        }
        if (lineEnd >= 0) out += "\n";
        index = lineEnd < 0 ? markdown.length : lineEnd + 1;
        atLineStart = true;
        continue;
      }
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = { char: open[1]![0]!, length: open[1]!.length };
        out += line;
        if (lineEnd >= 0) out += "\n";
        index = lineEnd < 0 ? markdown.length : lineEnd + 1;
        atLineStart = true;
        continue;
      }
    }
    if (markdown.startsWith("%%", index)) {
      const close = markdown.indexOf("%%", index + 2);
      const end = close < 0 ? markdown.length : close + 2;
      for (let cursor = index; cursor < end; cursor++) {
        out += markdown[cursor] === "\n" ? "\n" : " ";
      }
      index = end;
      atLineStart = false;
      continue;
    }
    if (markdown[index] === "\\") {
      out += markdown.slice(index, index + 2);
      atLineStart = false;
      index += 2;
      continue;
    }
    if (markdown[index] === "`") {
      let run = 1;
      while (markdown[index + run] === "`") run++;
      const marker = "`".repeat(run);
      const close = markdown.indexOf(marker, index + run);
      if (close >= 0) {
        out += markdown.slice(index, close + run);
        index = close + run;
        atLineStart = false;
        continue;
      }
    }
    out += markdown[index];
    atLineStart = markdown[index] === "\n";
    index++;
  }

  return out;
}

export function scanMarkdownAnchors(markdown: string): MarkdownAnchors {
  const md = getParser();
  const { body } = parseFrontmatter(markdown);
  const tokens = md.parse(stripObsidianComments(body), {});
  const headings: MarkdownHeading[] = [];
  const used = new Set<string>();
  const blockIds = new Set<string>();
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === "heading_open") {
      const inline = tokens[index + 1];
      const title = headingPlainText(inline?.type === "inline" ? inline : undefined);
      if (title) {
        const base = slugifyAnchor(title);
        let id = base;
        for (let suffix = 2; used.has(id); suffix++) id = `${base}-${suffix}`;
        used.add(id);
        headings.push({ title, id, level: Number(token.tag.slice(1)) || 1 });
      }
    }
    if (token.type === "inline") {
      const match = /(?:^|\s)\^([A-Za-z0-9][\w-]*)\s*$/.exec(token.content);
      if (match?.[1]) blockIds.add(match[1]);
    }
  }

  return { headings, blockIds: [...blockIds] };
}

function texToTypst(tex: string, warnings: Set<string>): string | null {
  try {
    const result = tex2typst(tex).trim();
    if (result) return result;
  } catch (cause) {
    warnings.add(
      `Could not convert math: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    return null;
  }
  warnings.add("Could not convert math: empty result");

  return null;
}

class Renderer {
  private readonly context: MarkdownImportContext;
  private readonly warnings: Set<string>;
  private readonly footnotes: Map<string, Token[]>;
  private readonly footnoteLabels = new Map<string, string>();

  constructor(
    context: MarkdownImportContext,
    warnings: Set<string>,
    footnotes: Map<string, Token[]>,
  ) {
    this.context = context;
    this.warnings = warnings;
    this.footnotes = footnotes;
  }

  renderDocument(tokens: Token[]): string {
    return this.renderBlocks(tokens, 0, tokens.length);
  }

  private renderBlocks(tokens: readonly Token[], start: number, end: number): string {
    const blocks: string[] = [];
    let index = start;
    while (index < end) {
      const token = tokens[index]!;
      if (token.nesting === 1) {
        const close = matchingClose(tokens, index);
        const rendered = this.renderContainer(tokens, index, close);
        if (rendered) blocks.push(rendered);
        index = close + 1;
        continue;
      }
      const rendered = this.renderLeaf(token);
      if (rendered) blocks.push(rendered);
      index++;
    }

    return blocks.filter(Boolean).join("\n\n");
  }

  private renderContainer(tokens: readonly Token[], open: number, close: number): string {
    const token = tokens[open]!;
    switch (token.type) {
      case "heading_open": {
        const inline = tokens[open + 1];
        const level = Math.max(1, Math.min(6, Number(token.tag.slice(1)) || 1));
        const content =
          inline?.type === "inline" ? this.renderInlineTokens(inline.children ?? []) : "";
        return content ? `${"=".repeat(level)} ${content}` : "";
      }
      case "paragraph_open": {
        const inline = tokens[open + 1];
        if (inline?.type !== "inline") return "";
        const blockId = trailingBlockId(inline);
        const content = this.renderInlineTokens(inline.children ?? []);
        if (!content) return "";
        const body = this.protectLineStart(content);
        return blockId.id ? `${body} <${blockId.id}>` : body;
      }
      case "blockquote_open":
      case "callout_open": {
        const inner = this.renderBlocks(tokens, open + 1, close).trim();
        if (token.type === "callout_open") {
          const meta = token.meta as CalloutMeta | null;
          if (!meta) return "";
          const title = meta.titleTokens.length
            ? `, title: [${this.renderInlineTokens(meta.titleTokens)}]`
            : "";
          return `#typbase.callout(kind: ${typstString(meta.kind)}${title})[${
            inner ? `\n${inner}\n` : ""
          }]`;
        }
        return inner ? `#quote(block: true)[\n${inner}\n]` : "";
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const items: string[] = [];
        let cursor = open + 1;
        while (cursor < close) {
          const child = tokens[cursor]!;
          if (child.type === "list_item_open") {
            const itemClose = matchingClose(tokens, cursor);
            const content = this.renderBlocks(tokens, cursor + 1, itemClose).trim();
            if (content) items.push(`[${content}]`);
            cursor = itemClose + 1;
            continue;
          }
          cursor++;
        }
        if (!items.length) return "";
        const fn = token.type === "ordered_list_open" ? "enum" : "list";
        return `#${fn}(\n  ${items.join(",\n  ")}\n)`;
      }
      case "table_open":
        return this.renderTable(tokens, open, close);
      default:
        return "";
    }
  }

  private renderLeaf(token: Token): string {
    switch (token.type) {
      case "inline":
        return this.protectLineStart(this.renderInlineTokens(token.children ?? []));
      case "math_block": {
        const converted = texToTypst(token.content, this.warnings);
        if (!converted) return this.renderRawBlock(token.content, "tex");
        return `$ ${converted} $`;
      }
      case "fence":
        return this.renderRawBlock(token.content, token.info.trim().split(/\s+/)[0] ?? "");
      case "code_block":
        return this.renderRawBlock(token.content, "");
      case "hr":
        return "#line(length: 100%)";
      case "html_block": {
        const text = token.content
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (text) {
          this.warnings.add("Raw HTML blocks were flattened to text.");
          return typstEscape(text);
        }
        return "";
      }
      default:
        return "";
    }
  }

  private renderTable(tokens: readonly Token[], open: number, close: number): string {
    const rows: Array<{ header: boolean; cells: string[] }> = [];
    let row: { header: boolean; cells: string[] } | null = null;
    let inHeader = false;
    for (let index = open + 1; index < close; index++) {
      const token = tokens[index]!;
      if (token.type === "thead_open") inHeader = true;
      else if (token.type === "thead_close") inHeader = false;
      else if (token.type === "tr_open") row = { header: inHeader, cells: [] };
      else if (token.type === "tr_close") {
        if (row?.cells.length) rows.push(row);
        row = null;
      } else if ((token.type === "th_open" || token.type === "td_open") && row) {
        const cellClose = matchingClose(tokens, index);
        const cellParts: string[] = [];
        for (let cell = index + 1; cell < cellClose; cell++) {
          const child = tokens[cell]!;
          if (child.type === "inline") {
            const content = this.renderInlineTokens(child.children ?? []);
            if (content) cellParts.push(content);
          }
        }
        row.cells.push(cellParts.join(" "));
        index = cellClose;
      }
    }
    if (!rows.length) return "";
    const columns = Math.max(...rows.map((entry) => entry.cells.length));
    const cells: string[] = [];
    for (const [rowIndex, entry] of rows.entries()) {
      const body = entry.cells.map((cell) => `[${cell}]`).join(", ");
      if (rowIndex === 0 && entry.header) cells.push(`table.header(${body})`);
      else cells.push(...entry.cells.map((cell) => `[${cell}]`));
    }

    return `#table(\n  columns: ${columns},\n  ${cells.join(",\n  ")}\n)`;
  }

  private renderRawBlock(content: string, language: string): string {
    const text = content.replace(/\n$/, "");
    let fence = "```";
    while (text.includes(fence)) fence += "`";
    return `${fence}${language}\n${text}\n${fence}`;
  }

  private renderInlineTokens(tokens: readonly Token[]): string {
    let out = "";
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index]!;
      if (token.nesting === 1) {
        const close = matchingClose(tokens, index);
        if (token.type === "link_open") {
          const href = String(token.attrGet("href") ?? "");
          const label = this.renderInlineTokens(tokens.slice(index + 1, close));
          out += this.renderLink(href, label);
          index = close;
          continue;
        }
        if (token.type === "strong_open") {
          out += `*${this.renderInlineTokens(tokens.slice(index + 1, close))}*`;
          index = close;
          continue;
        }
        if (token.type === "em_open") {
          out += `_${this.renderInlineTokens(tokens.slice(index + 1, close))}_`;
          index = close;
          continue;
        }
        if (token.type === "s_open") {
          out += `#strike[${this.renderInlineTokens(tokens.slice(index + 1, close))}]`;
          index = close;
          continue;
        }
        if (token.type === "mark_open") {
          out += `#highlight[${this.renderInlineTokens(tokens.slice(index + 1, close))}]`;
          index = close;
          continue;
        }
        index = close;
        continue;
      }

      switch (token.type) {
        case "text":
          out += typstEscape(token.content);
          break;
        case "softbreak":
          out += " ";
          break;
        case "hardbreak":
          out += " #linebreak() ";
          break;
        case "code_inline":
          out += this.renderInlineCode(token.content);
          break;
        case "math_inline": {
          const converted = texToTypst(token.content, this.warnings);
          out += converted ? `$${converted}$` : this.renderInlineCode(token.content);
          break;
        }
        case "math_inline_display": {
          const converted = texToTypst(token.content, this.warnings);
          out += converted ? `$ ${converted} $` : this.renderInlineCode(token.content);
          break;
        }
        case "wikilink":
          out += this.renderWikilink(token);
          break;
        case "image":
          out += this.renderImage(token);
          break;
        case "footnote_ref":
          out += this.renderFootnote(token);
          break;
        case "html_inline":
          out += this.renderHtmlInline(token);
          break;
        default:
          break;
      }
    }

    return out;
  }

  private renderInlineCode(value: string): string {
    let fence = "`";
    while (value.includes(fence)) fence += "`";
    const pad = value.startsWith("`") || value.endsWith("`") ? " " : "";

    return `${fence}${pad}${value}${pad}${fence}`;
  }

  private renderHtmlInline(token: Token): string {
    const content = token.content;
    if (/^<input\b[^>]*type=["']?checkbox["']?[^>]*>$/i.test(content)) {
      return /\bchecked\b/i.test(content) ? "[x]" : "[ ]";
    }
    if (/^<br\s*\/?>$/i.test(content)) return " #linebreak() ";
    this.warnings.add(`Raw HTML inline tag was removed: ${content.slice(0, 80)}`);

    return "";
  }

  private renderLink(href: string, label: string): string {
    const trimmed = href.trim();
    if (!trimmed) return label;
    if (trimmed.startsWith("#")) {
      const anchor = this.context.resolveCurrentAnchor(trimmed.slice(1));
      if (!anchor) {
        this.warnings.add(`Unresolved anchor link: ${trimmed}`);

        return label;
      }
      return formatPageLink(this.context.currentPageId, label, anchor);
    }
    if (/^(?:https?:|mailto:|tel:)/i.test(trimmed)) {
      return `#link(${typstString(trimmed)})[${label}]`;
    }

    const [rawPath, rawAnchor] = splitHash(trimmed);
    let path = rawPath;
    try {
      path = decodeURIComponent(rawPath);
    } catch {
      // Keep the literal path when it is not valid percent-encoding.
    }
    const target = this.context.resolvePage(path);
    if (target) {
      const anchor = rawAnchor ? target.resolveAnchor(rawAnchor) : undefined;
      if (rawAnchor && !anchor) this.warnings.add(`Unresolved heading anchor: ${trimmed}`);
      const text = this.inlineTextValue(label);
      return formatPageLink(target.id, text && text !== target.title ? label : "", anchor);
    }
    if (path.endsWith(".md") || path.endsWith(".markdown")) {
      this.warnings.add(`Unresolved internal link: ${trimmed}`);

      return label || typstEscape(path);
    }
    if (/^\/(?:blob|space)\//.test(path)) {
      const asset = this.context.resolveAsset(trimmed);
      if (asset) return `#link(${typstString(asset.reference)})[${label}]`;
    }
    this.warnings.add(`Unsupported relative link was left as text: ${trimmed}`);

    return label || typstEscape(trimmed);
  }

  private inlineTextValue(markup: string): string {
    return markup.replace(/\\/g, "").replace(/\s+/g, " ").trim();
  }

  private renderWikilink(token: Token): string {
    const meta = token.meta as WikilinkMeta | null;
    if (!meta) return "";
    const target = meta.target || "";
    if (meta.embed) {
      const asset = this.context.resolveAsset(target);
      if (asset?.mime?.startsWith("image/")) {
        const { alt, width } = parseEmbedAlt(meta.alias, target);
        return this.imageMarkup(asset.reference, alt, width);
      }
      if (asset) {
        this.warnings.add(`Unsupported embedded file: ${target}`);

        return typstEscape(meta.alias || target);
      }
      const page = target ? this.context.resolvePage(target) : null;
      if (page) {
        if (meta.anchor) {
          this.warnings.add(`Partial page embed became a link: ${target}#${meta.anchor}`);
          const anchor = page.resolveAnchor(meta.anchor);
          if (anchor) return formatPageLink(page.id, meta.alias || meta.anchor, anchor);
        }
        return formatEmbed(page.id);
      }
      this.warnings.add(`Unresolved embedded page: ${token.content}`);

      return typstEscape(meta.alias || meta.target || token.content);
    }

    if (!target) {
      const anchor = meta.anchor ? this.context.resolveCurrentAnchor(meta.anchor) : undefined;
      if (!meta.anchor) return "";
      if (!anchor) {
        this.warnings.add(`Unresolved anchor link: #${meta.anchor}`);
        return typstEscape(meta.alias || meta.anchor);
      }
      return formatPageLink(
        this.context.currentPageId,
        typstEscape(meta.alias || meta.anchor),
        anchor,
      );
    }

    const page = this.context.resolvePage(target);
    if (!page) {
      this.warnings.add(`Unresolved page link: ${token.content}`);

      return typstEscape(meta.alias || target);
    }
    let anchor: string | undefined;
    if (meta.anchor) {
      anchor = page.resolveAnchor(meta.anchor);
      if (!anchor) this.warnings.add(`Unresolved heading anchor: ${target}#${meta.anchor}`);
    }
    const alias = meta.alias
      ? typstEscape(meta.alias)
      : meta.anchor
        ? typstEscape(meta.anchor)
        : "";
    return formatPageLink(page.id, alias, anchor);
  }

  private renderImage(token: Token): string {
    const src = String(token.attrGet("src") ?? "");
    const asset = this.context.resolveAsset(src);
    const rawAlt = token.content.replace(/\\/g, "");
    const { alt, width } = parseImageAlt(rawAlt);
    if (!asset || !asset.mime?.startsWith("image/")) {
      if (asset) this.warnings.add(`Unsupported image asset: ${src}`);
      else this.warnings.add(`Missing image asset: ${src || alt}`);
      return typstEscape(alt || src);
    }
    return this.imageMarkup(asset.reference, alt, width);
  }

  private imageMarkup(reference: string, alt: string, width: string | null): string {
    const params = [
      typstString(reference),
      alt ? `alt: ${typstString(alt)}` : "",
      width ? `width: ${width}pt` : "",
    ].filter(Boolean);
    return `#image(${params.join(", ")})`;
  }

  private renderFootnote(token: Token): string {
    const label = String(token.meta?.label ?? "");
    const body = this.footnotes.get(label);
    if (!body) {
      this.warnings.add(`Missing footnote definition: ${label}`);
      return "";
    }
    const content = this.renderBlocks(body, 0, body.length).trim();
    let id = this.footnoteLabels.get(label);
    if (id) return `#footnote(<${id}>)`;
    id = `fn-${this.footnoteLabels.size + 1}`;
    this.footnoteLabels.set(label, id);
    return `#footnote[${content}] <${id}>`;
  }

  private protectLineStart(markup: string): string {
    if (/^[-+=/]\s/.test(markup)) return `\\${markup}`;
    if (/^\d+\.\s/.test(markup)) return markup.replace(/^(\d+)\./, "$1\\.");
    return markup;
  }
}

function parseImageAlt(value: string): { alt: string; width: string | null } {
  const parts = value.split("|");
  const last = parts.at(-1)?.trim() ?? "";
  if (/^\d+(?:x\d+)?$/.test(last) && parts.length > 1) {
    const width = last.split("x")[0] ?? null;
    return { alt: parts.slice(0, -1).join("|").trim(), width };
  }
  if (/^\d+(?:x\d+)?$/.test(value.trim())) return { alt: "", width: value.split("x")[0] ?? null };

  return { alt: value.trim(), width: null };
}

function parseEmbedAlt(alias: string, target: string): { alt: string; width: string | null } {
  const fallback =
    target
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.[^.]+$/, "") ?? target;
  if (!alias.trim()) return { alt: fallback, width: null };
  if (/^\d+(?:x\d+)?$/.test(alias.trim())) {
    return { alt: fallback, width: alias.trim().split("x")[0] ?? null };
  }
  const parts = alias.split("|");
  const last = parts.at(-1)?.trim() ?? "";
  if (/^\d+(?:x\d+)?$/.test(last) && parts.length > 1) {
    return {
      alt: parts.slice(0, -1).join("|").trim() || fallback,
      width: last.split("x")[0] ?? null,
    };
  }

  return { alt: alias.trim(), width: null };
}

function splitHash(value: string): [string, string | null] {
  const hash = value.indexOf("#");
  if (hash < 0) return [value, null];

  return [value.slice(0, hash), value.slice(hash + 1) || null];
}

export function markdownToTypst(
  markdown: string,
  context: MarkdownImportContext,
): MarkdownImportResult {
  const md = getParser();
  const parsed = parseFrontmatter(markdown);
  const warnings = new Set<string>();
  if (parsed.error) warnings.add(`Frontmatter could not be parsed: ${parsed.error}`);
  const tokens = md.parse(stripObsidianComments(parsed.body), {});
  transformCallouts(tokens, md);
  const footnotes = transformFootnotes(tokens);
  const renderer = new Renderer(context, warnings, footnotes.definitions);
  const source = renderer.renderDocument(footnotes.tokens).trim();
  const anchors = scanMarkdownAnchors(markdown);

  return {
    source: source ? `${source}\n` : "",
    headings: anchors.headings,
    warnings: [...warnings],
  };
}
