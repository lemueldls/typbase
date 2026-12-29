import type { WorkspaceStore } from "@typbase/storage";
import type { PageMeta } from "@typbase/typing";

import { hashBytes, mimeExtension, sniffMime } from "@typbase/storage";
import { splitPageTarget } from "@typbase/typing";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

import { sanitizeDomTree } from "~/lib/plugins/sanitize";

/** HTML to markdown for exports. */
export type MarkdownDialect = "gfm" | "obsidian" | "lichen";

/** One page a markdown export can link to. */
export interface MarkdownPageRef {
  id: string;
  title: string;
  path: string;
  /** File stem without `.md`. */
  stem: string;
  /** Wikilink target, when it differs from the file stem. */
  linkTarget?: string;
  /** True when this export writes the page. */
  exported: boolean;
}

export type MarkdownAssetMode = "attachments" | "placeholder";

export interface MarkdownExportOptions {
  dialect: MarkdownDialect;
  page: Pick<
    PageMeta,
    "id" | "title" | "path" | "tags" | "aliases" | "description" | "lang" | "cover"
  >;
  pages: readonly MarkdownPageRef[];
  store: Pick<WorkspaceStore, "getBlob">;
  /** Write a YAML frontmatter block. Defaults to true outside GFM. */
  frontmatter?: boolean;
  /** Keep sanitized HTML/SVG for blocks markdown cannot represent. */
  embedHtml?: boolean;
  /** Attachment paths are written by default; placeholder keeps them for a sink. */
  assetMode?: MarkdownAssetMode;
}

export interface MarkdownExportResult {
  markdown: string;
  /** Attachment path -> bytes. Paths are bundle-relative. */
  assets: Map<string, Uint8Array>;
  warnings: string[];
}

const ASSET_PLACEHOLDER = "typbase-asset://";
const ASSET_PLACEHOLDER_RE = /typbase-asset:\/\/([A-Za-z0-9._/-]+)/g;

/** Swaps placeholder asset URLs for final URLs after upload. */
export function resolveAssetPlaceholders(
  markdown: string,
  urls: ReadonlyMap<string, string>,
): { markdown: string; missing: string[] } {
  const missing = new Set<string>();
  const output = markdown.replace(ASSET_PLACEHOLDER_RE, (match, path: string) => {
    const url = urls.get(path);
    if (!url) {
      missing.add(path);

      return match;
    }

    return url;
  });

  return { markdown: output, missing: [...missing] };
}

const SVG_BLOCK = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const IMG_TAG = /<img\b[^>]*>/gi;
const ANCHOR_TAG = /<a\b[^>]*>/gi;
const HEADING = /<(\/?)h([1-6])\b([^>]*)>/gi;
const DATA_URI = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i;
const BLOB_REFERENCE = /(?:^|\/)typbase\/blob\/([0-9a-f]{16,64})(?:\.[a-z0-9]+)?/i;
const TITLE_HEADING = /^\s*<h1\b[^>]*>([\s\S]*?)<\/h1>\s*/i;

/** File stem from a title, falling back to the page path. */
export function markdownStem(title: string, path: string): string {
  const fromPath =
    path
      .split("/")
      .pop()
      ?.replace(/\.typ$/i, "") ?? "";

  return slug(title) || slug(fromPath) || "page";
}

/**
 * Unique file stems for a set of pages. Selected pages win collisions so
 * links in a partial export point at the files that exist.
 */
export function allocateMarkdownStems(
  pages: readonly Pick<PageMeta, "id" | "title" | "path">[],
  selected: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const used = new Set<string>(["readme"]);
  const stems = new Map<string, string>();
  const ordered = [...pages].sort((a, b) => {
    const selectedA = selected.has(a.id) ? 0 : 1;
    const selectedB = selected.has(b.id) ? 0 : 1;

    return selectedA - selectedB || a.path.localeCompare(b.path);
  });

  for (const page of ordered) {
    const base = markdownStem(page.title, page.path);
    let stem = base;
    for (let suffix = 2; used.has(stem.toLowerCase()); suffix++) {
      stem = `${base}-${suffix}`;
    }
    used.add(stem.toLowerCase());
    stems.set(page.id, stem);
  }

  return stems;
}

/**
 * Lowers the full HTML export to markdown. The engine's HTML output is the
 * semantic render, not the editor's ranged frame items. Frame fallbacks cannot
 * become markdown, so they are dropped with a warning.
 */
export async function htmlToMarkdown(
  html: string,
  options: MarkdownExportOptions,
): Promise<MarkdownExportResult> {
  const warnings = new Set<string>();
  const pages = new Map(options.pages.map((page) => [page.id, page]));
  let body = extractBody(html);
  const embedHtml = (options.embedHtml ?? false) && options.dialect !== "lichen";
  if (options.embedHtml && options.dialect === "lichen") {
    warnings.add("Lichen disables raw HTML, so embedded HTML was skipped.");
  }

  const frames = body.match(SVG_BLOCK)?.length ?? 0;
  if (frames && !embedHtml) {
    warnings.add(`${frames} framed block(s) were omitted because markdown has no equivalent.`);
    body = body.replace(SVG_BLOCK, "");
  }
  if (!embedHtml && /<(?:td|th)\b[^>]*\b(?:colspan|rowspan)\s*=/i.test(body)) {
    warnings.add("A table with merged cells was flattened because markdown has no colspan.");
  }

  body = body.replace(COMMENT, "");
  body = shiftHeadings(body);
  if (options.dialect !== "gfm") body = stripTitleHeading(body, options.page.title);

  const prepared = await rewriteAssets(
    body,
    options.store,
    warnings,
    options.assetMode ?? "attachments",
  );
  const headingTitles = headingTitlesByAnchor(body);
  const service = await createConverter(
    body,
    pages,
    options.dialect,
    warnings,
    embedHtml,
    headingTitles,
  );
  const markdown = service.turndown(prepared.html);
  const withTitle = addTitle(markdown, options);
  const withFrontmatter = addFrontmatter(withTitle, options);

  return {
    markdown: normalizeMarkdown(withFrontmatter),
    assets: prepared.assets,
    warnings: [...warnings],
  };
}

async function createConverter(
  html: string,
  pages: Map<string, MarkdownPageRef>,
  dialect: MarkdownDialect,
  warnings: Set<string>,
  embedHtml: boolean,
  headingTitles: ReadonlyMap<string, string>,
): Promise<TurndownService> {
  let convertMath: ((mathml: string) => string) | undefined;
  if (/<math\b/i.test(html)) {
    try {
      const { MathMLToLaTeX } = await import("mathml-to-latex");
      convertMath = (mathml) => MathMLToLaTeX.convert(mathml);
    } catch (cause) {
      warnings.add(`Math support could not load: ${message(cause)}`);
    }
  }

  const service = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "*",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });
  service.use(gfm);

  service.addRule("math", {
    filter: (node) => node.nodeName.toLowerCase() === "math",
    replacement: (_content, node) =>
      mathToMarkdown(
        node,
        convertMath,
        warnings,
        embedHtml ? () => embeddedHtml(node, pages, dialect, warnings) : undefined,
      ),
  });

  service.addRule("positionedMath", {
    filter: (node) => node.nodeType === 1 && node.classList.contains("tb-math"),
    replacement: (_content, node) => {
      const math = node.querySelector(".tb-math-mathml math") ?? node.querySelector("math");
      if (math) {
        return mathToMarkdown(
          math,
          convertMath,
          warnings,
          embedHtml ? () => embeddedHtml(math, pages, dialect, warnings) : undefined,
        );
      }

      const alt = node.getAttribute("aria-label")?.trim();
      if (alt) return alt;

      warnings.add("An equation had no MathML or accessible label.");
      const text = (node.textContent ?? "").trim();

      return text ? `\`${text}\`` : "";
    },
  });

  service.addRule("callout", {
    filter: (node) =>
      node.nodeType === 1 &&
      (node.classList.contains("callout") || node.hasAttribute("data-callout")),
    replacement: (_content, node) => calloutToMarkdown(node, service, dialect, warnings),
  });

  if (embedHtml) {
    service.addRule("embeddedSvg", {
      filter: (node) => node.nodeName.toLowerCase() === "svg",
      replacement: (_content, node) => `\n\n${embeddedHtml(node, pages, dialect, warnings)}\n\n`,
    });
    service.addRule("embeddedTable", {
      filter: (node) =>
        node.nodeName === "TABLE" && Boolean(node.querySelector("[colspan], [rowspan]")),
      replacement: (_content, node) => `\n\n${embeddedHtml(node, pages, dialect, warnings)}\n\n`,
    });
  }

  service.addRule("pageLink", {
    filter: (node) =>
      node.nodeName === "A" && (node.getAttribute("href") ?? "").startsWith("typbase://page/"),
    replacement: (content, node) => {
      const href = node.getAttribute("href") ?? "";
      const parsed = splitPageTarget(href.slice("typbase://page/".length));
      const id = parsed.pageId;
      const target = pages.get(id);
      const text = (node.textContent ?? "").trim() || target?.title || id;
      if (!target) {
        warnings.add(`A link to ${id} was removed because the page is not in this export.`);

        return content || text;
      }

      if (dialect === "gfm") {
        if (!target.exported) {
          warnings.add(
            `A link to “${target.title}” was removed because that page has no markdown file in this export.`,
          );

          return content || text;
        }

        const fragment = parsed.anchor ? `#${parsed.anchor}` : "";
        return `[${escapeLinkText(text)}](<${target.stem}.md${fragment}>)`;
      }

      const heading = parsed.anchor ? (headingTitles.get(parsed.anchor) ?? parsed.anchor) : "";
      const fragment = heading ? `#${heading}` : "";
      if (dialect === "lichen" && !target.linkTarget) {
        warnings.add(
          `A link to “${target.title}” was removed because that page is not in this export.`,
        );

        return content || text;
      }
      const linkTarget = target.linkTarget ?? target.stem;
      const alias =
        normalizeText(text) === normalizeText(target.title) ? "" : `|${wikilinkAlias(text)}`;

      return `[[${linkTarget}${fragment}${alias}]]`;
    },
  });

  service.addRule("pluginLink", {
    filter: (node) =>
      node.nodeName === "A" && (node.getAttribute("href") ?? "").startsWith("typbase://plugin/"),
    replacement: (content, node) => {
      warnings.add("A link to a plugin surface was removed because it has no markdown target.");

      return content || (node.textContent ?? "").trim();
    },
  });

  return service;
}

function mathToMarkdown(
  node: Element,
  convertMath: ((mathml: string) => string) | undefined,
  warnings: Set<string>,
  htmlFallback?: () => string,
): string {
  const mathml = node.outerHTML;
  const display =
    node.getAttribute("display") === "block" ||
    node.getAttribute("mode") === "block" ||
    node.getAttribute("block") === "true";
  try {
    const tex = convertMath?.(mathml).trim();
    if (!tex) throw new Error("empty conversion");

    return display ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`;
  } catch (cause) {
    warnings.add(`An equation could not be converted: ${message(cause)}`);
    if (htmlFallback) return `\n\n${htmlFallback()}\n\n`;

    const text = (node.textContent ?? "").trim();

    return text ? `\`${text}\`` : "";
  }
}

const GITHUB_ALERTS: Record<string, string> = {
  note: "NOTE",
  info: "NOTE",
  tip: "TIP",
  hint: "TIP",
  success: "TIP",
  check: "TIP",
  done: "TIP",
  important: "IMPORTANT",
  abstract: "IMPORTANT",
  summary: "IMPORTANT",
  tldr: "IMPORTANT",
  warning: "WARNING",
  caution: "WARNING",
  danger: "CAUTION",
  error: "CAUTION",
  bug: "CAUTION",
  failure: "CAUTION",
  fail: "CAUTION",
  missing: "CAUTION",
};

function calloutToMarkdown(
  node: Element,
  service: TurndownService,
  dialect: MarkdownDialect,
  warnings: Set<string>,
): string {
  const kind = calloutKind(node);
  const title = (node.querySelector(".callout-title")?.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const clone = node.cloneNode(true) as Element;
  for (const heading of Array.from(clone.querySelectorAll(".callout-title, .callout-fold"))) {
    heading.remove();
  }
  const body = service.turndown(clone.innerHTML).trim();
  const lines: string[] = [];

  if (dialect === "gfm") {
    const alert = GITHUB_ALERTS[kind];
    if (alert) {
      lines.push(`> [!${alert}]`);
      if (title) lines.push(`> **${title}**`);
    } else {
      warnings.add(
        `Callout kind “${kind}” is not a GitHub alert and was exported as a blockquote.`,
      );
      const label = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
      lines.push(`> **${label}${title ? `: ${title}` : ""}**`);
    }
  } else {
    lines.push(`> [!${kind}]${title ? ` ${title}` : ""}`);
  }

  if (body) lines.push(...quoteLines(body));

  return `\n\n${lines.join("\n")}\n\n`;
}

function calloutKind(node: Element): string {
  const data = node.getAttribute("data-callout");
  if (data?.trim()) return normalizeCalloutKind(data);

  for (const name of (node.getAttribute("class") ?? "").split(/\s+/)) {
    if (name.startsWith("callout-")) return normalizeCalloutKind(name.slice("callout-".length));
  }

  return "note";
}

function normalizeCalloutKind(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "note"
  );
}

function quoteLines(body: string): string[] {
  return body.split("\n").map((line) => (line.trim() === "" ? ">" : `> ${line}`));
}

function embeddedHtml(
  node: Element,
  pages: Map<string, MarkdownPageRef>,
  dialect: MarkdownDialect,
  warnings: Set<string>,
): string {
  if (dialect === "gfm") {
    warnings.add("GitHub sanitizes embedded HTML and may drop classes, styles, or SVG.");
  }
  const clone = node.cloneNode(true) as Element;
  rewriteEmbeddedLinks(clone, pages, dialect, warnings);
  sanitizeDomTree(clone, { allowRelativeUrls: true });

  return clone.outerHTML;
}

function rewriteEmbeddedLinks(
  root: Element,
  pages: Map<string, MarkdownPageRef>,
  dialect: MarkdownDialect,
  warnings: Set<string>,
): void {
  for (const anchor of Array.from(root.querySelectorAll("a"))) {
    const href = anchor.getAttribute("href") ?? "";
    if (href.startsWith("typbase://plugin/")) {
      warnings.add("A link to a plugin surface was removed because it has no markdown target.");
      anchor.replaceWith(...Array.from(anchor.childNodes));
      continue;
    }
    if (!href.startsWith("typbase://page/")) continue;

    const parsed = splitPageTarget(href.slice("typbase://page/".length));
    const id = parsed.pageId;
    const target = pages.get(id);
    if (!target || (dialect === "gfm" && !target.exported)) {
      warnings.add(
        target
          ? `A link to “${target.title}” was removed because that page has no markdown file in this export.`
          : `A link to ${id} was removed because the page is not in this export.`,
      );
      anchor.replaceWith(...Array.from(anchor.childNodes));
      continue;
    }

    const fragment = parsed.anchor ? `#${parsed.anchor}` : "";
    anchor.setAttribute("href", `${target.stem}.md${fragment}`);
  }
}

function headingTitlesByAnchor(html: string): Map<string, string> {
  const titles = new Map<string, string>();
  for (const match of html.matchAll(/<h[1-6]\b([^>]*)>([\s\S]*?)<\/h[1-6]>/gi)) {
    const id = /\bid=["']([^"']+)["']/i.exec(match[1] ?? "")?.[1];
    const title = (match[2] ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
    if (id && title && !titles.has(id)) titles.set(id, title);
  }

  return titles;
}

function extractBody(html: string): string {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  if (body?.[1] !== undefined) return body[1];

  return html.replace(/<!doctype[^>]*>/i, "").replace(/<head[\s\S]*?<\/head>/i, "");
}

/** Typst's HTML export shifts headings down one so a template can own h1. */
function shiftHeadings(html: string): string {
  return html.replace(HEADING, (_match, close: string, level: string, attrs: string) => {
    const next = Math.max(1, Number(level) - 1);

    return `<${close}h${next}${attrs}>`;
  });
}

function stripTitleHeading(html: string, title: string): string {
  const match = TITLE_HEADING.exec(html);
  if (!match) return html;
  if (normalizeText(htmlText(match[1] ?? "")) !== normalizeText(title)) return html;

  return html.slice(match[0].length);
}

function addTitle(markdown: string, options: MarkdownExportOptions): string {
  if (options.dialect !== "gfm") return markdown;
  if (/^\s*#\s+/.test(markdown)) return markdown;

  return `# ${escapeHeading(options.page.title)}\n\n${markdown}`;
}

function addFrontmatter(markdown: string, options: MarkdownExportOptions): string {
  const enabled = options.frontmatter ?? options.dialect !== "gfm";
  if (!enabled) return markdown;

  const fields = [`title: ${JSON.stringify(options.page.title)}`];
  const description = options.page.description?.trim();
  if (description) fields.push(`description: ${JSON.stringify(description)}`);
  if (options.page.tags.length) {
    fields.push(`tags: ${JSON.stringify(options.page.tags)}`);
  }
  if (options.page.aliases?.length) {
    fields.push(`aliases: ${JSON.stringify(options.page.aliases)}`);
  }
  const lang = options.page.lang?.trim();
  if (lang) fields.push(`lang: ${JSON.stringify(lang)}`);
  const cover = options.page.cover?.trim();
  if (cover) fields.push(`cover: ${JSON.stringify(cover)}`);

  return `---\n${fields.join("\n")}\n---\n\n${markdown}`;
}

function normalizeMarkdown(markdown: string): string {
  return `${markdown.trim()}\n`;
}

interface PreparedAssets {
  html: string;
  assets: Map<string, Uint8Array>;
}

async function rewriteAssets(
  html: string,
  store: Pick<WorkspaceStore, "getBlob">,
  warnings: Set<string>,
  assetMode: MarkdownAssetMode,
): Promise<PreparedAssets> {
  const sources = new Set<string>();
  for (const tag of html.matchAll(IMG_TAG)) sources.add(attribute(tag[0], "src") ?? "");
  for (const tag of html.matchAll(ANCHOR_TAG)) {
    const href = attribute(tag[0], "href");
    if (href?.includes("typbase/blob/")) sources.add(href);
  }

  const assets = new Map<string, Uint8Array>();
  const paths = new Map<string, string>();
  for (const source of sources) {
    if (!source) continue;
    const path = await assetPath(source, store, assets, warnings, assetMode);
    if (path) paths.set(source, path);
  }

  let body = html.replace(IMG_TAG, (tag) => replaceAttribute(tag, "src", paths));
  body = body.replace(ANCHOR_TAG, (tag) => replaceAttribute(tag, "href", paths));

  return { html: body, assets };
}

async function assetPath(
  source: string,
  store: Pick<WorkspaceStore, "getBlob">,
  assets: Map<string, Uint8Array>,
  warnings: Set<string>,
  assetMode: MarkdownAssetMode,
): Promise<string | null> {
  if (/^https?:\/\//i.test(source)) return null;

  let bytes: Uint8Array | null = null;
  let declared = "";
  const data = DATA_URI.exec(source);
  if (data) {
    declared = data[1] ?? "";
    try {
      const payload = data[3] ?? "";
      bytes = data[2]
        ? Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
        : new TextEncoder().encode(decodeURIComponent(payload));
    } catch {
      warnings.add("An embedded image could not be decoded.");
    }
  } else {
    const blob = BLOB_REFERENCE.exec(source);
    if (blob?.[1]) {
      const hash = blob[1].toLowerCase();
      bytes = await store.getBlob(hash);
      if (!bytes) warnings.add(`An attachment is missing from this device (${hash.slice(0, 12)}).`);
    }
  }

  if (!bytes) {
    if (!data && !source.startsWith("data:") && !source.startsWith("/typbase/blob/")) {
      warnings.add(`An attachment was left as-is because it is not local: ${source}`);
    }

    return null;
  }

  const hash = await hashBytes(bytes);
  const mime = declared || sniffMime(bytes);
  const name = `attachments/${hash.slice(0, 16)}.${mimeExtension(mime)}`;
  if (!assets.has(name)) assets.set(name, bytes);

  return assetMode === "placeholder" ? `${ASSET_PLACEHOLDER}${name}` : name;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  if (!match) return null;

  return decodeEntities(match[2] ?? match[3] ?? "");
}

function replaceAttribute(tag: string, name: string, paths: Map<string, string>): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  if (!match) return tag;
  const value = decodeEntities(match[2] ?? match[3] ?? "");
  const next = paths.get(value);
  if (!next) return tag;

  return `${tag.slice(0, match.index)} ${name}="${next}"${tag.slice(match.index + match[0].length)}`;
}

function htmlText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(value: string): string {
  return decodeEntities(value).replace(/\s+/g, " ").trim();
}

function escapeHeading(value: string): string {
  return (
    value
      .replace(/^#+\s*/, "")
      .replace(/\n/g, " ")
      .trim() || "Untitled"
  );
}

function escapeLinkText(value: string): string {
  return value.replace(/[\\[\]]/g, "\\$&").replace(/\n/g, " ");
}

function wikilinkAlias(value: string): string {
  return value.replace(/[|\]]/g, "").replace(/\n/g, " ").trim();
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const numeric = lower.startsWith("#x")
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);

    return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : match;
  });
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}
