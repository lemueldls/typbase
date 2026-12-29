import type { PublicRepo } from "@typbase/spaces";
import type { WorkspaceStore } from "@typbase/storage";
import type { LichenPageBinding, LichenWikiTarget, PageMeta } from "@typbase/typing";

import {
  applyLichenDiff,
  createLichenDiff,
  lichenBlobRef,
  LICHEN_NOTE,
  nextTid,
  putLichenNote,
  putLichenRevision,
  putLichenWiki,
  uniqueLichenSlug,
  type LichenBlobRef,
  type LichenClient,
  type LichenNoteView,
} from "@typbase/spaces";
import { hashBytes, sniffMime } from "@typbase/storage";

import {
  htmlToMarkdown,
  resolveAssetPlaceholders,
  type MarkdownPageRef,
} from "~/lib/markdown/export";
import { pageContextBinding } from "~/lib/pageContext";
import { publishPrelude, publishThemePalette } from "~/lib/publishPrelude";
import { renderInWorker, setPublishRequestStore } from "~/lib/renderWorker";

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_CONTENT_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 2_097_152;
const MAX_TITLE_GRAPHEMES = 256;
const encoder = new TextEncoder();

export type LichenPageAction =
  | "create"
  | "update"
  | "unchanged"
  | "conflict"
  | "deleted"
  | "blocked";

export interface LichenExportAsset {
  path: string;
  bytes: Uint8Array;
  mime: string;
}

export interface LichenPagePlan {
  page: PageMeta;
  slug: string;
  title: string;
  action: LichenPageAction;
  reason?: string;
  warnings: string[];
  content?: string;
  contentHash?: string;
  assets: LichenExportAsset[];
  binding?: LichenPageBinding;
  bindingUpdate?: LichenPageBinding;
  parentRevision?: string;
  baseContent?: string;
  titleChanged?: boolean;
}

export interface LichenExportPlan {
  target: LichenWikiTarget;
  createWiki: boolean;
  wiki: {
    language: string;
    description?: string;
    homeSlug?: string;
  };
  pages: LichenPagePlan[];
  warnings: string[];
}

export interface LichenPlanOptions {
  store: WorkspaceStore;
  accountDid: string;
  client: LichenClient;
  target: LichenWikiTarget;
  /** Present only when the wiki record should be created. */
  createWiki?: {
    language: string;
    description?: string;
    homeSlug?: string;
  };
  pageIds: readonly string[];
}

export interface LichenApplyOptions {
  store: WorkspaceStore;
  accountDid: string;
  repo: Pick<PublicRepo, "putRecord" | "uploadBlob" | "getRecord">;
  client: LichenClient;
  plan: LichenExportPlan;
  onProgress?: (message: string) => void;
  /** How long to poll the appview for written records. */
  waitTimeoutMs?: number;
}

export interface LichenApplyResult {
  wiki: LichenWikiTarget;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  pending: number;
  warnings: string[];
}

function firstError(diagnostics: unknown[] | undefined): string | null {
  for (const entry of diagnostics ?? []) {
    const diagnostic = entry as { severity?: string; message?: string };
    if (diagnostic.severity === "error" && diagnostic.message) return diagnostic.message;
  }

  return null;
}

function languageOf(locale: string): string {
  const value = locale.trim();
  if (!value || value === "auto") return "en";

  return value;
}

function titleOf(page: PageMeta): string {
  return page.title.trim() || "Untitled";
}

function checkLength(text: string, label: string, max: number): string | null {
  if ([...text].length > max) return `${label} exceeds Lichen's ${max}-character limit.`;

  return null;
}

function looksLikeLichenSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 256 && !/[^\p{L}\p{N}\p{M}_-]/u.test(slug);
}

export async function planLichenExport(options: LichenPlanOptions): Promise<LichenExportPlan> {
  const { store, accountDid, client, target, pageIds } = options;
  if (target.did !== accountDid) {
    throw new Error("Only wikis owned by the signed-in account can be exported to.");
  }
  if (!looksLikeLichenSlug(target.slug)) {
    throw new Error("The Lichen wiki slug contains unsupported characters.");
  }

  let createWiki = Boolean(options.createWiki);
  const existingWiki = await client.getWiki({ uri: target.uri }, accountDid).catch(() => null);
  if (createWiki && existingWiki) {
    if (existingWiki.did !== accountDid) {
      throw new Error("That Lichen wiki belongs to another account.");
    }
    createWiki = false;
  }
  if (!createWiki) {
    const info = existingWiki ?? (await client.getWiki({ uri: target.uri }, accountDid));
    if (!info) throw new Error("The Lichen wiki was not found.");
    if (info.viewer?.canWrite !== true) {
      throw new Error("This account cannot write to that Lichen wiki.");
    }
  }

  const allPages = store.listPages();
  const selected = new Set(pageIds);
  const selectedPages = allPages.filter((page) => selected.has(page.id));
  if (!selectedPages.length) throw new Error("Select at least one page to export.");

  const binding = store.getLichenBinding(accountDid);
  const sameWiki = binding?.wiki?.uri === target.uri;
  const priorPages = sameWiki ? (binding?.pages ?? {}) : {};
  const existingNotes: LichenNoteView[] = createWiki
    ? []
    : await client.listNotes(target.uri, true);
  const notesByUri = new Map(existingNotes.map((note) => [note.uri, note]));
  const notesBySlug = new Map(existingNotes.map((note) => [note.slug, note]));

  const usedSlugs = new Set(existingNotes.map((note) => note.slug.toLowerCase()));
  for (const prior of Object.values(priorPages)) usedSlugs.add(prior.slug.toLowerCase());

  const slugs = new Map<string, string>();
  for (const page of selectedPages) {
    const prior = priorPages[page.id];
    if (prior?.slug) {
      slugs.set(page.id, prior.slug);
      usedSlugs.add(prior.slug.toLowerCase());
    }
  }
  for (const page of selectedPages) {
    if (slugs.has(page.id)) continue;
    const slug = uniqueLichenSlug(titleOf(page), usedSlugs, page.id.slice(0, 8));
    usedSlugs.add(slug.toLowerCase());
    slugs.set(page.id, slug);
  }

  const liveSlugs = new Set(
    existingNotes.filter((note) => note.status !== "deleted").map((note) => note.slug),
  );
  const linkablePageIds = new Set<string>();
  const markdownPages: MarkdownPageRef[] = allPages.map((page) => {
    const selectedSlug = selected.has(page.id) ? slugs.get(page.id) : undefined;
    const prior = priorPages[page.id];
    const boundSlug =
      prior && liveSlugs.has(prior.slug) && notesByUri.get(prior.noteUri)?.status !== "deleted"
        ? prior.slug
        : undefined;
    const linkTarget = selectedSlug ?? boundSlug;
    if (linkTarget) linkablePageIds.add(page.id);

    return {
      id: page.id,
      title: page.title,
      path: page.path,
      stem: linkTarget ?? page.id,
      ...(linkTarget ? { linkTarget } : {}),
      exported: selected.has(page.id),
    };
  });

  const settings = store.getSettings();
  const palette = publishThemePalette(settings, { theme: "light" });
  const warnings = new Set<string>();
  const pages: LichenPagePlan[] = [];
  setPublishRequestStore(store);

  for (const page of selectedPages) {
    const slug = slugs.get(page.id)!;
    const title = titleOf(page);
    const pageWarnings = new Set<string>();
    const prior = priorPages[page.id];
    const base: LichenPagePlan = {
      page,
      slug,
      title,
      action: "blocked",
      warnings: [],
      assets: [],
      ...(prior ? { binding: prior } : {}),
    };

    const titleError = checkLength(title, "Title", MAX_TITLE_GRAPHEMES);
    if (titleError) {
      pages.push({ ...base, reason: titleError, warnings: [...pageWarnings] });
      continue;
    }

    let html: string | undefined;
    try {
      const source = await store.loadPageText(page.id);
      const context = pageContextBinding(store, page.id);
      const prelude = await publishPrelude(settings, {
        theme: "light",
        paged: false,
        context,
      });
      const rendered = await renderInWorker({
        pagePath: page.path,
        source,
        prelude,
        wants: "html",
        frameUnsupported: true,
        documentStyle: settings.documentStyle,
        spaceId: store.workspaceId,
        pageId: page.id,
        theme: palette,
        scope: {
          pageIds: selectedPages.map((entry) => entry.id),
          metadataPageIds: [...linkablePageIds],
          currentPage: page.id,
        },
      });
      const error = firstError(rendered.diagnostics);
      if (error || !rendered.html) {
        pages.push({
          ...base,
          reason: error ?? "The page produced no HTML.",
          warnings: [...pageWarnings],
        });
        continue;
      }
      html = rendered.html;
    } catch (cause) {
      pages.push({
        ...base,
        reason: cause instanceof Error ? cause.message : String(cause),
        warnings: [...pageWarnings],
      });
      continue;
    }

    const converted = await htmlToMarkdown(html, {
      dialect: "lichen",
      page,
      pages: markdownPages,
      store,
      frontmatter: false,
      assetMode: "placeholder",
    });
    for (const warning of converted.warnings) {
      pageWarnings.add(warning);
      warnings.add(`${title}: ${warning}`);
    }

    const content = converted.markdown.replace(/\r\n?/g, "\n");
    if (encoder.encode(content).length > MAX_CONTENT_BYTES) {
      pages.push({
        ...base,
        reason: "The page is larger than Lichen's 1,000,000-byte note limit.",
        warnings: [...pageWarnings],
      });
      continue;
    }

    const assets: LichenExportAsset[] = [];
    let assetError: string | null = null;
    for (const [path, bytes] of converted.assets) {
      const mime = sniffMime(bytes);
      if (!ALLOWED_IMAGE_MIME.has(mime)) {
        assetError = `${path} is ${mime}; Lichen only accepts JPEG, PNG, GIF, or WebP images.`;
        break;
      }
      if (bytes.byteLength > MAX_IMAGE_BYTES) {
        assetError = `${path} is larger than Lichen's 2 MB image limit.`;
        break;
      }
      assets.push({ path, bytes, mime });
    }
    if (assetError) {
      pages.push({
        ...base,
        reason: assetError,
        content,
        warnings: [...pageWarnings],
      });
      continue;
    }

    const contentHash = await hashBytes(encoder.encode(content));
    let action: LichenPageAction = "blocked";
    let reason: string | undefined = "Could not match a Lichen note for this page.";
    let parentRevision: string | undefined;
    let baseContent: string | undefined;
    let bindingState: LichenPageBinding | undefined;
    let bindingUpdate: LichenPageBinding | undefined;
    let titleChanged = false;

    if (!prior) {
      action = "create";
    } else {
      const noteView = notesByUri.get(prior.noteUri) ?? notesBySlug.get(prior.slug);
      let current: { latestRevisionUri: string; title: string; content?: string } | undefined;

      if (noteView) {
        if (noteView.status === "deleted") {
          action = "deleted";
          reason = "The linked note was deleted in Lichen.";
          bindingState = prior;
        } else {
          current = { latestRevisionUri: noteView.latestRevisionUri, title: noteView.title };
        }
      } else {
        const lookup = await client.getNote({ uri: prior.noteUri });
        if (lookup.status === "deleted") {
          action = "deleted";
          reason = "The linked note was deleted in Lichen.";
          bindingState = prior;
        } else if (lookup.status === "not-found") {
          if (!prior.headRevisionUri && !prior.pendingRevisionUri) {
            // The note record was written before the first revision; retry it.
            action = "update";
            bindingState = prior;
            parentRevision = undefined;
            baseContent = "";
            titleChanged = prior.title !== title;
          } else {
            action = "blocked";
            reason = "The linked Lichen note was not found. Retry after Lichen indexes it.";
            bindingState = prior;
          }
        } else {
          current = {
            latestRevisionUri: lookup.note.latestRevisionUri,
            title: lookup.note.title,
            content: lookup.note.content,
          };
        }
      }

      if (current) {
        let effective: LichenPageBinding = { ...prior };
        if (prior.pendingRevisionUri && current.latestRevisionUri === prior.pendingRevisionUri) {
          effective = {
            ...prior,
            headRevisionUri: prior.pendingRevisionUri,
            contentHash: prior.pendingContentHash,
            title: prior.pendingTitle ?? prior.title,
          };
          delete effective.pendingRevisionUri;
          delete effective.pendingContentHash;
          delete effective.pendingTitle;
          bindingUpdate = effective;
        } else if (
          prior.pendingRevisionUri &&
          current.latestRevisionUri === prior.headRevisionUri
        ) {
          action = "blocked";
          reason = "An earlier update has not reached Lichen yet. Retry after Lichen indexes it.";
          bindingState = prior;
        } else if (prior.headRevisionUri && current.latestRevisionUri !== prior.headRevisionUri) {
          action = "conflict";
          reason = "The note changed in Lichen since the last export.";
          bindingState = prior;
        } else if (prior.title && current.title !== prior.title) {
          action = "conflict";
          reason = "The note title changed in Lichen since the last export.";
          bindingState = prior;
        } else {
          bindingState = effective;
          const contentSame = effective.contentHash === contentHash;
          const titleSame = effective.title === title;
          if (contentSame && titleSame) {
            action = "unchanged";
          } else {
            action = "update";
            titleChanged = !titleSame;
            if (current.content === undefined) {
              const lookup = await client.getNote({ uri: prior.noteUri });
              if (lookup.status === "ok") {
                current = {
                  latestRevisionUri: lookup.note.latestRevisionUri,
                  title: lookup.note.title,
                  content: lookup.note.content,
                };
              } else if (lookup.status === "deleted") {
                action = "deleted";
                reason = "The linked note was deleted in Lichen.";
              } else {
                action = "blocked";
                reason = "The linked Lichen note was not found. Retry after Lichen indexes it.";
              }
            }
            if (action === "update") {
              parentRevision = current.latestRevisionUri;
              baseContent = current.content ?? "";
            }
          }
        }
      }
    }

    pages.push({
      ...base,
      action,
      ...(reason ? { reason } : {}),
      warnings: [...pageWarnings],
      content,
      contentHash,
      assets,
      ...(bindingState ? { binding: bindingState } : {}),
      ...(bindingUpdate ? { bindingUpdate } : {}),
      ...(parentRevision ? { parentRevision } : {}),
      ...(baseContent !== undefined ? { baseContent } : {}),
      ...(titleChanged ? { titleChanged } : {}),
    });
  }

  const language = options.createWiki?.language?.trim() || languageOf(settings.locale);
  const selectedHome = settings.homePageId ? slugs.get(settings.homePageId) : undefined;
  const homePageId = selectedHome ? settings.homePageId : selectedPages[0]?.id;
  const homeSlug = options.createWiki?.homeSlug || (homePageId ? slugs.get(homePageId) : undefined);
  const description = options.createWiki?.description?.trim();

  return {
    target,
    createWiki,
    wiki: {
      language,
      ...(description ? { description } : {}),
      ...(homeSlug ? { homeSlug } : {}),
    },
    pages,
    warnings: [...warnings],
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  check: () => Promise<boolean>,
  timeoutMs: number,
  message: string,
): Promise<void> {
  if (timeoutMs <= 0) {
    if (!(await check())) throw new Error(message);
    return;
  }
  const deadline = Date.now() + timeoutMs;
  do {
    if (await check()) return;
    if (Date.now() >= deadline) break;
    await sleep(Math.min(500, Math.max(50, deadline - Date.now())));
  } while (Date.now() < deadline);

  throw new Error(message);
}

function noteRkey(noteUri: string): string {
  return noteUri.split("/").filter(Boolean).pop() ?? "";
}

function uniqueRefs(refs: readonly LichenBlobRef[]): LichenBlobRef[] {
  const seen = new Set<string>();
  const out: LichenBlobRef[] = [];
  for (const ref of refs) {
    const key = ref.ref.$link;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }

  return out;
}

export async function applyLichenExport(options: LichenApplyOptions): Promise<LichenApplyResult> {
  const { store, accountDid, repo, client, plan, onProgress, waitTimeoutMs = 12_000 } = options;
  const { target } = plan;
  const actionable = plan.pages.filter(
    (page) => page.action === "create" || page.action === "update",
  );
  const warnings = [...plan.warnings];

  if (plan.createWiki) {
    onProgress?.("Creating the wiki");
    const now = new Date().toISOString();
    await putLichenWiki(repo, target.slug, {
      name: target.name,
      visibility: "public",
      language: plan.wiki.language,
      createdAt: now,
      ...(plan.wiki.description ? { description: plan.wiki.description } : {}),
      ...(plan.wiki.homeSlug ? { homeSlug: plan.wiki.homeSlug } : {}),
    });
    await waitFor(
      async () => (await client.getWiki({ uri: target.uri }, accountDid)) !== null,
      waitTimeoutMs,
      "Lichen did not index the new wiki yet. Retry the export.",
    );
  }

  const previous = store.getLichenBinding(accountDid);
  if (previous?.wiki?.uri !== target.uri) {
    for (const pageId of Object.keys(previous?.pages ?? {})) {
      store.deleteLichenPageBinding(accountDid, pageId);
    }
  }
  store.setLichenTarget(accountDid, target);

  const assets = new Map<string, LichenExportAsset>();
  for (const page of actionable) {
    for (const asset of page.assets) assets.set(asset.path, asset);
  }
  const uploaded = new Map<string, { ref: LichenBlobRef; url: string }>();
  for (const asset of assets.values()) {
    onProgress?.(`Uploading ${asset.path}`);
    const raw = await repo.uploadBlob(asset.bytes, asset.mime);
    const ref = lichenBlobRef(raw);
    uploaded.set(asset.path, {
      ref,
      url: `/blob/${accountDid}/${ref.ref.$link}`,
    });
  }

  const resolved = new Map<string, { content: string; blobs: LichenBlobRef[] }>();
  for (const page of actionable) {
    if (page.content === undefined) throw new Error(`Missing content for ${page.title}`);
    const urls = new Map<string, string>();
    for (const asset of page.assets) {
      const entry = uploaded.get(asset.path);
      if (!entry) throw new Error(`Missing uploaded asset for ${asset.path}`);
      urls.set(asset.path, entry.url);
    }
    const { markdown, missing } = resolveAssetPlaceholders(page.content, urls);
    if (missing.length) throw new Error(`Missing asset replacement for ${missing.join(", ")}`);
    if (encoder.encode(markdown).length > MAX_CONTENT_BYTES) {
      throw new Error(`${page.title} is larger than Lichen's 1,000,000-byte limit.`);
    }
    const blobs = uniqueRefs(
      page.assets
        .map((asset) => uploaded.get(asset.path)?.ref)
        .filter((ref): ref is LichenBlobRef => Boolean(ref)),
    );
    resolved.set(page.page.id, { content: markdown, blobs });
  }

  const bindings = new Map<string, LichenPageBinding>();
  const existing = store.getLichenBinding(accountDid);
  if (existing?.wiki?.uri === target.uri) {
    for (const [pageId, binding] of Object.entries(existing.pages)) {
      bindings.set(pageId, binding);
    }
  }

  let created = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;

  // Create note records first. A revision is only meaningful once its note exists.
  for (const page of plan.pages) {
    if (page.action === "unchanged") {
      unchanged++;
      if (page.bindingUpdate) {
        store.setLichenPageBinding(accountDid, page.page.id, page.bindingUpdate);
        bindings.set(page.page.id, page.bindingUpdate);
      }
      continue;
    }
    if (page.action !== "create") continue;

    onProgress?.(`Creating ${page.title}`);
    const createdAt = new Date().toISOString();
    const result = await putLichenNote(repo, nextTid(), {
      slug: page.slug,
      title: page.title,
      wikiRef: target.uri,
      createdAt,
    });
    const binding: LichenPageBinding = {
      noteUri: result.uri,
      slug: page.slug,
      noteCreatedAt: createdAt,
      title: page.title,
      updatedAt: Date.now(),
    };
    // Persist before the revision: a retry can find the note instead of duplicating it.
    store.setLichenPageBinding(accountDid, page.page.id, binding);
    bindings.set(page.page.id, binding);
    page.binding = binding;
  }

  const pending = new Map<
    string,
    {
      noteUri: string;
      revisionUri: string;
      contentHash: string;
      title: string;
    }
  >();

  for (const page of plan.pages) {
    if (page.action !== "create" && page.action !== "update") {
      if (page.action !== "unchanged") skipped++;
      continue;
    }
    const final = resolved.get(page.page.id);
    if (!final) throw new Error(`No resolved content for ${page.title}`);
    const binding = page.binding ?? bindings.get(page.page.id);
    if (!binding) throw new Error(`No Lichen binding for ${page.title}`);

    if (page.action === "update" && page.titleChanged) {
      const createdAt =
        binding.noteCreatedAt ??
        (await noteCreatedAt(repo, binding.noteUri)) ??
        new Date().toISOString();
      await putLichenNote(repo, noteRkey(binding.noteUri), {
        slug: binding.slug,
        title: page.title,
        wikiRef: target.uri,
        createdAt,
      });
    }

    onProgress?.(`Writing ${page.title}`);
    const createdAt = new Date().toISOString();
    const diff = createLichenDiff(page.baseContent ?? "", final.content);
    const revision = await putLichenRevision(repo, nextTid(), {
      noteRef: binding.noteUri,
      diff,
      createdAt,
      ...(page.action === "update" && page.parentRevision
        ? { parentRevision: page.parentRevision }
        : {}),
      title: page.title,
      message: "Exported from Typbase",
      ...(final.blobs.length ? { blobs: final.blobs } : {}),
    });
    const next: LichenPageBinding = {
      ...binding,
      ...(binding.noteCreatedAt ? { noteCreatedAt: binding.noteCreatedAt } : {}),
      pendingRevisionUri: revision.uri,
      pendingContentHash: page.contentHash ?? "",
      pendingTitle: page.title,
      updatedAt: Date.now(),
    };
    bindings.set(page.page.id, next);
    store.setLichenPageBinding(accountDid, page.page.id, next);
    pending.set(page.page.id, {
      noteUri: binding.noteUri,
      revisionUri: revision.uri,
      contentHash: page.contentHash ?? "",
      title: page.title,
    });
    if (page.action === "create") created++;
    else updated++;
  }

  let pendingCount = pending.size;
  if (pending.size > 0) {
    onProgress?.("Waiting for Lichen to index revisions");
    const deadline = Date.now() + waitTimeoutMs;
    do {
      let notes: LichenNoteView[] = [];
      try {
        notes = await client.listNotes(target.uri);
      } catch {
        notes = [];
      }
      const byUri = new Map(notes.map((note) => [note.uri, note]));
      for (const [pageId, entry] of pending) {
        const note = byUri.get(entry.noteUri);
        const current = bindings.get(pageId);
        if (!note || !current || note.latestRevisionUri !== entry.revisionUri) continue;
        const confirmed: LichenPageBinding = {
          ...current,
          headRevisionUri: entry.revisionUri,
          contentHash: entry.contentHash,
          title: entry.title,
        };
        delete confirmed.pendingRevisionUri;
        delete confirmed.pendingContentHash;
        delete confirmed.pendingTitle;
        store.setLichenPageBinding(accountDid, pageId, confirmed);
        bindings.set(pageId, confirmed);
        pending.delete(pageId);
      }
      if (pending.size === 0) break;
      if (waitTimeoutMs <= 0 || Date.now() >= deadline) break;
      await sleep(Math.min(500, Math.max(50, deadline - Date.now())));
    } while (Date.now() < deadline);
    pendingCount = pending.size;
  }

  return {
    wiki: target,
    created,
    updated,
    unchanged,
    skipped,
    pending: pendingCount,
    warnings,
  };
}

async function noteCreatedAt(
  repo: Pick<PublicRepo, "getRecord">,
  noteUri: string,
): Promise<string | undefined> {
  try {
    const record = await repo.getRecord(LICHEN_NOTE, noteRkey(noteUri));
    const value = record?.value?.createdAt;

    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Exposed for tests: applying our own diff returns the new content. */
export { applyLichenDiff };
