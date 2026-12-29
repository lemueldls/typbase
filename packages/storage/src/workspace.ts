import type {
  AssetMeta,
  Category,
  CategoryHue,
  ChatMessage,
  ChatThread,
  PageKind,
  PageMeta,
  LichenAccountBinding,
  LichenPageBinding,
  LichenWikiTarget,
  PluginInstall,
  PluginInstance,
  PluginPatchOp,
  PluginRecord,
  PluginState,
  Section,
  WorkspaceSettings,
} from "@typbase/typing";
import type { LoroDoc, LoroEventBatch, LoroMap, UndoManager, VersionVector } from "loro-crdt";

import {
  DEFAULT_SETTINGS,
  derivedPagePath,
  isBackdropIntensity,
  isBackdropPattern,
  isCategoryHue,
  normalizePagePath,
  RESERVED_PAGE_ROOTS,
  resolvePagePathRef,
  rewritePagePathRef,
  slugify,
} from "@typbase/typing";

import type { StorageBackend, StorageEntryStat } from "./backend";

import { pathSegments } from "./backend";
import { blobId, blobPath, hashBytes, isBlobHash, type BlobEntry } from "./blobs";
import { createId } from "./ids";
import { type LoroModule, loadLoro } from "./loro";

export { derivedPagePath, slugify } from "@typbase/typing";

const SNAPSHOT_DEBOUNCE_MS = 500;

const PAGE_UNDO_MERGE_MS = 500;
const PAGE_UNDO_MAX_STEPS = 100;
const PAGE_UNDO_MAX_BYTES = 2 * 1024 * 1024;
const PAGE_UNDO_EXCLUDED_ORIGINS = ["system", "path-move"];

/**
 * A container path inside a Loro doc, root first. Top-level containers are one
 * segment (`["categories"]`). Nested containers add the key or index
 * (`["categories", 0]`, `["pages", "<id>"]`).
 */
export type LoroPath = readonly (string | number)[];

/** One text edit, in the coordinates of the document before it was applied. */
export interface PageTextChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * A Loro text delta item. Positions are UTF-16 code units, the same unit
 * CodeMirror and the editor use.
 */
export interface PageTextDelta {
  retain?: number;
  insert?: string;
  delete?: number;
}

export interface PageTextEvent {
  delta: PageTextDelta[];
  /** Commit origin: "editor", "undo", "system", or "path-move". */
  origin?: string;
}

/** One `#import` or `#include` path string inside page source. */
export interface PathReferenceSpan {
  specifier: string;
  /** UTF-16 range of the string contents inside the quotes. */
  from: number;
  to: number;
}

/** Extracts import/include path literals in source order. */
export type ExtractPathReferences = (text: string) => readonly PathReferenceSpan[];

/** One page whose source changes in a page path move. */
export interface PagePathMoveImpact {
  pageId: string;
  title: string;
  /** Current path before the move. */
  path: string;
  /** Number of import/include references rewritten in this page. */
  references: number;
}

/** Dry-run result for moving a page path. */
export interface PagePathMovePreview {
  fromPath: string;
  toPath: string;
  affected: PagePathMoveImpact[];
  updatesPrelude: boolean;
}

interface PagePathMovePlan {
  meta: PageMeta;
  oldPath: string;
  nextPath: string;
  moving: boolean;
  pages: PageMeta[];
  edits: Map<string, PageTextChange[]>;
  prelude: string;
  nextPrelude: string;
  aliasKeys: Set<string>;
}

/**
 * True when one path is a prefix of the other. A change to a nested container
 * matches a listener on its ancestor, and a change that replaces an ancestor
 * (a page deleted from the `pages` map) matches a listener on the nested path.
 */
export function pathsOverlap(left: LoroPath, right: LoroPath): boolean {
  const length = Math.min(left.length, right.length);

  for (let index = 0; index < length; index++) {
    if (left[index] !== right[index]) return false;
  }

  return true;
}

/** Nested settings are stored as JSON strings in the `settings` map. */
function encodeSetting(value: unknown): string {
  return JSON.stringify(value);
}

function decodeSetting<T>(value: unknown): T {
  if (typeof value !== "string") return JSON.parse("{}") as T;

  try {
    return JSON.parse(value) as T;
  } catch {
    return JSON.parse("{}") as T;
  }
}

/** Like `decodeSetting`, but with a caller-chosen fallback for array fields. */
function decodeJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Default source for a new notebook.
 */
export function notebookTemplate(title: string): string {
  return `= ${title}\n\n//% kind=code\n`;
}

function typstStringBody(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Reference edits for one page source, in file coordinates before apply. */
function pathReferenceEdits(
  text: string,
  beforePath: string,
  afterPath: string,
  redirect: (path: string) => string | null,
  extractReferences: ExtractPathReferences,
  absoluteOnly = false,
): PageTextChange[] {
  const edits: PageTextChange[] = [];
  for (const reference of extractReferences(text)) {
    const trimmed = reference.specifier.trim();
    const absolute = trimmed.startsWith("/");
    if (absoluteOnly && !absolute) continue;

    const target = resolvePagePathRef(beforePath, reference.specifier);
    if (!target) continue;
    const finalTarget = redirect(target);
    if (!finalTarget) continue;
    if (finalTarget === target && (absolute || beforePath === afterPath)) continue;

    const next = rewritePagePathRef(afterPath, reference.specifier, finalTarget);
    if (next === reference.specifier) continue;
    edits.push({ from: reference.from, to: reference.to, insert: typstStringBody(next) });
  }

  return edits.sort((left, right) => left.from - right.from);
}

/**
 * Device-local key/value state the store uses to remember which source file
 * it last exported. `LocalState` satisfies this shape.
 */
export interface SourceSyncStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export interface SourceSyncResult {
  /** Existing pages updated from a changed file. */
  imported: string[];
  /** Pages created from files that had no page. */
  created: string[];
  /** Files that changed while the page also changed. The doc won. */
  conflicts: string[];
  /** Source files written from the doc (new or re-exported). */
  exported: number;
}

/**
 * One mirrored source: its page, content hash, and the file stat seen when the
 * hash was recorded. A matching stat means the file cannot have changed, so
 * the sync skips reading it. Records written before stat tracking have no size
 * and force one re-read.
 */
interface SourceHashRecord {
  pageId: string;
  hash: string;
  size?: number;
  modifiedAt?: number;
}

/** A mirrored `.typ` file's path and stat, without its contents. */
interface SourceFileInfo {
  path: string;
  size: number;
  modifiedAt?: number;
}

/** FNV-1a, hex. Change detection only, not security relevant. */
function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16);
}

function firstHeading(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const match = /^=\s+(.+)$/.exec(line.trim());
    if (match?.[1]) return match[1].trim();
  }

  return undefined;
}

const SOURCE_HASHES_KEY = "sourceHashes";

/**
 * Directories the app manages inside a workspace. Page paths never enter them:
 * `state/` stores the CRDT snapshots, `typbase/` the generated project view,
 * `blobs/` content-addressed media, and `artifacts/` is only claimed in
 * export bundles, which reuse page paths.
 */
export const RESERVED_ROOTS = RESERVED_PAGE_ROOTS;

/** Backend-relative path of a workspace directory. */
export function workspaceRoot(workspaceId: string): string {
  return `workspaces/${workspaceId}`;
}

export function workspacePath(workspaceId: string): string {
  return `${workspaceRoot(workspaceId)}/state/workspace.loro`;
}

export function pagePath(workspaceId: string, pageId: string): string {
  return `${workspaceRoot(workspaceId)}/state/pages/${pageId}.loro`;
}

export function pluginPath(workspaceId: string, instanceId: string): string {
  return `${workspaceRoot(workspaceId)}/state/plugins/${instanceId}.loro`;
}

/**
 * True when a workspace-relative path is a page source: a visible `.typ` file
 * outside the app-managed roots. Backends pass raw change paths here, so the
 * same rule answers "is this event worth a sync pass". Kept in step with the
 * Rust filter in `apps/native/src/storage.rs`.
 */
export function isSourceChange(relativePath: string): boolean {
  const parts = pathSegments(relativePath);
  if (!parts.length) return false;
  if (parts.some((part) => part.startsWith("."))) return false;
  if ((RESERVED_ROOTS as readonly string[]).includes(parts[0]!)) return false;

  return parts.at(-1)!.endsWith(".typ");
}

/**
 * True when a path under `plugins/` is an authoring file the studio watches.
 * `plugins/` is a reserved root, so these never reach the page sync.
 */
export function isPluginChange(relativePath: string): boolean {
  const parts = pathSegments(relativePath);
  if (!parts.length || parts[0] !== "plugins") return false;
  if (parts.some((part) => part.startsWith("."))) return false;

  const name = parts.at(-1)!;

  return name.endsWith(".typ") || name.endsWith(".css") || name.endsWith(".json");
}

/** Doc id space for plugin instance docs. Sync treats them like page docs. */
export function pluginDocId(instanceId: string): string {
  return `plugin:${instanceId}`;
}

/** Instance id behind a `plugin:<id>` doc id, or null for other docs. */
export function pluginInstanceOf(docId: string): string | null {
  return docId.startsWith("plugin:") ? docId.slice("plugin:".length) : null;
}

export function chatPath(workspaceId: string, threadId: string): string {
  return `${workspaceRoot(workspaceId)}/state/chats/${threadId}.loro`;
}

/** Doc id space for chat threads. Sync treats them like page docs. */
export function chatDocId(threadId: string): string {
  return `chat:${threadId}`;
}

/** Thread id behind a `chat:<id>` doc id, or null for other docs. */
export function chatIdOf(docId: string): string | null {
  return docId.startsWith("chat:") ? docId.slice("chat:".length) : null;
}

/** Read the display name from a workspace doc snapshot without opening a store. */
export async function workspaceNameFromSnapshot(bytes: Uint8Array): Promise<string | null> {
  const { LoroDoc } = await loadLoro();
  const doc = LoroDoc.fromSnapshot(bytes);
  try {
    const name = doc.getMap("settings").get("name");

    return typeof name === "string" && name.trim() ? name : null;
  } finally {
    doc.free();
  }
}

export interface WorkspaceStoreOptions {
  /** Snapshot writes are debounced by this much. A crash loses at most this window. */
  snapshotDebounceMs?: number;
  /** Settings name for a workspace doc created from scratch. Ignored otherwise. */
  name?: string;
  /**
   * Seed a new local workspace with the Welcome page and default settings.
   * A device joining an existing space opens an empty doc and lets the first
   * pull fill it, so it must not seed content that would merge into the
   * remote history.
   */
  seed?: boolean;
  /**
   * Refuse local mutations for a workspace shared without write access. Sync
   * imports still apply; only user and plugin writes are blocked.
   */
  readOnly?: boolean;
  /**
   * Doc id used in sync records. Defaults to `workspaceId`. A joined space
   * uses its space key, so every member agrees on the workspace doc id.
   */
  syncId?: string;
}

export interface CreatePageInput {
  title: string;
  /** Virtual Typst path. Defaults to `pages/<slug>.typ`. */
  path?: string;
  categoryId?: string | null;
  /** "notebook" writes the cell template as the default content. */
  kind?: PageKind;
  /** Typst source. Defaults to a `= Title` heading (or the notebook template). */
  content?: string;
  tags?: string[];
  aliases?: string[];
  description?: string;
  lang?: string | null;
  cover?: string | null;
}

/** Page fields that are not identity or ordering. */
export interface PageDetailsPatch {
  tags?: string[];
  aliases?: string[];
  description?: string;
  lang?: string | null;
  cover?: string | null;
}

function normalizeList(values: readonly string[], maxLength: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const entry = value.trim().replace(/\s+/g, " ").slice(0, maxLength);
    if (!entry) continue;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }

  return out;
}

function normalizeAliases(values: readonly string[]): string[] {
  return normalizeList(values, 200);
}

function normalizeTags(values: readonly string[]): string[] {
  return normalizeList(values, 100);
}

function normalizeDescription(value: string | undefined): string {
  return (value ?? "").trim().slice(0, 2000);
}

function normalizeLang(value: string | null | undefined): string | null {
  const lang = (value ?? "").trim().slice(0, 64);

  return lang || null;
}

function normalizeCover(value: string | null | undefined): string | null {
  const cover = (value ?? "").trim().slice(0, 2048);

  return cover || null;
}

/** NFC form used to compare page paths with filesystem names. */
function canonicalPath(path: string): string {
  return path.normalize("NFC");
}

/** Lowercased NFC key for page path collisions. */
function pathKey(path: string): string {
  return canonicalPath(path).toLowerCase();
}

/**
 * The local-first core: one workspace Loro doc plus one doc per page,
 * snapshotted to the storage backend on a debounce.
 */
export class WorkspaceStore {
  private pageDocs = new Map<string, LoroDoc>();
  private pageUndoManagers = new Map<string, UndoManager>();
  private pluginDocs = new Map<string, LoroDoc>();
  private chatDocs = new Map<string, LoroDoc>();
  private readonly pathForDoc = new Map<LoroDoc, string>();
  private readonly pageIdForDoc = new Map<LoroDoc, string>();
  private dirtyDocs = new Set<LoroDoc>();
  private snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  private structureListeners = new Set<() => void>();
  private workspaceChangeListeners = new Set<{
    paths: readonly LoroPath[];
    listener: () => void;
  }>();
  private pageTextListeners = new Map<string, Set<(event: PageTextEvent) => void>>();
  private pluginListeners = new Map<string, Set<(paths: LoroPath[]) => void>>();
  private chatListeners = new Map<string, Set<(paths: LoroPath[]) => void>>();
  private commitListeners = new Set<(docId: string) => void>();
  private blobListeners = new Set<(hash: string, change: "put" | "delete") => void>();
  private commitTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingCommits = new Set<string>();
  private loro!: LoroModule;
  private sourceSync?: SourceSyncStore;
  private sourceHashes: Record<string, SourceHashRecord> | undefined;
  private sourceSyncPromise: Promise<SourceSyncResult> | undefined;
  private unwatchSources: (() => void) | undefined;

  private constructor(
    private readonly backend: StorageBackend,
    readonly workspaceId: string,
    private readonly doc: LoroDoc,
    private readonly snapshotDebounceMs = SNAPSHOT_DEBOUNCE_MS,
    readonly readOnly = false,
    readonly syncId = workspaceId,
  ) {}

  private assertWritable(): void {
    if (this.readOnly) throw new Error("This workspace is read-only");
  }

  /** Backend-relative root of this workspace's own directory. */
  private get root(): string {
    return workspaceRoot(this.workspaceId);
  }

  static async open(
    backend: StorageBackend,
    workspaceId: string,
    options: WorkspaceStoreOptions = {},
  ): Promise<WorkspaceStore> {
    const loro = await loadLoro();
    const { LoroDoc } = loro;

    const path = workspacePath(workspaceId);
    const bytes = await backend.read(path);
    const doc = bytes ? LoroDoc.fromSnapshot(bytes) : new LoroDoc();

    const store = new WorkspaceStore(
      backend,
      workspaceId,
      doc,
      options.snapshotDebounceMs ?? SNAPSHOT_DEBOUNCE_MS,
      options.readOnly ?? false,
      options.syncId ?? workspaceId,
    );
    store.loro = loro;
    store.pathForDoc.set(doc, path);

    doc.subscribe((batch) => {
      store.scheduleSave(doc);
      store.scheduleCommit(store.syncId);
      store.emitStructure(batch.events.map((event) => event.path));
    });

    if (!bytes && options.seed !== false) await store.seed(options.name);

    return store;
  }

  /**
   * Writes pending snapshots and mirrors page sources to their `page.path`.
   * Called on the snapshot debounce and on page hide so a crash loses little.
   */
  async flush(): Promise<void> {
    for (const doc of this.dirtyDocs) {
      const path = this.pathForDoc.get(doc);
      if (!path) continue;
      const snapshot = doc.export({ mode: "snapshot" });
      await this.backend.write(path, snapshot);
      this.dirtyDocs.delete(doc);

      const pageId = this.pageIdForDoc.get(doc);
      if (pageId && this.sourceSync) await this.exportPageSource(pageId);
    }
  }

  /** Enables the source mirror. Call once the device state exists. */
  attachSourceSync(sync: SourceSyncStore): void {
    this.sourceSync = sync;
  }

  /** Disk path of a page's mirrored source. */
  sourcePath(page: PageMeta): string {
    return this.sourcePathFor(page.path);
  }

  /** Disk path of a page source at a given path, current or not. */
  private sourcePathFor(path: string): string {
    return `${this.root}/${path}`;
  }

  /**
   * Watches the page tree for external edits and calls `onChanged` for every
   * change that looks like a source edit. Plugin authoring files under
   * `plugins/` call `onPluginChange` instead. Backends without change
   * notifications (OPFS, memory) return a no-op disposer. Calling this again
   * replaces the previous watcher.
   */
  watchSources(onChanged: () => void, onPluginChange?: () => void): () => void {
    this.unwatchSources?.();

    const watch = this.backend.watch?.bind(this.backend);
    if (!watch) return () => {};

    let dispose: (() => void) | undefined;
    let closed = false;

    void watch(this.root, (relative) => {
      if (isSourceChange(relative)) onChanged();
      else if (onPluginChange && isPluginChange(relative)) onPluginChange();
    })
      .then((result) => {
        if (closed) result();
        else dispose = result;
      })
      .catch((cause) => console.warn("[sources] watch failed:", cause));

    const close = (): void => {
      closed = true;
      dispose?.();
      dispose = undefined;
      this.unwatchSources = undefined;
    };
    this.unwatchSources = close;

    return close;
  }

  private async loadSourceHashes(): Promise<Record<string, SourceHashRecord>> {
    if (!this.sourceHashes) {
      const stored =
        (await this.sourceSync?.get<Record<string, SourceHashRecord>>(SOURCE_HASHES_KEY)) ?? {};
      this.sourceHashes = {};
      for (const [path, record] of Object.entries(stored)) {
        this.sourceHashes[canonicalPath(path)] = record;
      }
    }

    return this.sourceHashes;
  }

  private async saveSourceHashes(): Promise<void> {
    if (!this.sourceSync || !this.sourceHashes) return;

    await this.sourceSync.set(SOURCE_HASHES_KEY, this.sourceHashes);
  }

  private async saveWorkspaceSnapshot(): Promise<void> {
    await this.backend.write(
      workspacePath(this.workspaceId),
      this.doc.export({ mode: "snapshot" }),
    );
  }

  private readPathAliases(): Record<string, string> {
    const map = this.doc.getMap("pathAliases");
    const aliases: Record<string, string> = {};
    for (const key of map.keys() as string[]) {
      const value = map.get(key);
      if (typeof value === "string") aliases[canonicalPath(key)] = value;
    }
    return aliases;
  }

  private clearPathAliases(paths: Iterable<string>): void {
    const clear = new Set(Array.from(paths, canonicalPath));
    const map = this.doc.getMap("pathAliases");
    let changed = false;
    for (const path of map.keys() as string[]) {
      if (!clear.has(canonicalPath(path))) continue;
      if (map.get(path) === undefined) continue;
      map.delete(path);
      changed = true;
    }
    if (changed) this.doc.commit();
  }

  private async writeSourceFile(page: PageMeta, text: string): Promise<StorageEntryStat | null> {
    const path = this.sourcePath(page);
    await this.backend.write(path, new TextEncoder().encode(text));

    return this.backend.stat(path).catch(() => null);
  }

  private async exportPageSource(pageId: string): Promise<void> {
    const page = this.getPage(pageId);
    if (!page) return;

    const text = await this.loadPageText(pageId);
    const stat = await this.writeSourceFile(page, text);

    const hashes = await this.loadSourceHashes();
    hashes[canonicalPath(page.path)] = {
      pageId,
      hash: hashText(text),
      size: stat?.size,
      modifiedAt: stat?.modifiedAt,
    };
    await this.saveSourceHashes();
  }

  /** Reads one mirrored source file, or null when it vanished. */
  private async readSourceFile(path: string): Promise<string | null> {
    const bytes = await this.backend.read(path);

    return bytes ? new TextDecoder().decode(bytes) : null;
  }

  /** Mirrored `.typ` files as NFC virtual path -> stat, without reading. */
  private async listSourceFiles(
    relative = "",
    virtualRelative = relative,
  ): Promise<Map<string, SourceFileInfo>> {
    const files = new Map<string, SourceFileInfo>();
    const dir = relative ? `${this.root}/${relative}` : this.root;
    let entries: string[] = [];
    try {
      entries = await this.backend.list(dir);
    } catch {
      return files;
    }

    for (const name of entries) {
      // Hidden entries are never page content (a `.git` a user dropped in, or
      // anything the app may hide later).
      if (name.startsWith(".")) continue;
      // The app-managed roots are not page content: `typbase/` is generated,
      // `state/` and `blobs/` are internal, `artifacts/` exists in exports.
      if (!relative && (RESERVED_ROOTS as readonly string[]).includes(name)) continue;

      const canonicalName = canonicalPath(name);
      const virtual = virtualRelative ? `${virtualRelative}/${canonicalName}` : canonicalName;
      let entryRelative = relative ? `${relative}/${name}` : name;
      let path = `${dir}/${name}`;
      let stat = await this.backend.stat(path).catch(() => null);
      if (!stat) {
        const fallbackPath = canonicalPath(path);
        if (fallbackPath === path) continue;
        stat = await this.backend.stat(fallbackPath).catch(() => null);
        if (!stat) continue;
        path = fallbackPath;
        entryRelative = canonicalPath(entryRelative);
      }

      if (stat.kind === "directory") {
        for (const [key, info] of await this.listSourceFiles(entryRelative, virtual)) {
          files.set(key, info);
        }
      } else if (name.endsWith(".typ")) {
        files.set(virtual, {
          path,
          size: stat.size,
          modifiedAt: stat.modifiedAt,
        });
      }
    }

    return files;
  }

  /**
   * Mirrors the page tree and the page docs:
   * - a file with no page creates one.
   * - a changed file imports when the doc has not changed since the last export.
   * - when both changed, the doc wins and the file is re-exported.
   * - pages with no file are exported, so the tree is complete.
   *
   * Deleting a file never deletes a page. Remove those in the app.
   */
  syncSources(): Promise<SourceSyncResult> {
    if (this.readOnly) {
      return Promise.resolve({ imported: [], created: [], conflicts: [], exported: 0 });
    }
    this.sourceSyncPromise ??= this.doSyncSources().finally(() => {
      this.sourceSyncPromise = undefined;
    });

    return this.sourceSyncPromise;
  }

  private async doSyncSources(): Promise<SourceSyncResult> {
    const result: SourceSyncResult = {
      imported: [],
      created: [],
      conflicts: [],
      exported: 0,
    };
    if (!this.sourceSync) return result;

    // Compare before flushing: doc text is live, and the recorded hashes
    // describe what was last exported. A dirty doc plus a changed file is a
    // conflict, not an import.
    const hashes = await this.loadSourceHashes();
    const files = await this.listSourceFiles();
    const pages = this.listPages();
    const pagesByPath = new Map(pages.map((page) => [canonicalPath(page.path), page]));

    for (const [virtualPath, file] of files) {
      const page = pagesByPath.get(virtualPath);
      const recorded = hashes[virtualPath];

      // A matching stat means the file cannot have changed. Records written
      // before stat tracking have no size, so they fall through to one read.
      if (
        page &&
        recorded?.size !== undefined &&
        recorded.modifiedAt !== undefined &&
        recorded.size === file.size &&
        recorded.modifiedAt === file.modifiedAt
      ) {
        continue;
      }

      const text = await this.readSourceFile(file.path);
      if (text === null) continue;

      const fileHash = hashText(text);

      if (!page) {
        // A page may be created while the source read is in flight.
        const currentPage = this.listPages().find(
          (entry) => canonicalPath(entry.path) === virtualPath,
        );
        if (currentPage) {
          hashes[virtualPath] = {
            pageId: currentPage.id,
            hash: fileHash,
            size: file.size,
            modifiedAt: file.modifiedAt,
          };
          continue;
        }

        const fallback =
          virtualPath
            .split("/")
            .pop()
            ?.replace(/\.typ$/, "") ?? "Untitled";
        const dailyDate = /^daily\/(\d{4}-\d{2}-\d{2})\.typ$/.exec(virtualPath)?.[1];
        const meta = await this.createPage({
          title: dailyDate ? this.formatDate(dailyDate) : (firstHeading(text) ?? fallback),
          path: virtualPath,
          content: text,
        });
        hashes[virtualPath] = {
          pageId: meta.id,
          hash: fileHash,
          size: file.size,
          modifiedAt: file.modifiedAt,
        };
        result.created.push(meta.id);
        continue;
      }

      if (recorded && recorded.hash === fileHash) {
        // Same content under a new stat (a touch, or a record from before
        // stat tracking). Remember the stat so the next sync skips the read.
        recorded.size = file.size;
        recorded.modifiedAt = file.modifiedAt;
        continue;
      }

      const docText = await this.loadPageText(page.id);
      const docHash = hashText(docText);
      const docChanged = !recorded || docHash !== recorded.hash;

      if (!docChanged) {
        if (docText !== text) {
          // Conditional on the base text the caller read. A keystroke may have
          // landed after that read, and the doc wins over a stale file.
          if (!this.replacePageTextIfCurrent(page.id, docText, text)) {
            result.conflicts.push(virtualPath);
            const current = await this.loadPageText(page.id);
            const stat = await this.writeSourceFile(page, current);
            hashes[virtualPath] = {
              pageId: page.id,
              hash: hashText(current),
              size: stat?.size,
              modifiedAt: stat?.modifiedAt,
            };
            continue;
          }
          // Stale section ranges would point into the old text.
          await this.setSections(page.id, []);
          result.imported.push(page.id);
        }
        hashes[virtualPath] = {
          pageId: page.id,
          hash: fileHash,
          size: file.size,
          modifiedAt: file.modifiedAt,
        };
      } else {
        result.conflicts.push(virtualPath);
        const stat = await this.writeSourceFile(page, docText);
        hashes[virtualPath] = {
          pageId: page.id,
          hash: docHash,
          size: stat?.size,
          modifiedAt: stat?.modifiedAt,
        };
      }
    }

    // Pages with no file (new or externally deleted) get one exported.
    const known = new Set(files.keys());
    for (const page of pages) {
      const pageKey = canonicalPath(page.path);
      if (known.has(pageKey)) continue;

      const text = await this.loadPageText(page.id);
      const stat = await this.writeSourceFile(page, text);
      hashes[pageKey] = {
        pageId: page.id,
        hash: hashText(text),
        size: stat?.size,
        modifiedAt: stat?.modifiedAt,
      };
      result.exported++;
    }

    // Export any dirty docs last. This re-records their hashes too.
    await this.flush();
    await this.saveSourceHashes();

    return result;
  }

  getSettings(): WorkspaceSettings {
    const map = this.doc.getMap("settings");
    const settings = { ...DEFAULT_SETTINGS };

    for (const key of map.keys()) {
      const value = map.get(key);
      if (typeof value !== "object" && value != null) {
        (settings as Record<string, unknown>)[key] = value;
      }
    }

    // Templates with `{title}` placeholders are broken: the app does not
    // substitute them. Swap that shape for the current default. A template
    // without placeholders is left alone.
    if (settings.dailyNoteTemplate.includes("{title}")) {
      settings.dailyNoteTemplate = DEFAULT_SETTINGS.dailyNoteTemplate;
    }

    // Nested configs are JSON strings in the map so partial writes stay
    // last-write-wins per whole config without Loro container surgery.
    settings.publish = {
      ...DEFAULT_SETTINGS.publish,
      ...decodeSetting<Partial<WorkspaceSettings["publish"]>>(map.get("publish")),
    };
    const site = decodeSetting<Partial<WorkspaceSettings["site"]>>(map.get("site"));
    settings.site = {
      ...DEFAULT_SETTINGS.site,
      ...site,
      pages: { ...DEFAULT_SETTINGS.site.pages, ...(site.pages ?? {}) },
      wisp: { ...DEFAULT_SETTINGS.site.wisp, ...(site.wisp ?? {}) },
      standard: {
        ...DEFAULT_SETTINGS.site.standard,
        ...(site.standard ?? {}),
        documentRkeys: {
          ...DEFAULT_SETTINGS.site.standard.documentRkeys,
          ...(site.standard?.documentRkeys ?? {}),
        },
      },
    };
    settings.ai = {
      ...DEFAULT_SETTINGS.ai,
      ...decodeSetting<Partial<WorkspaceSettings["ai"]>>(map.get("ai")),
    };
    settings.search = {
      ...DEFAULT_SETTINGS.search,
      ...decodeSetting<Partial<WorkspaceSettings["search"]>>(map.get("search")),
    };
    settings.editor = {
      ...DEFAULT_SETTINGS.editor,
      ...decodeSetting<Partial<WorkspaceSettings["editor"]>>(map.get("editor")),
    };
    settings.graph = {
      ...DEFAULT_SETTINGS.graph,
      ...decodeSetting<Partial<WorkspaceSettings["graph"]>>(map.get("graph")),
    };
    settings.typography = {
      ...DEFAULT_SETTINGS.typography,
      ...decodeSetting<Partial<WorkspaceSettings["typography"]>>(map.get("typography")),
    };
    const backdrop = decodeSetting<Partial<WorkspaceSettings["backdrop"]>>(map.get("backdrop"));
    const pattern = backdrop?.pattern;
    const intensity = backdrop?.intensity;
    settings.backdrop = {
      pattern: isBackdropPattern(pattern) ? pattern : DEFAULT_SETTINGS.backdrop.pattern,
      intensity: isBackdropIntensity(intensity) ? intensity : DEFAULT_SETTINGS.backdrop.intensity,
    };
    const customFonts = decodeSetting<WorkspaceSettings["customFonts"] | null>(
      map.get("customFonts"),
    );
    settings.customFonts = Array.isArray(customFonts) ? customFonts : [];

    const themeName = map.get("themeName");
    settings.themeName = typeof themeName === "string" ? themeName : DEFAULT_SETTINGS.themeName;
    const themeCustom = decodeSetting<unknown>(map.get("themeCustom"));
    if (themeCustom && typeof themeCustom === "object" && !Array.isArray(themeCustom)) {
      const value = themeCustom as Record<string, unknown>;
      if (value.light && value.dark) {
        settings.themeCustom = themeCustom as WorkspaceSettings["themeCustom"];
      } else if (Object.keys(value).length > 0) {
        // A palette from before the light/dark split. Keep it usable in both
        // modes until the editor writes the new shape.
        const legacy = themeCustom as NonNullable<WorkspaceSettings["themeCustom"]>["light"];
        settings.themeCustom = { light: legacy, dark: legacy };
      } else {
        settings.themeCustom = DEFAULT_SETTINGS.themeCustom;
      }
    } else {
      settings.themeCustom = DEFAULT_SETTINGS.themeCustom;
    }

    settings.themeProvenance = {
      ...DEFAULT_SETTINGS.themeProvenance,
      ...decodeSetting<Partial<WorkspaceSettings["themeProvenance"]>>(map.get("themeProvenance")),
    };

    const installedPackages = decodeSetting<WorkspaceSettings["installedPackages"] | null>(
      map.get("installedPackages"),
    );
    settings.installedPackages = Array.isArray(installedPackages) ? installedPackages : [];

    // Array fields ride the same JSON-string path. Bad entries from another
    // writer are dropped rather than trusted.
    const words = decodeJson<unknown>(map.get("spellcheckWords"), DEFAULT_SETTINGS.spellcheckWords);
    settings.spellcheckWords = Array.isArray(words)
      ? words.filter((word): word is string => typeof word === "string")
      : [];

    const ignoredLints = decodeJson<unknown>(map.get("spellcheckIgnoredLints"), []);
    settings.spellcheckIgnoredLints = Array.isArray(ignoredLints)
      ? ignoredLints.filter(
          (entry): entry is WorkspaceSettings["spellcheckIgnoredLints"][number] =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as { hash?: unknown }).hash === "string",
        )
      : [];

    return settings;
  }

  updateSettings(patch: Partial<WorkspaceSettings>): void {
    if (this.readOnly) return;
    const map = this.doc.getMap("settings");
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === "publish") map.set("publish", encodeSetting(value));
      else if (key === "site") map.set("site", encodeSetting(value));
      else if (key === "ai") map.set("ai", encodeSetting(value));
      else if (key === "search") map.set("search", encodeSetting(value));
      else if (key === "editor") map.set("editor", encodeSetting(value));
      else if (key === "graph") map.set("graph", encodeSetting(value));
      else if (key === "typography") map.set("typography", encodeSetting(value));
      else if (key === "backdrop") map.set("backdrop", encodeSetting(value));
      else if (key === "themeCustom") map.set("themeCustom", encodeSetting(value));
      else if (key === "themeProvenance") map.set(key, encodeSetting(value));
      else if (
        key === "installedPackages" ||
        key === "customFonts" ||
        key === "spellcheckWords" ||
        key === "spellcheckIgnoredLints"
      )
        map.set(key, encodeSetting(value));
      else map.set(key, value);
    }
    this.doc.commit();
  }

  getPublishSettings() {
    return this.getSettings().publish;
  }

  getSiteSettings() {
    return this.getSettings().site;
  }

  getAiSettings() {
    return this.getSettings().ai;
  }

  getSearchSettings() {
    return this.getSettings().search;
  }

  listPages(): PageMeta[] {
    const pages = this.doc.getMap("pages");
    const list: PageMeta[] = [];

    for (const id of pages.keys() as string[]) {
      const meta = this.readPageMeta(id);
      if (meta) list.push(meta);
    }

    // Manual order first, then the legacy `updatedAt` order for pages that
    // never got one (older docs, freshly imported sources).
    return list.sort(
      (a, b) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.updatedAt - b.updatedAt,
    );
  }

  /**
   * Pages matching a path, falling back to a temporary rename alias when no
   * canonical page has it. Aliases keep old imports resolving after a partial
   * rename.
   */
  listPagesByPath(path: string): PageMeta[] {
    const key = canonicalPath(path);
    const canonical = this.listPages().filter((page) => canonicalPath(page.path) === key);
    if (canonical.length > 0) return canonical;

    const pageId = this.readPathAliases()[key];
    if (typeof pageId !== "string") return [];
    const page = this.getPage(pageId);

    return page ? [page] : [];
  }

  /**
   * Writes a manual order. Callers pass every page id in its new order, so a
   * reorder inside one sidebar group stays consistent with the global order.
   */
  reorderPages(ids: readonly string[]): void {
    if (this.readOnly) return;
    const pages = this.doc.getMap("pages");

    ids.forEach((id, index) => {
      const map = pages.get(id) as LoroMap | undefined;
      if (map && !map.isDeleted()) map.set("order", index);
    });

    this.doc.commit();
  }

  getPage(id: string): PageMeta | undefined {
    return this.readPageMeta(id);
  }

  private readPageMeta(id: string): PageMeta | undefined {
    const map = this.doc.getMap("pages").get(id) as LoroMap | undefined;
    if (!map || map.isDeleted()) return undefined;

    const meta = map.toJSON() as PageMeta;

    return {
      ...meta,
      kind: meta.kind === "notebook" ? "notebook" : "document",
      aliases: normalizeAliases(meta.aliases ?? []),
      description: normalizeDescription(meta.description),
      lang: normalizeLang(meta.lang),
      cover: normalizeCover(meta.cover),
    };
  }

  private writePageMeta(meta: PageMeta): void {
    const pages = this.doc.getMap("pages");
    const map = pages.ensureMergeableMap(meta.id);

    const tags = map.ensureMergeableList("tags");
    for (let i = tags.length - 1; i >= 0; i--) tags.delete(i, 1);
    for (const tag of meta.tags) tags.push(tag);

    const aliases = map.ensureMergeableList("aliases");
    for (let i = aliases.length - 1; i >= 0; i--) aliases.delete(i, 1);
    for (const alias of meta.aliases ?? []) aliases.push(alias);

    map.set("id", meta.id);
    map.set("path", meta.path);
    map.set("title", meta.title);
    map.set("kind", meta.kind);
    map.set("categoryId", meta.categoryId);
    const description = normalizeDescription(meta.description);
    if (description) map.set("description", description);
    else map.delete("description");
    const lang = normalizeLang(meta.lang);
    if (lang) map.set("lang", lang);
    else map.delete("lang");
    const cover = normalizeCover(meta.cover);
    if (cover) map.set("cover", cover);
    else map.delete("cover");
    map.set("createdAt", meta.createdAt);
    map.set("updatedAt", meta.updatedAt);
    if (meta.order === undefined) map.delete("order");
    else map.set("order", meta.order);
    map.set("pinned", meta.pinned);
    map.set("publishedAt", meta.publishedAt);
    map.set("publishUri", meta.publishUri);

    this.doc.commit();
  }

  async createPage(input: CreatePageInput): Promise<PageMeta> {
    this.assertWritable();
    const now = Date.now();
    const kind = input.kind ?? "document";
    // New pages land at the end of the manual order. A workspace that has
    // never been reordered keeps the legacy `updatedAt` order instead, so the
    // first reorder is what normalizes every page.
    const orders = this.listPages()
      .map((page) => page.order)
      .filter((order): order is number => order !== undefined);
    const meta: PageMeta = {
      id: createId((id) => id === this.workspaceId || this.getPage(id) !== undefined),
      path: this.uniquePath(normalizePagePath(input.path ?? derivedPagePath(input.title))),
      title: input.title.trim() || "Untitled",
      kind,
      categoryId: input.categoryId ?? null,
      tags: normalizeTags(input.tags ?? []),
      aliases: normalizeAliases(input.aliases ?? []),
      description: normalizeDescription(input.description),
      lang: normalizeLang(input.lang),
      cover: normalizeCover(input.cover),
      createdAt: now,
      updatedAt: now,
      order: orders.length ? Math.max(...orders) + 1 : undefined,
      pinned: false,
      publishedAt: null,
      publishUri: null,
    };

    this.writePageMeta(meta);
    const pageDoc = await this.openPageDoc(meta.id);

    if (input.content !== undefined) {
      pageDoc.getText("content").update(input.content);
    } else if (kind === "notebook") {
      pageDoc.getText("content").update(notebookTemplate(meta.title));
    } else {
      pageDoc.getText("content").update(`= ${meta.title}\n`);
    }
    // Without the commit no subscribe fires and the page snapshot never gets
    // written. A reload then finds the page doc missing and renders it blank.
    pageDoc.commit({ origin: "system" });

    return meta;
  }

  /**
   * Updates a page's display title. The path stays fixed: it is the page's
   * file and import address, so title edits must not break references.
   */
  async updatePageTitle(id: string, title: string): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);
    if (!meta) return;

    meta.title = title;
    meta.updatedAt = Date.now();
    this.writePageMeta(meta);
  }

  /**
   * Plans a page path move without changing docs or mirrors. The preview uses
   * the same scan as [`Self::movePagePath`], so listed pages match the rewrite.
   */
  async previewPagePathMove(
    id: string,
    nextPathInput: string,
    extractReferences: ExtractPathReferences,
  ): Promise<PagePathMovePreview> {
    const plan = await this.planPagePathMove(id, nextPathInput, extractReferences);
    const pagesById = new Map(plan.pages.map((page) => [page.id, page]));
    const affected: PagePathMoveImpact[] = [];

    for (const [pageId, changes] of plan.edits) {
      const page = pagesById.get(pageId);
      affected.push({
        pageId,
        title: page?.title ?? "",
        path: page?.path ?? "",
        references: changes.length,
      });
    }

    return {
      fromPath: plan.oldPath,
      toPath: plan.nextPath,
      affected,
      updatesPrelude: plan.nextPrelude !== plan.prelude,
    };
  }

  private async planPagePathMove(
    id: string,
    nextPathInput: string,
    extractReferences: ExtractPathReferences,
  ): Promise<PagePathMovePlan> {
    const meta = this.getPage(id);
    if (!meta) throw new Error(`Page ${id} not found`);

    const nextPath = normalizePagePath(nextPathInput);
    const oldPath = meta.path;
    const moving = nextPath !== oldPath;
    if (moving) {
      const nextKey = pathKey(nextPath);
      const collision = this.listPages().find(
        (page) => page.id !== id && pathKey(page.path) === nextKey,
      );
      if (collision) {
        throw new Error(
          `Page path ${nextPath} is already used by ${collision.title || collision.path}.`,
        );
      }
    }

    const pages = this.listPages();
    const aliases = this.readPathAliases();
    const aliasKeys = new Set(Object.keys(aliases));
    const plan: PagePathMovePlan = {
      meta,
      oldPath,
      nextPath,
      moving,
      pages,
      edits: new Map(),
      prelude: "",
      nextPrelude: "",
      aliasKeys,
    };
    if (!moving && aliasKeys.size === 0) return plan;

    const canonicalPaths = new Set(pages.map((page) => canonicalPath(page.path)));
    const redirects = new Map<string, string>();
    for (const [aliasPath, pageId] of Object.entries(aliases)) {
      const alias = canonicalPath(aliasPath);
      const target = this.getPage(pageId);
      if (moving && alias === nextPath) continue;
      if (target) {
        const targetPath = canonicalPath(target.path);
        if (alias !== targetPath && !canonicalPaths.has(alias)) {
          redirects.set(alias, targetPath);
        }
      }
    }
    if (moving) redirects.set(canonicalPath(oldPath), nextPath);

    const followRedirect = (path: string): string | null => {
      let current = path;
      const seen = new Set<string>();
      while (redirects.has(current)) {
        if (seen.has(current)) return null;
        seen.add(current);
        const next = redirects.get(current)!;
        if (next === current) return current;
        current = next;
      }
      return current;
    };

    await Promise.all(pages.map((page) => this.loadPageText(page.id)));
    for (const page of pages) {
      const afterPath = moving && page.id === id ? nextPath : page.path;
      const changes = pathReferenceEdits(
        this.getPageText(page.id),
        page.path,
        afterPath,
        followRedirect,
        extractReferences,
      );
      if (changes.length > 0) plan.edits.set(page.id, changes);
    }

    const prelude = this.getSettings().pagePrelude ?? "";
    const preludeChanges = pathReferenceEdits(
      prelude,
      "",
      "",
      followRedirect,
      extractReferences,
      true,
    );
    let nextPrelude = prelude;
    for (let index = preludeChanges.length - 1; index >= 0; index--) {
      const change = preludeChanges[index]!;
      nextPrelude =
        nextPrelude.slice(0, change.from) + change.insert + nextPrelude.slice(change.to);
    }
    plan.prelude = prelude;
    plan.nextPrelude = nextPrelude;

    return plan;
  }

  /**
   * Moves a page to a new canonical path and rewrites Typst `#import` and
   * `#include` references across the workspace. A collision fails instead of
   * suffixing because the caller chose this import address.
   */
  async movePagePath(
    id: string,
    nextPathInput: string,
    extractReferences: ExtractPathReferences,
  ): Promise<PageMeta> {
    this.assertWritable();
    const plan = await this.planPagePathMove(id, nextPathInput, extractReferences);
    const { meta, oldPath, nextPath, moving, edits, prelude, nextPrelude, aliasKeys } = plan;
    if (!moving && aliasKeys.size === 0) return meta;

    if (moving) {
      const aliasPath = canonicalPath(oldPath);
      this.doc.getMap("pathAliases").set(aliasPath, id);
      this.doc.commit();
      try {
        await this.saveWorkspaceSnapshot();
      } catch (cause) {
        this.doc.getMap("pathAliases").delete(aliasPath);
        this.doc.commit();
        throw cause;
      }
    }

    for (const [pageId, changes] of edits) {
      if (!this.applyPageTextChanges(pageId, changes, "path-move")) {
        throw new Error(`Could not update references in page ${pageId}`);
      }
    }
    if (nextPrelude !== prelude) this.updateSettings({ pagePrelude: nextPrelude });
    if (moving) {
      meta.path = nextPath;
      meta.updatedAt = Date.now();
      this.writePageMeta(meta);
      await this.saveWorkspaceSnapshot();
    }

    if (this.sourceSync) {
      const changedPages = new Set(edits.keys());
      if (moving) changedPages.add(id);
      for (const pageId of changedPages) await this.exportPageSource(pageId);

      if (moving) {
        const oldKey = canonicalPath(oldPath);
        const remaining = this.listPages().find((page) => canonicalPath(page.path) === oldKey);
        if (remaining) {
          await this.exportPageSource(remaining.id);
        } else {
          await this.backend.delete(this.sourcePathFor(oldPath)).catch(() => {
            // A missing mirror is fine. The workspace doc is the source of truth.
          });
          const hashes = await this.loadSourceHashes();
          delete hashes[oldKey];
          // Deleting the old casing can remove the new file on a
          // case-insensitive backend.
          if ((await this.backend.read(this.sourcePathFor(nextPath))) === null) {
            await this.exportPageSource(id);
          }
          await this.saveSourceHashes();
        }
      }
    }

    const clearedAliases = new Set(aliasKeys);
    if (moving) clearedAliases.add(oldPath);
    this.clearPathAliases(clearedAliases);
    await this.flush();

    return this.getPage(id) ?? meta;
  }

  /**
   * Flips a page between document and notebook. The source is untouched:
   * `//%` attributes are plain comments in a document, so nothing is deleted
   * behind the editor's back.
   */
  async updatePageKind(id: string, kind: PageKind): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);
    if (!meta || meta.kind === kind) return;

    meta.kind = kind;
    meta.updatedAt = Date.now();
    this.writePageMeta(meta);
  }

  /** Moves a page into a category, or out of one when `categoryId` is null. */
  async updatePageCategory(id: string, categoryId: string | null): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);
    if (!meta) return;

    // A stale id would hide the page from both the category groups and the
    // uncategorized list, so anything unknown reads as "no category".
    const known =
      categoryId !== null && this.listCategories().some((category) => category.id === categoryId);
    const next = known ? categoryId : null;
    if (meta.categoryId === next) return;

    meta.categoryId = next;
    meta.updatedAt = Date.now();
    this.writePageMeta(meta);
  }

  /** Updates tags, aliases, summary, language, and cover. */
  async updatePageDetails(id: string, patch: PageDetailsPatch): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);
    if (!meta) return;

    const nextTags = patch.tags === undefined ? meta.tags : normalizeTags(patch.tags);
    const nextAliases =
      patch.aliases === undefined ? (meta.aliases ?? []) : normalizeAliases(patch.aliases);
    const nextDescription =
      patch.description === undefined
        ? (meta.description ?? "")
        : normalizeDescription(patch.description);
    const nextLang = patch.lang === undefined ? (meta.lang ?? null) : normalizeLang(patch.lang);
    const nextCover =
      patch.cover === undefined ? (meta.cover ?? null) : normalizeCover(patch.cover);
    const changed =
      JSON.stringify(nextTags) !== JSON.stringify(meta.tags) ||
      JSON.stringify(nextAliases) !== JSON.stringify(meta.aliases ?? []) ||
      nextDescription !== (meta.description ?? "") ||
      nextLang !== (meta.lang ?? null) ||
      nextCover !== (meta.cover ?? null);
    if (!changed) return;

    meta.tags = nextTags;
    meta.aliases = nextAliases;
    meta.description = nextDescription;
    meta.lang = nextLang;
    meta.cover = nextCover;
    meta.updatedAt = Date.now();
    this.writePageMeta(meta);
  }

  /** Lichen export bindings for one signed-in account. */
  getLichenBinding(accountDid: string): LichenAccountBinding | undefined {
    const integrations = this.doc.getMap("integrations");
    const lichen = integrations.get("lichen") as LoroMap | undefined;
    if (!lichen) return undefined;
    const account = lichen.get(accountDid) as LoroMap | undefined;
    if (!account) return undefined;

    const pagesMap = account.get("pages") as LoroMap | undefined;
    const pages: Record<string, LichenPageBinding> = {};
    if (pagesMap) {
      for (const key of pagesMap.keys() as string[]) {
        const map = pagesMap.get(key) as LoroMap | undefined;
        if (map) pages[key] = map.toJSON() as LichenPageBinding;
      }
    }
    const wikiMap = account.get("wiki") as LoroMap | undefined;

    return {
      ...(wikiMap ? { wiki: wikiMap.toJSON() as LichenWikiTarget } : {}),
      pages,
    };
  }

  /** Sets or clears the Lichen wiki target for an account. */
  setLichenTarget(accountDid: string, wiki: LichenWikiTarget | null): void {
    this.assertWritable();
    const account = this.lichenAccountMap(accountDid, wiki !== null);
    if (!account) return;
    if (!wiki) {
      account.delete("wiki");
    } else {
      const map = account.ensureMergeableMap("wiki");
      map.set("uri", wiki.uri);
      map.set("did", wiki.did);
      map.set("slug", wiki.slug);
      map.set("name", wiki.name);
    }
    this.doc.commit();
  }

  setLichenPageBinding(accountDid: string, pageId: string, binding: LichenPageBinding): void {
    this.assertWritable();
    const account = this.lichenAccountMap(accountDid, true);
    if (!account) return;
    const pages = account.ensureMergeableMap("pages");
    const map = pages.ensureMergeableMap(pageId);
    map.set("noteUri", binding.noteUri);
    map.set("slug", binding.slug);
    map.set("updatedAt", binding.updatedAt);
    for (const key of [
      "noteCreatedAt",
      "headRevisionUri",
      "pendingRevisionUri",
      "pendingContentHash",
      "pendingTitle",
      "contentHash",
      "title",
    ] as const) {
      const value = binding[key];
      if (value === undefined) map.delete(key);
      else map.set(key, value);
    }
    this.doc.commit();
  }

  deleteLichenPageBinding(accountDid: string, pageId: string): void {
    this.assertWritable();
    const account = this.lichenAccountMap(accountDid, false);
    if (!account) return;
    const pages = account.get("pages") as LoroMap | undefined;
    if (!pages) return;
    pages.delete(pageId);
    this.doc.commit();
  }

  private lichenAccountMap(accountDid: string, create: boolean): LoroMap | undefined {
    const integrations = this.doc.getMap("integrations");
    if (!create) {
      const lichen = integrations.get("lichen") as LoroMap | undefined;

      return lichen?.get(accountDid) as LoroMap | undefined;
    }
    const lichen = integrations.ensureMergeableMap("lichen");

    return lichen.ensureMergeableMap(accountDid);
  }

  /** Sets the publish state after a successful publish/unpublish. */
  async setPagePublished(
    id: string,
    publishedAt: number | null,
    publishUri: string | null,
  ): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);
    if (!meta) return;

    meta.publishedAt = publishedAt;
    meta.publishUri = publishUri;
    meta.updatedAt = Date.now();
    this.writePageMeta(meta);
  }

  async deletePage(id: string): Promise<void> {
    this.assertWritable();
    const meta = this.getPage(id);

    this.doc.getMap("pages").delete(id);
    this.doc.commit();
    const remaining = meta
      ? this.listPages().find((page) => canonicalPath(page.path) === canonicalPath(meta.path))
      : undefined;

    // Keep workspace and chat context on the surviving record.
    if (this.getSettings().homePageId === id) {
      this.updateSettings({ homePageId: remaining?.id ?? null });
    }
    for (const chat of this.listChats()) {
      if (chat.pageId === id) this.updateChat(chat.id, { pageId: remaining?.id ?? null });
    }

    this.pageUndoManagers.get(id)?.clear();
    this.pageUndoManagers.delete(id);
    const pageDoc = this.pageDocs.get(id);
    if (pageDoc) {
      this.dirtyDocs.delete(pageDoc);
      this.pageIdForDoc.delete(pageDoc);
    }
    this.pageDocs.delete(id);
    await this.backend.delete(pagePath(this.workspaceId, id));

    if (meta) {
      if (remaining) {
        await this.exportPageSource(remaining.id);
      } else {
        await this.backend.delete(this.sourcePathFor(meta.path)).catch(() => {
          // A missing mirror is fine. The page is what matters.
        });
      }
      if (this.sourceHashes && !remaining) {
        delete this.sourceHashes[canonicalPath(meta.path)];
        await this.saveSourceHashes();
      }
    }
  }

  private uniquePath(path: string): string {
    const root = pathSegments(path)[0] ?? "";
    if ((RESERVED_ROOTS as readonly string[]).includes(root.toLowerCase())) {
      throw new Error(`Page paths cannot start with ${root}/; that directory belongs to the app.`);
    }

    const existing = new Set(this.listPages().map((page) => pathKey(page.path)));
    if (!existing.has(pathKey(path))) return path;

    const dot = path.lastIndexOf(".");
    const stem = dot === -1 ? path : path.slice(0, dot);
    const ext = dot === -1 ? "" : path.slice(dot);

    for (let i = 2; ; i++) {
      const candidate = `${stem}-${i}${ext}`;
      if (!existing.has(pathKey(candidate))) return candidate;
    }
  }

  listCategories(): Category[] {
    // Manual order first. Categories without one keep their list position.
    return (this.doc.getList("categories").toJSON() as Category[])
      .map((category, index) => ({ category, index }))
      .sort((a, b) => (a.category.order ?? a.index) - (b.category.order ?? b.index))
      .map(({ category }) =>
        isCategoryHue(category.color) ? category : { ...category, color: undefined },
      );
  }

  /** Writes a manual order. Callers pass every category id in its new order. */
  reorderCategories(ids: readonly string[]): void {
    if (this.readOnly) return;
    const list = this.doc.getList("categories");
    const positions = new Map<string, number>();
    (list.toJSON() as Category[]).forEach((category, index) => positions.set(category.id, index));

    ids.forEach((id, order) => {
      const index = positions.get(id);
      if (index === undefined) return;
      const map = list.get(index) as LoroMap | undefined;
      map?.set("order", order);
    });

    this.doc.commit();
  }

  async addCategory(name: string): Promise<Category> {
    this.assertWritable();
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Category name is empty");

    const category: Category = { id: slugify(trimmed), name: trimmed };
    if (this.listCategories().some((c) => c.id === category.id)) return category;

    const list = this.doc.getList("categories");
    const map = list.insertContainer(list.length, new this.loro.LoroMap()) as LoroMap;
    map.set("id", category.id);
    map.set("name", category.name);
    this.doc.commit();

    return category;
  }

  /** Sets or clears a category's palette hue token. Null derives from the id. */
  async setCategoryColor(id: string, color: CategoryHue | null): Promise<void> {
    this.assertWritable();
    if (color !== null && !isCategoryHue(color)) {
      throw new Error(`Unknown category color "${String(color)}"`);
    }

    const list = this.doc.getList("categories");
    const index = (list.toJSON() as Category[]).findIndex((category) => category.id === id);
    const map = index < 0 ? undefined : (list.get(index) as LoroMap | undefined);
    if (!map) return;

    if (color === null) map.delete("color");
    else map.set("color", color);
    this.doc.commit();
  }

  async removeCategory(id: string): Promise<void> {
    this.assertWritable();
    const list = this.doc.getList("categories");
    const value: Category[] = list.toJSON();

    for (let i = value.length - 1; i >= 0; i--) {
      if (value[i]!.id === id) list.delete(i, 1);
    }

    for (const page of this.listPages()) {
      if (page.categoryId === id) page.categoryId = null;
      this.writePageMeta(page);
    }

    this.doc.commit();
  }

  /** Returns the daily note for `date` (YYYY-MM-DD), creating it when missing. */
  async createDailyNote(date: string): Promise<PageMeta> {
    this.assertWritable();
    const path = `daily/${date}.typ`;
    const existing = this.listPages().find((page) => page.path === path);
    if (existing) return existing;

    // The template is plain Typst: its title and neighbor links come from the
    // prelude's `note` at compile time, so a note created before
    // its next day still links to it once that day exists.
    return this.createPage({
      title: this.formatDate(date),
      path,
      content: this.getSettings().dailyNoteTemplate,
    });
  }

  /** Locale-aware title: "Wednesday, Sep 16, 2026" in the workspace locale. */
  private formatDate(date: string): string {
    const settings = this.getSettings();
    const locale = settings.locale && settings.locale !== "auto" ? settings.locale : undefined;
    try {
      return new Intl.DateTimeFormat(locale, {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${date}T00:00:00Z`));
    } catch {
      return date;
    }
  }

  private shiftDate(date: string, days: number): string {
    const parsed = new Date(`${date}T00:00:00Z`);
    parsed.setUTCDate(parsed.getUTCDate() + days);

    return parsed.toISOString().slice(0, 10);
  }

  private async readDoc(path: string): Promise<LoroDoc> {
    const { LoroDoc } = await loadLoro();
    const bytes = await this.backend.read(path);

    return bytes ? LoroDoc.fromSnapshot(bytes) : new LoroDoc();
  }

  private async openPageDoc(pageId: string): Promise<LoroDoc> {
    const cached = this.pageDocs.get(pageId);
    if (cached) return cached;

    const path = pagePath(this.workspaceId, pageId);
    const doc = await this.readDoc(path);

    this.pageDocs.set(pageId, doc);
    this.pathForDoc.set(doc, path);
    this.pageIdForDoc.set(doc, pageId);
    this.pageUndoManagers.set(
      pageId,
      new this.loro.UndoManager(doc, {
        mergeInterval: PAGE_UNDO_MERGE_MS,
        maxUndoSteps: PAGE_UNDO_MAX_STEPS,
        maxUndoBytes: PAGE_UNDO_MAX_BYTES,
        excludeOriginPrefixes: PAGE_UNDO_EXCLUDED_ORIGINS,
      }),
    );

    doc.subscribe((batch) => {
      this.scheduleSave(doc);
      this.emitPageText(pageId, batch);
      this.scheduleCommit(pageId);
    });

    return doc;
  }

  private async openPluginDoc(instanceId: string): Promise<LoroDoc> {
    const cached = this.pluginDocs.get(instanceId);
    if (cached) return cached;

    const path = pluginPath(this.workspaceId, instanceId);
    const doc = await this.readDoc(path);

    this.pluginDocs.set(instanceId, doc);
    this.pathForDoc.set(doc, path);

    doc.subscribe((batch) => {
      this.scheduleSave(doc);
      this.emitPlugin(
        instanceId,
        batch.events.map((event) => event.path),
      );
      this.scheduleCommit(pluginDocId(instanceId));
    });

    return doc;
  }

  private async openChatDoc(threadId: string): Promise<LoroDoc> {
    const cached = this.chatDocs.get(threadId);
    if (cached) return cached;

    const path = chatPath(this.workspaceId, threadId);
    const doc = await this.readDoc(path);

    this.chatDocs.set(threadId, doc);
    this.pathForDoc.set(doc, path);

    doc.subscribe((batch) => {
      this.scheduleSave(doc);
      this.emitChat(
        threadId,
        batch.events.map((event) => event.path),
      );
      this.scheduleCommit(chatDocId(threadId));
    });

    return doc;
  }

  getPageText(pageId: string): string {
    const doc = this.pageDocs.get(pageId);
    if (!doc) return "";

    return doc.getText("content").toString();
  }

  /** Opens the page doc if needed, then returns its content. */
  async loadPageText(pageId: string): Promise<string> {
    await this.openPageDoc(pageId);

    return this.getPageText(pageId);
  }

  /**
   * Replaces the whole document. This is a deliberate replacement for writers
   * that own the file (source import, a seed script), not the editor save
   * path: `content.update` diffs against the live doc, so text another device
   * added since the caller read it is deleted.
   */
  async setPageText(pageId: string, text: string): Promise<void> {
    this.assertWritable();
    const doc = await this.openPageDoc(pageId);
    const content = doc.getText("content");
    if (content.toString() === text) return;

    content.update(text);
    doc.commit({ origin: "system" });
  }

  /**
   * Replaces the whole document only while it still matches `expected`.
   * Source import uses this so a keystroke between reading the file and
   * writing it makes the doc win instead of being deleted.
   */
  private replacePageTextIfCurrent(pageId: string, expected: string, text: string): boolean {
    if (this.readOnly) return false;
    const doc = this.pageDocs.get(pageId);
    if (!doc) return false;

    const content = doc.getText("content");
    if (content.toString() !== expected) return false;
    if (content.toString() === text) return true;

    content.update(text);
    doc.commit({ origin: "system" });

    return true;
  }

  /**
   * Applies one editor transaction to the page text. Changes are in the
   * coordinates of the document before the transaction; they are applied from
   * the end so earlier positions stay valid.
   *
   * Returns false when the page doc is not open or a range is out of bounds,
   * so the caller can fall back to a full-text write.
   */
  applyPageTextChanges(
    pageId: string,
    changes: readonly PageTextChange[],
    origin = "editor",
  ): boolean {
    if (this.readOnly) return false;
    const doc = this.pageDocs.get(pageId);
    if (!doc) return false;

    const content = doc.getText("content");
    const length = content.length;
    for (const change of changes) {
      if (
        change.from < 0 ||
        change.to < change.from ||
        change.to > length ||
        change.from > length
      ) {
        return false;
      }
    }

    let applied = false;
    for (let index = changes.length - 1; index >= 0; index--) {
      const change = changes[index]!;
      if (change.from === change.to && change.insert === "") continue;
      content.splice(change.from, change.to - change.from, change.insert);
      applied = true;
    }
    if (applied) doc.commit({ origin });

    return true;
  }

  /** Whether the page has an undo step from this peer's editor edits. */
  canUndoPageText(pageId: string): boolean {
    const undo = this.pageUndoManagers.get(pageId);

    return Boolean(undo && !this.readOnly && undo.canUndo());
  }

  /** Whether the page has a redo step from this peer's editor edits. */
  canRedoPageText(pageId: string): boolean {
    const undo = this.pageUndoManagers.get(pageId);

    return Boolean(undo && !this.readOnly && undo.canRedo());
  }

  undoPageText(pageId: string): boolean {
    const undo = this.pageUndoManagers.get(pageId);
    if (!undo || this.readOnly) return false;

    return undo.undo();
  }

  redoPageText(pageId: string): boolean {
    const undo = this.pageUndoManagers.get(pageId);
    if (!undo || this.readOnly) return false;

    return undo.redo();
  }

  /** Drops this page's undo/redo stack when its editor session ends. */
  clearPageUndo(pageId: string): void {
    this.pageUndoManagers.get(pageId)?.clear();
  }

  /**
   * Inserts text at an offset, clamped to the document. Plugins use this when
   * no editor is mounted: the page was left in a plugin pane, but the caret
   * position is still known. Returns the text after the insert.
   */
  async insertPageText(pageId: string, position: number, text: string): Promise<string> {
    this.assertWritable();
    const doc = await this.openPageDoc(pageId);
    const content = doc.getText("content");
    const at = Math.max(0, Math.min(position, content.length));

    content.insert(at, text);
    doc.commit({ origin: "system" });

    return content.toString();
  }

  /**
   * Appends a block to a page. Reading and inserting happen in one turn, so a
   * keystroke cannot land between them and get deleted by a stale write.
   * Returns the text after the append.
   */
  async appendPageText(pageId: string, text: string): Promise<string> {
    this.assertWritable();
    const doc = await this.openPageDoc(pageId);
    const content = doc.getText("content");
    const current = content.toString();
    const separator = current === "" || current.endsWith("\n") ? "" : "\n";

    content.insert(content.length, `${separator}${text}\n`);
    doc.commit({ origin: "system" });

    return content.toString();
  }

  /**
   * Subscribe to changes of the page's `content` text. Each event carries the
   * delta Loro applied, so an open editor can mirror the change instead of
   * replacing its buffer from a string.
   */
  async onPageTextChange(
    pageId: string,
    listener: (event: PageTextEvent) => void,
  ): Promise<() => void> {
    await this.openPageDoc(pageId);
    let listeners = this.pageTextListeners.get(pageId);
    if (!listeners) {
      listeners = new Set();
      this.pageTextListeners.set(pageId, listeners);
    }
    listeners.add(listener);

    return () => listeners.delete(listener);
  }

  /**
   * Fires once per debounced commit batch with the doc id that changed. The
   * sync engine exports an update per batch from here. A crash between
   * commits loses nothing because exports are relative to the last exported
   * version, not to a queue of snapshots.
   */
  onLocalCommit(listener: (docId: string) => void): () => void {
    this.commitListeners.add(listener);

    return () => this.commitListeners.delete(listener);
  }

  /**
   * Fires after a blob write or delete. Asset sync uses this to upload new
   * bytes without polling the whole blob tree, and a remote import also fires
   * it so the sync layer can skip the echo.
   */
  onBlobChange(listener: (hash: string, change: "put" | "delete") => void): () => void {
    this.blobListeners.add(listener);

    return () => this.blobListeners.delete(listener);
  }

  private emitBlob(hash: string, change: "put" | "delete"): void {
    for (const listener of this.blobListeners) listener(hash, change);
  }

  /** docId space: workspace id, page ids, `plugin:<id>` and `chat:<id>` docs. */
  async getDocById(docId: string): Promise<LoroDoc | null> {
    if (docId === this.syncId || docId === this.workspaceId) return this.doc;

    // A remote snapshot or update can arrive before the workspace document
    // that registers the page, plugin, or chat. Open the target doc anyway:
    // the data is already part of this space, and the metadata will catch up.
    const instanceId = pluginInstanceOf(docId);
    if (instanceId !== null) return this.openPluginDoc(instanceId);

    const threadId = chatIdOf(docId);
    if (threadId !== null) return this.openChatDoc(threadId);

    return this.openPageDoc(docId);
  }

  async listDocIds(): Promise<string[]> {
    const ids = [this.syncId];
    for (const page of this.listPages()) ids.push(page.id);
    for (const instance of this.listPluginInstances()) ids.push(pluginDocId(instance.id));
    for (const thread of this.listChats()) ids.push(chatDocId(thread.id));

    return ids;
  }

  /**
   * Exports local changes since `sinceVersion` (null = from the beginning).
   * Returns null when nothing changed. Version strings are
   * `JSON.stringify(Object.fromEntries(versionVector))`, matching how the
   * sync engine compares them.
   */
  async exportUpdatesSince(
    docId: string,
    sinceVersion: string | null,
  ): Promise<{ bytes: Uint8Array; version: string } | null> {
    const doc = await this.getDocById(docId);
    if (!doc) return null;

    const since = sinceVersion ? this.versionFromJson(sinceVersion) : null;
    const bytes = doc.export({
      mode: "update",
      ...(since ? { from: since } : {}),
    });
    if (bytes.length === 0 && sinceVersion === null) return null;

    if (sinceVersion !== null && bytes.length === 0) return null;

    return { bytes, version: this.versionToJson(doc) };
  }

  async exportDocSnapshot(docId: string): Promise<{ bytes: Uint8Array; version: string }> {
    const doc = await this.getDocById(docId);
    if (!doc) throw new Error(`No doc named ${docId}`);

    return {
      bytes: doc.export({ mode: "snapshot" }),
      version: this.versionToJson(doc),
    };
  }

  async importDocBytes(docId: string, bytes: Uint8Array): Promise<void> {
    const doc = await this.getDocById(docId);
    if (!doc) {
      // A remote update for a page we have never opened: the page registry
      // decides what exists, so this is a no-op rather than a ghost doc.
      return;
    }

    if (bytes.length === 0) return;

    doc.import(bytes);
  }

  async getDocVersion(docId: string): Promise<string> {
    const doc = await this.getDocById(docId);
    if (!doc) return "";

    return this.versionToJson(doc);
  }

  private versionToJson(doc: LoroDoc): string {
    const vv = doc.version();

    return JSON.stringify(Object.fromEntries(vv.toJSON()));
  }

  private versionFromJson(json: string): VersionVector {
    const { VersionVector } = this.loro;
    try {
      const entries = Object.entries(JSON.parse(json) as Record<string, number>);

      return VersionVector.parseJSON(new Map(entries.map(([k, v]) => [k as never, v])));
    } catch {
      // The wasm binding requires the argument (even for "none"). Undefined
      // means an empty vector.
      return new VersionVector(undefined);
    }
  }

  /** Assets map: reference path -> blob metadata. Written when media is used. */
  getAssets(pageId: string): Record<string, AssetMeta> {
    const doc = this.pageDocs.get(pageId);
    if (!doc) return {};

    const map = doc.getMap("assets");
    const out: Record<string, AssetMeta> = {};
    for (const key of map.keys() as string[]) {
      const value = map.get(key);
      if (!value || typeof value !== "object") continue;

      // Mergeable children read back as LoroMap. Plain values are already data.
      const plain =
        typeof (value as LoroMap).toJSON === "function"
          ? (value as LoroMap).toJSON()
          : (value as unknown);
      out[key] = plain as AssetMeta;
    }

    return out;
  }

  async setAsset(pageId: string, ref: string, asset: AssetMeta): Promise<void> {
    const doc = await this.openPageDoc(pageId);
    const map = doc.getMap("assets");
    const entry = map.ensureMergeableMap(ref);
    for (const [key, value] of Object.entries(asset)) entry.set(key, value);
    doc.commit({ origin: "system" });
  }

  async removeAsset(pageId: string, ref: string): Promise<void> {
    const doc = await this.openPageDoc(pageId);
    doc.getMap("assets").delete(ref);
    doc.commit({ origin: "system" });
  }

  /** Typed sections extracted from the Typst AST, stored per page doc. */
  getSections(pageId: string): Section[] {
    const doc = this.pageDocs.get(pageId);
    if (!doc) return [];

    return doc.getList("sections").toJSON() as Section[];
  }

  async setSections(pageId: string, sections: Section[]): Promise<void> {
    const doc = await this.openPageDoc(pageId);
    const list = doc.getList("sections");
    for (let i = list.length - 1; i >= 0; i--) list.delete(i, 1);
    for (const section of sections) {
      const map = list.insertContainer(list.length, new this.loro.LoroMap()) as LoroMap;
      for (const [k, v] of Object.entries(section)) map.set(k, v);
    }
    doc.commit({ origin: "system" });
  }

  //
  // Installed plugins and their instances live in the workspace doc, so the
  // registry syncs like pages and categories. Instance data lives in its own
  // doc (`plugin:<instanceId>`), which the sync engine already handles
  // generically through listDocIds/getDocById.

  listPluginInstalls(): PluginInstall[] {
    const plugins = this.doc.getMap("plugins");
    const list: PluginInstall[] = [];

    for (const id of plugins.keys() as string[]) {
      const install = this.readPluginInstall(id);
      if (install) list.push(install);
    }

    return list.sort((a, b) => a.installedAt - b.installedAt);
  }

  getPluginInstall(id: string): PluginInstall | undefined {
    return this.readPluginInstall(id);
  }

  setPluginInstall(install: PluginInstall): void {
    if (this.readOnly) return;
    const plugins = this.doc.getMap("plugins");
    const map = plugins.ensureMergeableMap(install.id);
    map.set("id", install.id);
    map.set("version", install.version);
    map.set("enabled", install.enabled);
    map.set("source", install.source);
    map.set("installedAt", install.installedAt);
    map.set("manifest", install.manifest);
    for (const key of ["origin", "release", "sha256"] as const) {
      const value = install[key];
      if (value) map.set(key, value);
      else map.delete(key);
    }
    this.doc.commit();
  }

  /** Removes the install and every instance that belongs to it. */
  async uninstallPlugin(pluginId: string): Promise<void> {
    this.assertWritable();
    for (const instance of this.listPluginInstances()) {
      if (instance.pluginId === pluginId) await this.deletePluginInstance(instance.id);
    }

    this.doc.getMap("plugins").delete(pluginId);
    this.doc.commit();
  }

  listPluginInstances(): PluginInstance[] {
    const instances = this.doc.getMap("instances");
    const list: PluginInstance[] = [];

    for (const id of instances.keys() as string[]) {
      const map = instances.get(id) as LoroMap | undefined;
      if (!map || map.isDeleted()) continue;
      list.push(map.toJSON() as PluginInstance);
    }

    return list.sort((a, b) => a.createdAt - b.createdAt);
  }

  getPluginInstance(id: string): PluginInstance | undefined {
    const map = this.doc.getMap("instances").get(id) as LoroMap | undefined;
    if (!map || map.isDeleted()) return undefined;

    return map.toJSON() as PluginInstance;
  }

  async createPluginInstance(input: {
    pluginId: string;
    title: string;
    icon?: string;
    config?: Record<string, unknown>;
  }): Promise<PluginInstance> {
    this.assertWritable();
    const instance: PluginInstance = {
      id: createId((id) => this.getPluginInstance(id) !== undefined),
      pluginId: input.pluginId,
      title: input.title,
      icon: input.icon ?? "",
      config: JSON.stringify(input.config ?? {}),
      createdAt: Date.now(),
    };

    this.writePluginInstance(instance);
    await this.openPluginDoc(instance.id);

    return instance;
  }

  async updatePluginInstance(
    id: string,
    patch: Partial<Pick<PluginInstance, "title" | "icon" | "config">>,
  ): Promise<void> {
    this.assertWritable();
    const instance = this.getPluginInstance(id);
    if (!instance) return;

    this.writePluginInstance({ ...instance, ...patch });
  }

  async deletePluginInstance(id: string): Promise<void> {
    this.assertWritable();
    this.doc.getMap("instances").delete(id);
    this.doc.commit();

    const doc = this.pluginDocs.get(id);
    if (doc) this.dirtyDocs.delete(doc);
    this.pluginDocs.delete(id);
    await this.backend.delete(pluginPath(this.workspaceId, id));
  }

  private readPluginInstall(id: string): PluginInstall | undefined {
    const map = this.doc.getMap("plugins").get(id) as LoroMap | undefined;
    if (!map || map.isDeleted()) return undefined;

    return map.toJSON() as PluginInstall;
  }

  private writePluginInstance(instance: PluginInstance): void {
    const instances = this.doc.getMap("instances");
    const map = instances.ensureMergeableMap(instance.id);
    map.set("id", instance.id);
    map.set("pluginId", instance.pluginId);
    map.set("title", instance.title);
    map.set("icon", instance.icon);
    map.set("config", instance.config);
    map.set("createdAt", instance.createdAt);
    this.doc.commit();
  }

  /** Materializes every collection as arrays of plain records for the plugin. */
  async readPluginState(instanceId: string): Promise<PluginState> {
    if (!this.getPluginInstance(instanceId)) return {};

    const doc = await this.openPluginDoc(instanceId);
    const collections = doc.getMap("collections");
    const state: PluginState = {};

    for (const name of collections.keys() as string[]) {
      const collection = collections.get(name) as LoroMap | undefined;
      if (!collection) continue;

      const records: PluginRecord[] = [];
      for (const id of collection.keys() as string[]) {
        const record = collection.get(id) as LoroMap | undefined;
        if (!record || record.isDeleted()) continue;
        records.push({ id, ...(record.toJSON() as Record<string, unknown>) });
      }
      state[name] = records;
    }

    return state;
  }

  /**
   * Applies one render's patch ops. Fields are validated by the caller: this
   * layer only knows collections, record ids, and scalar values.
   */
  async applyPluginPatch(instanceId: string, ops: PluginPatchOp[]): Promise<void> {
    this.assertWritable();
    if (ops.length === 0) return;

    const doc = await this.openPluginDoc(instanceId);
    const collections = doc.getMap("collections");

    for (const op of ops) {
      const collection = collections.ensureMergeableMap(op.collection);

      if (op.op === "append") {
        const map = collection.ensureMergeableMap(op.record.id);
        for (const [key, value] of Object.entries(op.record)) {
          if (key === "id" || value === undefined) continue;
          map.set(key, value);
        }
        continue;
      }

      if (op.op === "remove") {
        collection.delete(op.id);
        continue;
      }

      const map = collection.ensureMergeableMap(op.id);

      if (op.op === "set") {
        map.set(op.key, op.value);
      } else if (op.op === "merge") {
        for (const [key, value] of Object.entries(op.record)) {
          if (value === undefined) continue;
          map.set(key, value);
        }
      } else if (op.op === "inc") {
        const current = map.get(op.key);
        map.set(op.key, (typeof current === "number" ? current : 0) + op.value);
      }
    }

    doc.commit();
  }

  async onPluginDocChange(
    instanceId: string,
    listener: (paths: LoroPath[]) => void,
  ): Promise<() => void> {
    await this.openPluginDoc(instanceId);
    let listeners = this.pluginListeners.get(instanceId);
    if (!listeners) {
      listeners = new Set();
      this.pluginListeners.set(instanceId, listeners);
    }
    listeners.add(listener);

    return () => listeners.delete(listener);
  }

  //
  // Thread metadata is a record in the workspace doc's `chats` map. Messages
  // live in the thread's own doc (`chat:<threadId>`). The sync engine already
  // walks listDocIds/getDocById, so threads sync like page and plugin docs.

  listChats(): ChatThread[] {
    const chats = this.doc.getMap("chats");
    const list: ChatThread[] = [];

    for (const id of chats.keys() as string[]) {
      const chat = this.readChat(id);
      if (chat) list.push(chat);
    }

    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getChat(id: string): ChatThread | undefined {
    return this.readChat(id);
  }

  private readChat(id: string): ChatThread | undefined {
    const map = this.doc.getMap("chats").get(id) as LoroMap | undefined;
    if (!map || map.isDeleted()) return undefined;

    return map.toJSON() as ChatThread;
  }

  private writeChat(thread: ChatThread): void {
    const chats = this.doc.getMap("chats");
    const map = chats.ensureMergeableMap(thread.id);
    map.set("id", thread.id);
    map.set("title", thread.title);
    map.set("providerId", thread.providerId);
    map.set("model", thread.model);
    map.set("pageId", thread.pageId);
    map.set("createdAt", thread.createdAt);
    map.set("updatedAt", thread.updatedAt);
    this.doc.commit();
  }

  async createChat(input: {
    title?: string;
    providerId?: string | null;
    model?: string | null;
    pageId?: string | null;
  }): Promise<ChatThread> {
    this.assertWritable();
    const now = Date.now();
    const thread: ChatThread = {
      id: createId((id) => this.getChat(id) !== undefined),
      title: input.title?.trim() || "New chat",
      providerId: input.providerId ?? null,
      model: input.model ?? null,
      pageId: input.pageId ?? null,
      createdAt: now,
      updatedAt: now,
    };

    this.writeChat(thread);
    await this.openChatDoc(thread.id);

    return thread;
  }

  updateChat(
    id: string,
    patch: Partial<Pick<ChatThread, "title" | "providerId" | "model" | "pageId">>,
  ): void {
    if (this.readOnly) return;
    const thread = this.getChat(id);
    if (!thread) return;

    this.writeChat({ ...thread, ...patch, updatedAt: Date.now() });
  }

  async deleteChat(id: string): Promise<void> {
    this.assertWritable();
    this.doc.getMap("chats").delete(id);
    this.doc.commit();

    const doc = this.chatDocs.get(id);
    if (doc) this.dirtyDocs.delete(doc);
    this.chatDocs.delete(id);
    await this.backend.delete(chatPath(this.workspaceId, id));
  }

  private readChatMessage(id: string, map: LoroMap): ChatMessage {
    const plain = map.toJSON() as Record<string, unknown>;

    return {
      id,
      role: plain.role === "user" ? "user" : "assistant",
      seq: typeof plain.seq === "number" ? plain.seq : 0,
      source: typeof plain.source === "string" ? plain.source : "",
      status:
        typeof plain.status === "string" ? (plain.status as ChatMessage["status"]) : "streaming",
      providerId: typeof plain.providerId === "string" ? plain.providerId : null,
      model: typeof plain.model === "string" ? plain.model : null,
      createdAt: typeof plain.createdAt === "number" ? plain.createdAt : 0,
      updatedAt: typeof plain.updatedAt === "number" ? plain.updatedAt : 0,
      repairOf: typeof plain.repairOf === "string" ? plain.repairOf : null,
      diagnostics: decodeJson<ChatMessage["diagnostics"]>(plain.diagnostics, []),
      tools: decodeJson<ChatMessage["tools"]>(plain.tools, []),
      error: typeof plain.error === "string" ? plain.error : null,
    };
  }

  private writeChatMessage(threadId: string, message: ChatMessage): void {
    const messages = this.getChatDocMessages(threadId);
    const map = messages.ensureMergeableMap(message.id);
    map.set("id", message.id);
    map.set("role", message.role);
    map.set("seq", message.seq);
    map.set("source", message.source);
    map.set("status", message.status);
    map.set("providerId", message.providerId);
    map.set("model", message.model);
    map.set("createdAt", message.createdAt);
    map.set("updatedAt", message.updatedAt);
    map.set("repairOf", message.repairOf);
    map.set("diagnostics", encodeSetting(message.diagnostics));
    map.set("tools", encodeSetting(message.tools));
    map.set("error", message.error);
  }

  private getChatDocMessages(threadId: string): LoroMap {
    const doc = this.chatDocs.get(threadId);
    if (!doc) throw new Error(`Chat doc ${threadId} is not open`);

    return doc.getMap("messages");
  }

  async readChatMessages(threadId: string): Promise<ChatMessage[]> {
    const doc = await this.openChatDoc(threadId);
    const messages = doc.getMap("messages");
    const list: ChatMessage[] = [];

    for (const id of messages.keys() as string[]) {
      const map = messages.get(id) as LoroMap | undefined;
      if (!map || map.isDeleted()) continue;
      list.push(this.readChatMessage(id, map));
    }

    return list.sort((a, b) => a.seq - b.seq);
  }

  async appendChatMessage(threadId: string, message: ChatMessage): Promise<void> {
    this.assertWritable();
    const doc = await this.openChatDoc(threadId);
    this.writeChatMessage(threadId, message);
    doc.commit();

    const thread = this.getChat(threadId);
    if (thread) {
      this.writeChat({
        ...thread,
        updatedAt: Date.now(),
        // The first user turn names the thread after its first line.
        title:
          thread.title === "New chat" && message.role === "user" && message.source.trim()
            ? message.source.trim().split("\n")[0]!.slice(0, 80)
            : thread.title,
      });
    }
  }

  async updateChatMessage(
    threadId: string,
    messageId: string,
    patch: Partial<
      Pick<
        ChatMessage,
        | "source"
        | "status"
        | "providerId"
        | "model"
        | "diagnostics"
        | "tools"
        | "error"
        | "repairOf"
      >
    >,
  ): Promise<void> {
    this.assertWritable();
    const doc = await this.openChatDoc(threadId);
    const messages = doc.getMap("messages");
    const map = messages.get(messageId) as LoroMap | undefined;
    if (!map || map.isDeleted()) return;

    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === "diagnostics" || key === "tools") map.set(key, encodeSetting(value));
      else map.set(key, value);
    }
    map.set("updatedAt", Date.now());
    doc.commit();
  }

  async onChatDocChange(
    threadId: string,
    listener: (paths: LoroPath[]) => void,
  ): Promise<() => void> {
    await this.openChatDoc(threadId);
    let listeners = this.chatListeners.get(threadId);
    if (!listeners) {
      listeners = new Set();
      this.chatListeners.set(threadId, listeners);
    }
    listeners.add(listener);

    return () => listeners.delete(listener);
  }

  /**
   * Stores bytes under a truncated content address. Writing the same bytes
   * twice is a no-op. The first 16 hex chars of the SHA-256 give 64 bits of
   * address. If two different files ever land on the same address, the second
   * is stored under the full digest instead of aliasing the first.
   */
  async putBlob(bytes: Uint8Array): Promise<BlobEntry> {
    const full = await hashBytes(bytes);
    const id = blobId(full);
    const path = blobPath(this.workspaceId, id);
    const existing = await this.backend.stat(path).catch(() => null);

    if (existing) {
      const same = existing.size === bytes.byteLength && (await this.blobBytesMatch(path, bytes));
      if (same) {
        this.emitBlob(id, "put");

        return { hash: id, size: bytes.byteLength, modifiedAt: existing.modifiedAt };
      }

      // A birthday hit: keep the two files apart under the full digest.
      const fullPath = blobPath(this.workspaceId, full);
      const fullExisting = await this.backend.stat(fullPath).catch(() => null);
      if (!fullExisting) await this.backend.write(fullPath, bytes);
      this.emitBlob(full, "put");

      return {
        hash: full,
        size: bytes.byteLength,
        modifiedAt: fullExisting?.modifiedAt ?? Date.now(),
      };
    }

    await this.backend.write(path, bytes);
    this.emitBlob(id, "put");

    return { hash: id, size: bytes.byteLength, modifiedAt: Date.now() };
  }

  /** Byte comparison for an existing blob. The caller compares sizes first. */
  private async blobBytesMatch(path: string, bytes: Uint8Array): Promise<boolean> {
    const stored = await this.backend.read(path);
    if (!stored || stored.byteLength !== bytes.byteLength) return false;

    for (let index = 0; index < bytes.length; index += 1) {
      if (stored[index] !== bytes[index]) return false;
    }

    return true;
  }

  async getBlob(hash: string): Promise<Uint8Array | null> {
    if (!isBlobHash(hash)) return null;

    return this.backend.read(blobPath(this.workspaceId, hash));
  }

  async listBlobs(): Promise<BlobEntry[]> {
    const dir = `${this.root}/blobs`;
    let names: string[] = [];
    try {
      names = await this.backend.list(dir);
    } catch {
      return [];
    }

    const entries: BlobEntry[] = [];
    for (const name of names) {
      if (!isBlobHash(name)) continue;
      const stat = await this.backend.stat(`${dir}/${name}`).catch(() => null);
      if (!stat || stat.kind !== "file") continue;
      entries.push({
        hash: name,
        size: stat.size,
        modifiedAt: stat.modifiedAt,
      });
    }

    return entries.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  }

  async deleteBlob(hash: string): Promise<void> {
    if (!isBlobHash(hash)) return;

    await this.backend.delete(blobPath(this.workspaceId, hash));
    this.emitBlob(hash, "delete");
  }

  /** Blob hash -> page ids that mention it in source or asset records. */
  async findBlobReferences(): Promise<Map<string, string[]>> {
    const references = new Map<string, string[]>();
    const add = (hash: string, pageId: string) => {
      if (!isBlobHash(hash)) return;
      const list = references.get(hash) ?? [];
      if (!list.includes(pageId)) list.push(pageId);
      references.set(hash, list);
    };

    for (const page of this.listPages()) {
      const text = await this.loadPageText(page.id);
      for (const match of text.matchAll(/typbase\/blob\/([0-9a-f]{16,64})/g))
        add(match[1]!, page.id);

      for (const asset of Object.values(this.getAssets(page.id))) {
        if (asset.hash) add(asset.hash, page.id);
      }
    }

    return references;
  }

  private async seed(name = "My workspace"): Promise<void> {
    const welcome = [
      "= Welcome to Typbase",
      "",
      "Every page here is a Typst document, and the app reads them as data.",
      "The list below is live: this page asked the workspace for its pages.",
      "",
      '#let pages = typbase.query("pages")',
      "",
      "#for page in pages [",
      "  - #page.title (#typbase.page-link(page.id, page.path))",
      "]",
      "",
      "== Try this",
      "",
      "- Create a page with *+* next to Pages.",
      "- Open today's daily note from the sidebar.",
      '- Pull app data into a document: `#typbase.query("pages")` returns JSON.',
      '- Interactive link to another page: `#typbase.page-link("<id>")`',
      // '- Inline another page: `#typbase.embed("<id>")`.',
      "",
      // "== Around the app",
      // "",
      // "- *Sidebar*: daily notes, pages, plugins.",
      // "- *Toolbar*: view modes, formatting, export; Ctrl/Cmd+K searches.",
      // "- *Settings*: appearance, content, storage.",
      // "",
    ].join("\n");

    const home = await this.createPage({
      title: "Welcome",
      content: welcome,
    });

    this.updateSettings({
      name,
      homePageId: home.id,
      dailyNoteTemplate: DEFAULT_SETTINGS.dailyNoteTemplate,
      font: DEFAULT_SETTINGS.font,
      mathFont: DEFAULT_SETTINGS.mathFont,
      codeFont: null,
    });
  }

  private emitStructure(paths: LoroPath[]): void {
    for (const listener of this.structureListeners) listener();

    for (const entry of this.workspaceChangeListeners) {
      if (
        paths.some((changed) => entry.paths.some((declared) => pathsOverlap(declared, changed)))
      ) {
        entry.listener();
      }
    }
  }

  private emitPageText(pageId: string, batch: LoroEventBatch): void {
    const listeners = this.pageTextListeners.get(pageId);
    if (!listeners?.size) return;

    for (const event of batch.events) {
      if (event.diff.type !== "text") continue;
      if (event.path.length !== 1 || event.path[0] !== "content") continue;

      for (const listener of listeners) {
        listener({ delta: event.diff.diff, origin: batch.origin });
      }
    }
  }

  private emitPlugin(instanceId: string, paths: LoroPath[]): void {
    for (const listener of this.pluginListeners.get(instanceId) ?? []) listener(paths);
  }

  private emitChat(threadId: string, paths: LoroPath[]): void {
    for (const listener of this.chatListeners.get(threadId) ?? []) listener(paths);
  }

  /** Called on any workspace-level change (pages, categories, settings). */
  onStructureChange(listener: () => void): () => void {
    this.structureListeners.add(listener);

    return () => this.structureListeners.delete(listener);
  }

  /**
   * Called only when a container at or below one of `paths` changes in the
   * workspace doc. Empty paths mean any change. Use it instead of
   * `onStructureChange` when the listener reads a known part of the doc, so a
   * category rename does not invalidate a page list.
   */
  onWorkspaceChange(paths: readonly LoroPath[], listener: () => void): () => void {
    const entry = { paths, listener };
    this.workspaceChangeListeners.add(entry);

    return () => this.workspaceChangeListeners.delete(entry);
  }

  private scheduleSave(doc: LoroDoc): void {
    this.dirtyDocs.add(doc);

    // A max-wait window, not a resettable debounce: further changes while a
    // flush is pending do not push the deadline out, so continuous typing
    // still snapshots once per window instead of never.
    if (this.snapshotTimer) return;

    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = undefined;
      void this.flush();
    }, this.snapshotDebounceMs);
  }

  /** Debounced commit batch: one event per word of typing, exported by sync. */
  private scheduleCommit(docId: string): void {
    this.pendingCommits.add(docId);
    if (this.commitTimer) return;

    this.commitTimer = setTimeout(() => {
      this.commitTimer = undefined;
      const batch = [...this.pendingCommits];
      this.pendingCommits.clear();
      for (const listener of this.commitListeners) {
        for (const id of batch) listener(id);
      }
    }, this.snapshotDebounceMs);
  }
}
