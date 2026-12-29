import type { TypstRequest } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";
import type { InstalledPackage, PageMeta, QueryPage, Section } from "@typbase/typing";

import { pageStem, parseQueryPath } from "@typbase/typing";

import { effectiveLocale } from "~/composables/appLocale";
import { engineAvailable } from "~/lib/engineHealth";
import { getLinkIndex } from "~/lib/linkIndex";
import { extractLinksFallback, workspaceBacklinks } from "~/lib/links";
import { fetchPackageBytes, samePackage, specString } from "~/lib/packages";
import { pageContext, typstContextBinding } from "~/lib/pageContext";
import { getPluginSource, pluginSlugs } from "~/lib/plugins/registry";
import {
  createActivityReporter,
  describeRequest,
  type RequestActivity,
} from "~/lib/requestActivity";

interface TypstRequestHandler {
  (requests: TypstRequest[], spaceId: string): Promise<boolean> | boolean;
}

/** Plugin surfaces only see their own plugin data. Sites see a page allowlist. */
export interface RequestScope {
  pluginId?: string;
  /** False strips page content from the channel (no `pages.read`). */
  allowPages?: boolean;
  /**
   * The pages that exist in the public projection. Queries, embeds, sections,
   * daily notes, and backlinks are limited to this set so a public page cannot
   * pull private workspace text into its output.
   */
  pageIds?: ReadonlySet<string>;
  /**
   * Extra pages whose metadata is public in this projection but whose content
   * is not. Lets links point at already-published pages without exposing the
   * local source, sections, or embeds.
   */
  metadataPageIds?: ReadonlySet<string>;
  /** Site builds: plugin data needs the plugin's `site.publish` capability. */
  site?: boolean;
}

// Imported or included pages evaluate as their own module, so their source
// needs the generated library imports written in. The resolver picks the path
// for the active theme and fonts.
function modulePrelude(typbaseLibPath = "typbase/lib.typ"): string {
  return `#import "/${typbaseLibPath}" as typbase\n#import typbase: palette as theme, fonts\n`;
}

function embedPrelude(typbaseLibPath = "typbase/lib.typ", context = ""): string {
  const imports = modulePrelude(typbaseLibPath);

  return context ? `${imports}${context}\n` : imports;
}

/**
 * Answers the Typst engine's requests with workspace data.
 *
 * - `typbase/query/<kind>.json` file requests are synthesized JSON from the
 *   workspace (the `#typbase.query` stdlib loads them).
 * - `typbase/src/<id>.typ` source requests are other pages' content
 *   (the `#typbase.embed` stdlib includes them).
 * - `<page path>.typ` source requests are workspace pages imported or included
 *   as Typst modules.
 *
 * The inserted query files go stale when workspace data changes. Callers
 * `purge()` them and force a recompile.
 */
export interface TypstRequestService {
  handler: TypstRequestHandler;
  purge(): void;
  setCurrentPage(id: string | null): void;
}

/**
 * Raw payloads a request resolves to, without touching any wasm instance.
 * The editor service inserts them into its own TypstState. The publish
 * worker forwards them to the worker's instance.
 */
export type RequestPayload =
  | { type: "source"; path: string; text: string }
  | { type: "file"; path: string; bytes: Uint8Array }
  | { type: "package"; spec: InstalledPackage; bytes: Uint8Array };

export interface ResolveRequestOptions {
  /** Reports the request being resolved. Null when this pass settles. */
  onActivity?: (activity: RequestActivity | null) => void;
  /** Theme-specific stdlib path for embedded page sources. */
  typbaseLibPath?: string;
  /** Reports workspace pages whose sources the compile depends on. */
  onPageSource?: (pageId: string) => void;
}

export async function resolveRequestPayloads(
  requests: TypstRequest[],
  store: WorkspaceStore,
  currentPage: string | null,
  scope?: RequestScope,
  options: ResolveRequestOptions = {},
): Promise<RequestPayload[]> {
  try {
    return await collectRequestPayloads(requests, store, currentPage, scope, options);
  } finally {
    options.onActivity?.(null);
  }
}

function scopeLabel(scope: RequestScope | undefined): string {
  return scope?.site ? "site" : "export";
}

async function collectRequestPayloads(
  requests: TypstRequest[],
  store: WorkspaceStore,
  currentPage: string | null,
  scope: RequestScope | undefined,
  options: ResolveRequestOptions,
): Promise<RequestPayload[]> {
  const payloads: RequestPayload[] = [];
  const allowedPages = scope?.pageIds;
  const contextPages = allowedPages
    ? store.listPages().filter((page) => allowedPages.has(page.id))
    : undefined;

  for (const request of requests) {
    const activity = describeRequest(request);
    options.onActivity?.(activity);

    if (request.type === "package") {
      const spec: InstalledPackage = {
        namespace: request.value.namespace,
        name: request.value.name,
        version: request.value.version,
      };

      try {
        let lastPercent = -1;
        payloads.push({
          type: "package",
          spec,
          bytes: await fetchPackageBytes(spec, (fraction) => {
            const percent = Math.round(fraction * 100);
            if (percent === lastPercent) return;
            lastPercent = percent;
            options.onActivity?.({ ...activity, fraction });
          }),
        });
      } catch (error) {
        console.warn(`[typbase] could not fetch ${specString(spec)}:`, error);
      }
      continue;
    }

    // Request paths are root-absolute ("/typbase/src/<id>.typ"), so strip
    // the leading slash before matching.
    const path = request.value.replace(/^\//, "");

    if (request.type === "source") {
      if (path.startsWith("typbase/src/")) {
        if (scope && scope.allowPages === false) continue;
        const id = path.slice("typbase/src/".length, -".typ".length);
        if (scope?.pageIds && !scope.pageIds.has(id)) {
          // The page is private in this projection. A comment would silently
          // publish an empty block, so surface it as a compile error.
          payloads.push({
            type: "source",
            path,
            text: `#panic("Page ${id} is not part of this ${scopeLabel(scope)}")\n`,
          });
          continue;
        }
        // Self-embeds would recurse forever. A comment keeps the include quiet.
        let text: string;
        if (id === currentPage) {
          text = "// self-embed\n";
        } else {
          const page = store.getPage(id);
          if (!page) {
            text = `// no page named ${JSON.stringify(id)}\n`;
          } else {
            options.onPageSource?.(page.id);
            const context = typstContextBinding(
              pageContext(contextPages ?? store.listPages(), page),
            );
            // Page docs load lazily. The embed must not depend on the editor
            // having opened this page already.
            text = embedPrelude(options.typbaseLibPath, context) + (await store.loadPageText(id));
          }
        }

        payloads.push({ type: "source", path, text });
        continue;
      }

      // Plugin modules, so notes can `#import "/typbase/plugin/..."`.
      if (path.startsWith("typbase/plugin/") || path === "typbase/ui.typ") {
        const text = getPluginSource(`/${path}`);
        if (text !== undefined) {
          payloads.push({ type: "source", path, text });
          continue;
        }

        if (path !== "typbase/ui.typ") {
          console.warn(
            `[typbase] ${path} is not a catalogued plugin module. Installed: ${
              pluginSlugs().join(", ") || "none"
            }`,
          );
        }
        continue;
      }

      // Pages are importable modules by path. They get the stdlib imports but
      // no `note`: components take page context as an explicit argument.
      if (path.endsWith(".typ")) {
        const matches =
          typeof store.listPagesByPath === "function"
            ? store.listPagesByPath(path)
            : store.listPages().filter((page) => page.path === path);
        if (matches.length === 0) continue;

        if (scope?.allowPages === false) {
          payloads.push({
            type: "source",
            path,
            text: '#panic("Page imports are not available")\n',
          });
          continue;
        }

        const allowed = scope?.pageIds
          ? matches.filter((page) => scope.pageIds!.has(page.id))
          : matches;
        if (allowed.length !== 1) {
          const message =
            allowed.length > 1
              ? `Page path ${path} is ambiguous`
              : `Page ${matches[0]!.id} is not part of this ${scopeLabel(scope)}`;
          payloads.push({
            type: "source",
            path,
            text: `#panic(${JSON.stringify(message)})\n`,
          });
          continue;
        }

        const page = allowed[0]!;
        options.onPageSource?.(page.id);
        const text = modulePrelude(options.typbaseLibPath) + (await store.loadPageText(page.id));
        payloads.push({ type: "source", path, text });
        continue;
      }
    } else if (request.type === "file") {
      // Local media: `#image("/typbase/blob/<hash>.<ext>")`.
      if (path.startsWith("typbase/blob/")) {
        const name = path.slice("typbase/blob/".length);
        const hash = name.replace(/\.[^.]*$/, "");
        const bytes = await store.getBlob(hash);
        if (bytes) payloads.push({ type: "file", path, bytes });
        continue;
      }

      if (path.startsWith("typbase/query/")) {
        const parsed = parseQueryPath(path);
        if (!parsed) continue;
        if (scope && scope.allowPages === false && parsed.kind !== "plugin-data") continue;

        const json = await buildQueryJson(path, store, scope);
        if (json === null) continue;
        payloads.push({
          type: "file",
          path,
          bytes: new TextEncoder().encode(json),
        });
      }
    }
  }

  return payloads;
}

export interface TypstRequestServiceOptions {
  /** Theme-specific stdlib path for embedded page sources. */
  typbaseLibPath?: () => string | undefined;
  /** Reports workspace pages whose sources the compile depends on. */
  onPageSource?: (pageId: string) => void;
}

export function createTypstRequestService(
  typstState: {
    createFileId(path: string): unknown;
    insertSource(id: unknown, source: string): void;
    insertFile(id: unknown, bytes: Uint8Array): void;
    removeFile(id: unknown): void;
    installPackage(spec: string, bytes: Uint8Array): void;
  },
  store: WorkspaceStore,
  onActivity?: (activity: RequestActivity | null) => void,
  options: TypstRequestServiceOptions = {},
): TypstRequestService {
  const insertedFiles = new Set<string>();
  const insertedSources = new Set<string>();
  let currentPage: string | null = null;
  const activityReporter = createActivityReporter((activity) => onActivity?.(activity));

  async function handle(requests: TypstRequest[]): Promise<boolean> {
    const reportActivity = activityReporter.begin();
    try {
      const payloads = await resolveRequestPayloads(requests, store, currentPage, undefined, {
        onActivity: reportActivity,
        typbaseLibPath: options.typbaseLibPath?.(),
        onPageSource: options.onPageSource,
      });
      let changed = false;

      for (const payload of payloads) {
        if (payload.type === "package") {
          typstState.installPackage(specString(payload.spec), payload.bytes);
          rememberPackage(store, payload.spec);
          changed = true;
        } else if (payload.type === "source") {
          typstState.insertSource(typstState.createFileId(payload.path), payload.text);
          insertedSources.add(payload.path);
          changed = true;
        } else {
          typstState.insertFile(typstState.createFileId(payload.path), payload.bytes);
          insertedFiles.add(payload.path);
          changed = true;
        }
      }

      return changed;
    } finally {
      reportActivity(null);
    }
  }

  function purge(): void {
    // Embedded page sources and query JSON both go stale when workspace data
    // changes. Dropping them forces a re-request on the next compile. Blobs
    // are content-addressed and immutable, so they stay in the world: media
    // does not need to be re-read and re-copied on every change.
    for (const path of insertedSources) {
      typstState.removeFile(typstState.createFileId(path));
    }
    insertedSources.clear();

    for (const path of insertedFiles) {
      if (path.startsWith("typbase/blob/")) continue;

      typstState.removeFile(typstState.createFileId(path));
    }
    insertedFiles.clear();
  }

  return {
    handler: handle,
    purge,
    setCurrentPage: (id) => {
      currentPage = id;
    },
  };
}

/**
 * Records an auto-installed package in the workspace list, so the manager
 * shows what the notes actually depend on instead of only what was installed
 * by hand.
 */
function rememberPackage(store: WorkspaceStore, spec: InstalledPackage): void {
  const installed = store.getSettings().installedPackages;
  if (installed.some((pkg) => samePackage(pkg, spec))) return;

  store.updateSettings({ installedPackages: [...installed, spec] });
}

export async function buildQueryJson(
  path: string,
  store: WorkspaceStore,
  scope?: RequestScope,
): Promise<string | null> {
  const query = parseQueryPath(path);
  if (!query) return null;

  const allPages = store.listPages();
  const pages = scope?.pageIds ? allPages.filter((page) => scope.pageIds!.has(page.id)) : allPages;
  const metadataPages = scope?.pageIds
    ? allPages.filter((page) => scope.pageIds!.has(page.id) || scope.metadataPageIds?.has(page.id))
    : allPages;
  const daily = metadataPages.filter((page) => page.path.startsWith("daily/"));
  // Single-segment filters put the value in filterName (e.g. sections/<id>).
  const filterValue = query.filterValue ?? query.filterName;

  switch (query.kind) {
    case "config": {
      const settings = store.getSettings();
      const homePageId =
        scope?.pageIds && settings.homePageId && !scope.pageIds.has(settings.homePageId)
          ? null
          : settings.homePageId;

      return JSON.stringify({
        name: settings.name,
        homePageId,
        textFont: settings.font,
        codeFont: settings.codeFont ?? settings.font,
        mathFont: settings.mathFont ?? settings.font,
      });
    }
    case "pages": {
      if (query.filterName === "by-id" && query.filterValue) {
        const page = metadataPages.find((candidate) => candidate.id === query.filterValue);
        // Typst's json() turns "null" into none. #typbase.page-link uses that
        // for missing pages instead of failing the compile.
        return page ? JSON.stringify(queryPage(page)) : "null";
      }
      if (query.filterName === "by-category" && query.filterValue) {
        return JSON.stringify(
          metadataPages.filter((page) => page.categoryId === query.filterValue).map(queryPage),
        );
      }
      if (query.filterName === "by-tag" && query.filterValue) {
        const tag = normalizedTagKey(query.filterValue);

        return JSON.stringify(metadataPages.filter((page) => pageHasTag(page, tag)).map(queryPage));
      }
      if (query.filterName === "by-lang" && query.filterValue) {
        const lang = query.filterValue.trim().toLowerCase();
        const fallback = effectiveLocale(store.getSettings()).toLowerCase();

        return JSON.stringify(
          metadataPages
            .filter((page) => (page.lang?.trim().toLowerCase() || fallback) === lang)
            .map(queryPage),
        );
      }

      return JSON.stringify(metadataPages.map(queryPage));
    }
    case "categories":
      return JSON.stringify(
        store
          .listCategories()
          .filter(
            (category) => !scope?.pageIds || pages.some((page) => page.categoryId === category.id),
          ),
      );
    case "daily": {
      if (query.filterName === "by-month" && query.filterValue) {
        return JSON.stringify(
          daily
            .filter((page) => page.path.startsWith(`daily/${query.filterValue}-`))
            .map(queryPage),
        );
      }
      if (query.filterName === "by-date" && query.filterValue) {
        return JSON.stringify(
          daily.filter((page) => page.path === `daily/${query.filterValue}.typ`).map(queryPage),
        );
      }
      if (query.filterName === "by-tag" && query.filterValue) {
        const tag = normalizedTagKey(query.filterValue);

        return JSON.stringify(daily.filter((page) => pageHasTag(page, tag)).map(queryPage));
      }

      return JSON.stringify(daily.map(queryPage));
    }
    case "sections": {
      // One page's sections, or every page's when no filter is given.
      if (filterValue) {
        const page = pages.find((candidate) => candidate.id === filterValue);

        return JSON.stringify(page ? store.getSections(page.id) : []);
      }

      const all: Array<Section & { pageId: string }> = [];
      for (const page of pages) {
        for (const section of store.getSections(page.id)) {
          all.push({ ...section, pageId: page.id });
        }
      }

      return JSON.stringify(all);
    }
    case "content": {
      if (!filterValue) return "null";
      // Accepts a page id or a date, so calendars can query `daily/` notes.
      const page =
        pages.find((candidate) => candidate.id === filterValue) ??
        pages.find((candidate) => candidate.path === `daily/${filterValue}.typ`);
      if (!page) return "null";

      return JSON.stringify({
        ...queryPage(page),
        text: await store.loadPageText(page.id),
      });
    }
    case "plugin-data": {
      if (!filterValue) return "null";
      const instance = store.getPluginInstance(filterValue);
      if (!instance) return "null";
      // Site builds publish plugin data only when the plugin opts in. Without
      // this, a public page could query any installed plugin's private records.
      if (scope?.site) {
        const install = store.getPluginInstall(instance.pluginId);
        let capabilities: string[] = [];
        try {
          capabilities =
            (JSON.parse(install?.manifest ?? "{}") as { capabilities?: string[] }).capabilities ??
            [];
        } catch {
          return "null";
        }
        if (!capabilities.includes("site.publish")) return "null";
      }
      // Plugin surfaces read their own data only. Note content reads all.
      if (scope?.pluginId && instance.pluginId !== scope.pluginId) return "null";

      return JSON.stringify(await store.readPluginState(filterValue));
    }
    case "backlinks": {
      if (!filterValue) return JSON.stringify([]);

      const target = pages.find((page) => page.id === filterValue);
      if (!target) return JSON.stringify([]);

      const incoming = await incomingPages(store, pages, target.id);

      return JSON.stringify(pages.filter((page) => incoming.has(page.id)).map(queryPage));
    }
  }

  // Every query kind returns above. Keep the fallthrough explicit.
  return null;
}

function queryPage(page: PageMeta): QueryPage {
  return { ...page, stem: pageStem(page.path) };
}

function normalizedTagKey(tag: string): string {
  return tag.trim().replace(/\s+/g, " ").toLowerCase();
}

function pageHasTag(page: PageMeta, tag: string): boolean {
  return page.tags.some((value) => normalizedTagKey(value) === tag);
}

/**
 * Pages that link `targetId`. The running link index answers when the engine
 * is healthy. A failed or unstarted index falls back to the regex scan so a
 * query never fails a compile. Self-links are not backlinks, matching the
 * panel.
 */
async function incomingPages(
  store: WorkspaceStore,
  pages: PageMeta[],
  targetId: string,
): Promise<Set<string>> {
  if (engineAvailable()) {
    try {
      const index = getLinkIndex(store);
      await index.start();
      if (!index.status.error) {
        const sources = index
          .backlinksFor(targetId)
          .map((group) => group.pageId)
          .filter((pageId) => pageId !== targetId);

        return new Set(sources);
      }
    } catch {
      // Fall through to the scan. A broken index must not fail the compile.
    }
  }

  const backlinks = await workspaceBacklinks(store, pages, extractLinksFallback);

  return backlinks.get(targetId) ?? new Set();
}
