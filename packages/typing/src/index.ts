/**
 * Shared workspace/page types for Typbase.
 *
 * These describe the Loro doc data model as JS data. The app, the storage
 * layer, and (later) the server and public records all speak this shape.
 * The `typbase/query/*.json` files injected into the Typst world serialize
 * these same types, so a change here is a breaking change for `.typ` docs
 * that consume `#typbase.query`.
 */

import { posixBasename } from "./paths";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "./site";

/** A page in a workspace. Mirrors an entry of the workspace doc's `pages` map. */
export interface PageMeta {
  id: string;
  /** Stable virtual Typst path and import address, e.g. `pages/welcome.typ`. */
  path: string;
  title: string;
  /**
   * How the page is edited. "notebook" splits the source into `//%` cells, and
   * "document" is the plain editor. Older docs read back as "document".
   */
  kind: PageKind;
  categoryId: string | null;
  tags: string[];
  /** Alternate titles that resolve to this page. */
  aliases?: string[];
  /** Short summary for sites, previews, and records. */
  description?: string;
  /** BCP-47 language tag. Empty inherits the workspace locale. */
  lang?: string | null;
  /** Cover image URL for social cards and exports. */
  cover?: string | null;
  createdAt: number;
  updatedAt: number;
  /**
   * Manual position in the workspace. Pages without one sort after ordered
   * pages by `updatedAt`, which is how older docs read until a reorder
   * normalizes the list.
   */
  order?: number;
  pinned: boolean;
  publishedAt: number | null;
  publishUri: string | null;
}

/** File stem of a page path, without directories or `.typ`. */
export function pageStem(path: string): string {
  return posixBasename(path).replace(/\.typ$/i, "");
}

/** Top-level directories owned by the app; page paths cannot enter them. */
export const RESERVED_PAGE_ROOTS = ["state", "typbase", "blobs", "artifacts", "plugins"] as const;

/**
 * `"hello world" -> "hello-world"`, lowercase, safe for virtual paths.
 * Unicode letters and marks survive so non-English titles keep their names.
 */
export function slugify(text: string): string {
  const slug = text
    .normalize("NFC")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "untitled";
}

/** The path a page gets when created: the file name follows the title. */
export function derivedPagePath(title: string): string {
  return `pages/${slugify(title)}.typ`;
}

/** Returns the validation error for a page path, or null when it is valid. */
export function pagePathError(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return "Page path is required.";
  if (trimmed.includes("\\")) return "Use / between folders.";
  if (/\p{Cc}/u.test(trimmed)) return "Page path contains control characters.";

  const path = trimmed.normalize("NFC").replace(/^\/+|\/+$/g, "");
  const segments = path.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "Page path contains an empty or relative folder.";
  }
  if (segments.some((segment) => segment.trim() !== segment || /[<>:"|?*]/u.test(segment))) {
    return "Page path contains unsupported characters.";
  }
  if (!path.toLowerCase().endsWith(".typ") || segments.at(-1)!.length <= ".typ".length) {
    return "Page paths must end in .typ.";
  }
  if ((RESERVED_PAGE_ROOTS as readonly string[]).includes(segments[0]!.toLowerCase())) {
    return `Page paths cannot start with ${segments[0]}/; that directory belongs to the app.`;
  }

  return null;
}

/** Canonical rootless page path: POSIX separators, NFC, lowercase `.typ`. */
export function normalizePagePath(input: string): string {
  const error = pagePathError(input);
  if (error) throw new Error(error);

  const path = input
    .trim()
    .normalize("NFC")
    .replace(/^\/+|\/+$/g, "");
  return path.slice(0, -".typ".length) + ".typ";
}

/** Resolves a Typst import/include path from a page to a canonical page path. */
export function resolvePagePathRef(fromPagePath: string, specifier: string): string | null {
  const raw = specifier.trim();
  if (!raw || raw.startsWith("@") || raw.includes("\\")) return null;

  let path: string;
  if (raw.startsWith("/")) {
    path = raw.slice(1);
  } else {
    const parts = fromPagePath.normalize("NFC").split("/");
    parts.pop();
    for (const segment of raw.normalize("NFC").split("/")) {
      if (segment === "" || segment === ".") continue;
      if (segment === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else {
        parts.push(segment);
      }
    }
    path = parts.join("/");
  }

  if (!path.toLowerCase().endsWith(".typ")) return null;
  try {
    return normalizePagePath(path);
  } catch {
    return null;
  }
}

/** Minimal relative Typst path from one page to another. */
export function relativePagePathRef(fromPagePath: string, targetPath: string): string {
  const fromParts = fromPagePath.normalize("NFC").split("/");
  fromParts.pop();
  const targetParts = targetPath.normalize("NFC").split("/").filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < targetParts.length &&
    fromParts[common] === targetParts[common]
  ) {
    common += 1;
  }

  const parts = [
    ...Array.from({ length: fromParts.length - common }, () => ".."),
    ...targetParts.slice(common),
  ];
  return parts.length ? parts.join("/") : targetPath;
}

/** Rewrites one ref to a new target, preserving absolute/relative style. */
export function rewritePagePathRef(
  fromPagePath: string,
  specifier: string,
  targetPath: string,
): string {
  const trimmed = specifier.trim();
  if (trimmed.startsWith("/")) return `/${targetPath.normalize("NFC")}`;

  const relative = relativePagePathRef(fromPagePath, targetPath);
  return trimmed.startsWith("./") && !relative.startsWith("..") ? `./${relative}` : relative;
}

/** Page editing shape. */
export type PageKind = "document" | "notebook";

/** Category palette choices. */
export const CATEGORY_HUES = ["blue", "green", "yellow", "orange", "red", "violet"] as const;

export type CategoryHue = (typeof CATEGORY_HUES)[number];

export function isCategoryHue(value: unknown): value is CategoryHue {
  return typeof value === "string" && (CATEGORY_HUES as readonly string[]).includes(value);
}

/** A page category. Categories are named groups in the sidebar. */
export interface Category {
  id: string;
  name: string;
  /** Palette hue token. Unset derives a stable hue from the category id. */
  color?: CategoryHue | null;
  /** Manual group position. Unset categories keep their list order. */
  order?: number;
}

/** A workspace space owned by one account. */
export interface WorkspaceSpaceRef {
  /** `at:space/owner/at.typbase.workspace/skey` */
  uri: string;
  ownerDid: string;
  skey: string;
}

/** An invite is a space ref plus the role the owner is granting, as a UI hint. */
export interface WorkspaceInvite extends WorkspaceSpaceRef {
  role: "editor" | "viewer";
}

export type WorkspaceSpaceRole = "owner" | "editor" | "viewer";

/** One workspace in the local registry (`workspaces.json`). */
export interface WorkspaceInfo {
  id: string;
  name: string;
  icon?: string;
  accent?: string;
  createdAt: number;
  lastOpenedAt: number;
  /**
   * The remote space this workspace mirrors. Absent for a workspace created
   * on the signed-in account, where the id is also the space key.
   */
  space?: WorkspaceSpaceRef;
  /**
   * The role from the invite that joined this workspace. A UI hint only:
   * the space host's writer set decides whether an edit reaches other members.
   */
  spaceRole?: WorkspaceSpaceRole;
}

/** Typed-section metadata extracted from `#typbase.section(...)` blocks. */
export interface Section {
  /** Stable-ish id: `${kind}:${rangeStart}`. */
  id: string;
  /** Section kind, e.g. "summary", "agenda", "code". */
  kind: string;
  /** Byte range of the block content in the raw page source. */
  rangeStart: number;
  rangeEnd: number;
  /** Heading text or first words, for listing. */
  title: string;
  /** Raw Typst source of the block content. */
  text?: string;
}

/** Media a page references, keyed by the reference path in the Typst source. */
export interface AssetMeta {
  /** Content hash in the workspace's local blob store. */
  hash?: string;
  /** atproto blob CID. Absent until the asset is uploaded to a space. */
  cid?: string;
  mime: string;
  size: number;
  alt: string | null;
}

/** Per-page publish defaults (overridable per publish). */
export interface PublishSettings {
  langs: string[];
  tags: string[];
  includePdf: boolean;
}

/**
 * A configured model endpoint. The API key never lives here. It is stored in
 * device-local state keyed by `id`. Provider lists sync with the workspace,
 * keys do not.
 */
export interface AiProviderSettings {
  /** Stable id, generated when the provider is added. */
  id: string;
  /** Display name in the model picker. */
  name: string;
  kind: AiProviderKind;
  /** Base URL. Empty uses the provider's well-known host. */
  baseUrl: string;
  /** Default model id for this provider. */
  model: string;
}

export type AiProviderKind = "openai-compatible" | "anthropic" | "ollama";

/**
 * Model configuration and chat behavior for the workspace. Chat is opt-in:
 * nothing is sent anywhere until `enabled` is on. Keys live in local.json.
 */
export interface AiSettings {
  enabled: boolean;
  providers: AiProviderSettings[];
  /** Provider the composer starts on. Null follows the first entry. */
  defaultProviderId: string | null;
  /** Automatic repair turns after a reply fails to compile. 0 disables. */
  repairAttempts: number;
  /** Render the Typst reply progressively while it streams. */
  liveRender: boolean;
  /** Include the open page (or the editor selection) in the prompt context. */
  pageContext: boolean;
  /** Let the model call read-only workspace tools (search, read page). */
  tools: boolean;
}

export interface SearchSettings {
  /** Semantic search costs a model download. Off by default. */
  semantic: boolean;
  /** HuggingFace model id used for embeddings. */
  embeddingModel: string;
}

/** Which pane follows the other in split-view scroll sync. */
export type SplitScrollMode = "both" | "editor" | "preview" | "off";

/**
 * Width of the writing column. "measure" caps it at a readable line length and
 * centers it in the pane. The "full" mode uses the whole width.
 */
export type EditorContentWidth = "measure" | "full";

/** Renderer for document pages. Notebooks always use the paged SVG renderer. */
export type EditorRenderer = "html" | "svg";

/** Editor display options, synced with the workspace like the theme. */
export interface EditorSettings {
  /** Show source line numbers in the gutter. */
  lineNumbers: boolean;
  /** Wrap long lines at the column width. Off scrolls them horizontally. */
  softWrap: boolean;
  /** Leave scroll room below the last line so the cursor is not pinned to the bottom. */
  scrollPastEnd: boolean;
  /** Vim keybindings in the editor. Off leaves CodeMirror's normal bindings. */
  vim: boolean;
  /**
   * Keep one rendered block per source line. Off lets Typst fold consecutive
   * lines into paragraphs.
   */
  splitLines: boolean;
  /** Renderer for document pages. Notebooks always use SVG. */
  renderer: EditorRenderer;
  /** Follow scrolls between the editor and the rendered pane in split view. */
  splitScroll: SplitScrollMode;
  /** Cap the text column at a readable measure, or fill the pane. */
  contentWidth: EditorContentWidth;
}

export type ThemeMode = "auto" | "light" | "dark";

/**
 * Interface size preset. Scales chrome text, control heights, and icons
 * together so controls never clip their labels.
 */
export type UiSize = "small" | "default" | "large";

/** Interface density preset. Scales padding and gaps only. */
export type UiDensity = "compact" | "default" | "spacious";

/** Corner radius preset. Scales the radius tokens, but pills stay pills. */
export type UiRadius = "square" | "default" | "round";

/**
 * Editor spellcheck provider: "off", the browser's own checker ("native"), or
 * Harper's local WASM grammar checker ("harper").
 */
export type SpellcheckMode = "off" | "native" | "harper";

/**
 * Theme seed names, in display order. A theme authors these, and the resolver
 * derives soft variants, mode-dependent overlay, and on-* text from them.
 */
export const THEME_SEED_KEYS = [
  "backdrop",
  "surface",
  "surface2",
  "surface3",
  "border",
  "borderStrong",
  "text",
  "textSecondary",
  "accent",
  "ok",
  "warning",
  "danger",
  "info",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "violet",
  "code",
] as const;

export type ThemeSeedToken = (typeof THEME_SEED_KEYS)[number];

/**
 * What a theme author writes: the backdrop and surface ramps, borders, the
 * accent, status solids, the tinted hue ramp, and the code surface. Soft
 * backgrounds, overlay, and on-* text colors are derived, so themes cannot
 * drift apart on those.
 */
export type ThemeSeeds = Record<ThemeSeedToken, string>;

/**
 * Resolved palette token names, in display order. The custom palette editor
 * edits these. The chrome reads them as `--color-*` and the Typst renderer
 * mirrors the ones that are not chrome-only (see `THEME_COLOR_KEYS`).
 * `backdrop` and `overlay` stay in the chrome.
 */
export const THEME_PALETTE_TOKEN_KEYS = [
  "backdrop",
  "surface",
  "surface2",
  "surface3",
  "border",
  "borderStrong",
  "text",
  "textSecondary",
  "accent",
  "accentSoft",
  "ok",
  "okSoft",
  "warning",
  "warningSoft",
  "danger",
  "dangerSoft",
  "info",
  "infoSoft",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "violet",
  "code",
  "overlay",
] as const;

export type ThemePaletteToken = (typeof THEME_PALETTE_TOKEN_KEYS)[number];

/**
 * A theme palette as token -> CSS color. The renderer palette is derived
 * from these, so a custom theme only needs the same tokens the app chrome
 * uses. Values are CSS color strings.
 */
export type ThemePaletteTokens = Record<ThemePaletteToken, string>;

/** A custom theme has a complete palette for each mode. */
export interface CustomThemePalettes {
  light: ThemePaletteTokens;
  dark: ThemePaletteTokens;
}

/** How a published skin came into the workspace. */
export interface ThemeProvenance {
  /** Listing URI, e.g. `at://did/at.typbase.theme/nord`. */
  source: string | null;
  version: string | null;
  schema: string | null;
  /** Original listing when this skin was imported or applied as a fork. */
  forkedFrom: string | null;
  /** True after the local skin diverges from the applied release. */
  modified: boolean;
}

export const DEFAULT_THEME_PROVENANCE: ThemeProvenance = {
  source: null,
  version: null,
  schema: null,
  forkedFrom: null,
  modified: false,
};

/** Backdrop pattern ids. `none` leaves the flat backdrop color. */
export const BACKDROP_PATTERNS = ["none", "grain", "dots", "grid", "hatch", "contour"] as const;

export type BackdropPattern = (typeof BACKDROP_PATTERNS)[number];

/** Backdrop pattern strength presets. */
export const BACKDROP_INTENSITIES = ["subtle", "medium", "strong"] as const;

export type BackdropIntensity = (typeof BACKDROP_INTENSITIES)[number];

/** Desktop backdrop texture painted behind the app panels. */
export interface BackdropSettings {
  pattern: BackdropPattern;
  intensity: BackdropIntensity;
}

export const DEFAULT_BACKDROP: BackdropSettings = {
  pattern: "none",
  intensity: "medium",
};

export function isBackdropPattern(value: unknown): value is BackdropPattern {
  return typeof value === "string" && (BACKDROP_PATTERNS as readonly string[]).includes(value);
}

export function isBackdropIntensity(value: unknown): value is BackdropIntensity {
  return typeof value === "string" && (BACKDROP_INTENSITIES as readonly string[]).includes(value);
}

/** Workspace settings stored in the workspace doc's `settings` map. */
/** A Typst package installed in the workspace, synced with the settings. */
export interface InstalledPackage {
  namespace: string;
  name: string;
  version: string;
}

/**
 * A lint the user silenced with "Ignore". Harper's context hash is a u64, so
 * it does not fit a JS number, so `hash` stores the exact decimal digits.
 */
export interface IgnoredSpellcheckLint {
  hash: string;
  /** Lint kind ("Repetition", "Grammar", ...), for the settings list. */
  kind: string;
  /** Harper's message for the lint, for the settings list. */
  message: string;
  /** The flagged text, for the settings list. */
  text: string;
}

export interface WorkspaceSettings {
  name: string;
  /** Material Symbols glyph name. Empty means the default workspace icon. */
  icon?: string;
  /** Cached accent from the resolved theme, synced for the workspace switcher. */
  accent?: string;
  /** Page id shown when the app opens, and the page that "Home" points to. */
  homePageId: string | null;
  /**
   * Typst source for newly created daily notes. Plain Typst: the prelude's
   * `note` provides the note's title, date, and daily neighbors at
   * compile time, so nothing is substituted when the note is created.
   */
  dailyNoteTemplate: string;
  /**
   * User prelude appended after the generated one on every compile (editor,
   * previews, published pages). This is the escape hatch for custom styling
   * and views written in Typst. Theme/fonts stay in their own settings.
   */
  pagePrelude: string;
  /**
   * Apply Typbase's heading, link, quote, shape, math, and code-block rules.
   * Off keeps the workspace theme, fonts, and syntax highlighting, and leaves
   * element styling to `pagePrelude`.
   */
  documentStyle: boolean;
  /** UI language and date formatting locale. "auto" follows the browser. */
  locale: string;
  font: string;
  mathFont: string | null;
  codeFont: string | null;
  /**
   * Body text size in pt. One app pt renders as one screen px (the editor
   * shows 16px source text, so the default 16pt matches it).
   */
  textSize: number;
  /** Editor spellcheck provider. Synced with the workspace like fonts. */
  spellcheck: SpellcheckMode;
  /**
   * Harper's user dictionary: words the checker should not flag. Synced with
   * the workspace. The browser's own checker keeps a separate dictionary and
   * ignores this list.
   */
  spellcheckWords: string[];
  /**
   * Lints silenced with "Ignore". Harper hashes the lint plus a couple of
   * neighboring tokens, so editing around one can bring it back.
   */
  spellcheckIgnoredLints: IgnoredSpellcheckLint[];
  /** Theme mode. "auto" follows the OS preference. Synced like everything else. */
  theme: ThemeMode;
  /** Named theme from the registry ("default", "catppuccin", "custom", ...). */
  themeName: string;
  /** Complete light and dark palettes for the "custom" theme. */
  themeCustom: CustomThemePalettes | null;
  /** Provenance for a skin applied from a published theme. */
  themeProvenance: ThemeProvenance;
  /** Interface sizing, synced with the workspace like the theme. */
  uiSize: UiSize;
  uiDensity: UiDensity;
  uiRadius: UiRadius;
  /** Desktop backdrop texture. */
  backdrop: BackdropSettings;
  /**
   * Universe packages the workspace depends on. The spec list syncs with the
   * workspace. The tarballs stay in a device-local cache and are re-fetched
   * on demand.
   */
  installedPackages: InstalledPackage[];
  publish: PublishSettings;
  /** Public website built from this workspace. */
  site: SiteSettings;
  /**
   * Random suffix for the live relay room. Members receive it with the
   * workspace doc, so a pasted invite URI alone cannot join the room.
   */
  relayKey?: string;
  ai: AiSettings;
  search: SearchSettings;
  editor: EditorSettings;
  graph: GraphSettings;
  /** Typographic features the engine turns on for every compile. */
  typography: TypographySettings;
  /**
   * Fonts uploaded into the workspace. The family list syncs with the workspace
   * and the bytes ride the space as blobs, so a font added on one device is
   * available on the others.
   */
  customFonts: CustomFont[];
}

export interface TypographySettings {
  /** Standard ligatures, the `liga` and `clig` features. */
  ligatures: boolean;
  /** Pair kerning, the `kern` feature. */
  kerning: boolean;
}

export interface CustomFont {
  /**
   * The family Typst resolves, read from the file's own name table rather than
   * typed by the user, so a selection always matches an installed face.
   */
  family: string;
  /**
   * Blob hashes of the uploaded files, one per face. The engine reads each
   * file's own weight and style, so the app never has to classify them.
   */
  hashes: string[];
}

/** Product names every workspace dictionary starts with. */
export const DEFAULT_SPELLCHECK_WORDS = ["Typbase"];

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  name: "My workspace",
  homePageId: null,
  dailyNoteTemplate: [
    "= #note.title",
    "",
    "Previous: #typbase.page-link(note.previous)",
    "",
    "Next: #typbase.page-link(note.next)",
    "",
  ].join("\n"),
  pagePrelude: "",
  documentStyle: true,
  locale: "auto",
  font: "Iosevka Concrete Text",
  mathFont: "Concrete Math",
  codeFont: "Iosevka Concrete Code",
  textSize: 16,
  typography: {
    ligatures: true,
    kerning: true,
  },
  customFonts: [],
  spellcheck: "off",
  spellcheckWords: [...DEFAULT_SPELLCHECK_WORDS],
  spellcheckIgnoredLints: [],
  theme: "auto",
  themeName: "default",
  themeCustom: null,
  themeProvenance: DEFAULT_THEME_PROVENANCE,
  uiSize: "default",
  uiDensity: "default",
  uiRadius: "default",
  backdrop: DEFAULT_BACKDROP,
  installedPackages: [],
  publish: {
    langs: ["en"],
    tags: [],
    includePdf: false,
  },
  site: DEFAULT_SITE_SETTINGS,
  ai: {
    enabled: false,
    providers: [
      {
        id: "ollama",
        name: "Ollama",
        kind: "ollama",
        baseUrl: "http://localhost:11434",
        model: "qwen2.5:7b",
      },
    ],
    defaultProviderId: "ollama",
    repairAttempts: 2,
    liveRender: true,
    pageContext: true,
    tools: true,
  },
  search: {
    semantic: false,
    embeddingModel: "Xenova/bge-small-en-v1.5",
  },
  editor: {
    lineNumbers: false,
    softWrap: true,
    scrollPastEnd: false,
    vim: false,
    splitLines: true,
    renderer: "html",
    splitScroll: "both",
    contentWidth: "measure",
  },
  graph: {
    local: false,
    localDepth: 1,
    showOrphans: true,
    groupBy: "none",
    categoryId: null,
    tag: null,
    labels: "auto",
  },
};

/*
 * Shapes served at `typbase/query/<kind>.json`. These are what Typst code
 * receives from `#typbase.query`, so keep field names stable.
 */

/** `typbase/query/config.json` */
export interface QueryConfig {
  name: string;
  homePageId: string | null;
  /** Effective text family. */
  textFont: string;
  /** Effective code family, falling back to the text font. */
  codeFont: string;
  /** Effective math family, falling back to the text font. */
  mathFont: string;
}

/** A page query result: stored metadata plus its derived file stem. */
export type QueryPage = PageMeta & { stem: string };

/** `typbase/query/pages.json` (optionally filtered by id, category, tag, or language). */
export type QueryPages = QueryPage[];

/** `typbase/query/categories.json` */
export type QueryCategories = Category[];

/** `typbase/query/daily.json` (optionally filtered by month, date, or tag). */
export type QueryDaily = QueryPage[];

/** `typbase/query/content/<id-or-date>.json` */
export type QueryContent = QueryPage & { text: string };

/** Graph view display settings. Synced with the workspace like the theme. */
export interface GraphSettings {
  /** Restrict the graph to the open page's neighborhood. */
  local: boolean;
  /** Neighborhood radius in link hops when `local`. */
  localDepth: number;
  /** Keep pages with no visible links. */
  showOrphans: boolean;
  /** Arrange connected nodes into category clusters. */
  groupBy: "none" | "category";
  /** Only pages in this category. Null shows every category. */
  categoryId: string | null;
  /** Only pages with this tag. Null shows every tag. */
  tag: string | null;
  /** When node labels render. Hovered and selected nodes always label. */
  labels: "auto" | "always" | "never";
}

export {
  APP_PATH,
  NATIVE_OAUTH_METADATA_PATH,
  NATIVE_OAUTH_REDIRECT_URI,
  OAUTH_CLIENT_NAME,
  OAUTH_METADATA_PATH,
  OAUTH_REDIRECT_PATH,
  OAUTH_SCOPES,
} from "./atproto";
export * from "./chat";
export * from "./plugins";
export * from "./site";

/** Kinds `#typbase.query` supports. */
export type QueryKind =
  | "config"
  | "pages"
  | "categories"
  | "daily"
  | "backlinks"
  | "sections"
  | "content"
  | "plugin-data";

export interface ParsedQuery {
  kind: QueryKind;
  /** Filter name, e.g. `by-category`. */
  filterName: string | null;
  /** Filter value matched by its name, e.g. the category id. */
  filterValue: string | null;
}

/**
 * Parse a `typbase/query/...` request path into a query description. Filters
 * are `<name>/<value>` pairs, e.g. `typbase/query/pages/by-category/work.json`.
 * Filter values are percent-encoded by the stdlib query function.
 */
export function parseQueryPath(path: string): ParsedQuery | null {
  const match = /^typbase\/query\/([a-z-]+)(?:\/([^/]+)(?:\/([^/]+))?)?\.json$/.exec(path);
  if (!match) return null;

  const kind = match[1] as QueryKind;
  if (
    ![
      "config",
      "pages",
      "categories",
      "daily",
      "backlinks",
      "sections",
      "content",
      "plugin-data",
    ].includes(kind)
  ) {
    return null;
  }

  return {
    kind,
    filterName: match[2] ? decodeQuerySegment(match[2]) : null,
    filterValue: match[3] ? decodeQuerySegment(match[3]) : null,
  };
}

function decodeQuerySegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export * from "./callouts";
export * from "./card";
export * from "./lichen";
export * from "./pageLinks";
export * from "./paths";
export * from "./wikilinks";
