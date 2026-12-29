import DiffMatchPatch from "diff-match-patch";

import type { PublicRepo } from "./sites";

/** Default public Lichen appview. Self-hosted instances can override it. */
export const LICHEN_APPVIEW_URL = "https://lichen.wiki";

export const LICHEN_WIKI = "wiki.lichen.wiki";
export const LICHEN_NOTE = "wiki.lichen.note";
export const LICHEN_NOTE_REVISION = "wiki.lichen.noteRevision";

export interface LichenWikiView {
  uri: string;
  did: string;
  slug: string;
  name: string;
  description: string;
  language: string;
  noteCount: number;
  role?: "owner" | "contributor" | "viewer";
  updatedAt: string;
  createdAt?: string;
  homeSlug?: string;
  ownerHandle?: string;
}

export interface LichenViewerState {
  did: string;
  role?: "owner" | "contributor" | "viewer";
  canWrite: boolean;
}

export interface LichenWikiInfo extends LichenWikiView {
  viewer?: LichenViewerState;
}

export interface LichenNoteView {
  uri: string;
  slug: string;
  title: string;
  status?: "live" | "deleted";
  updatedAt: string;
  latestRevisionUri: string;
}

export interface LichenNote {
  uri: string;
  wiki: string;
  did: string;
  slug: string;
  title: string;
  content: string;
  latestRevisionUri: string;
  createdAt: string;
  updatedAt: string;
}

export type LichenNoteLookup =
  | { status: "ok"; note: LichenNote }
  | { status: "deleted" }
  | { status: "not-found" };

export interface LichenBlobRef {
  $type: "blob";
  ref: { $link: string };
  mimeType: string;
  size: number;
}

export interface LichenWikiInput {
  name: string;
  visibility: "public" | "private";
  language: string;
  createdAt: string;
  description?: string;
  homeSlug?: string;
  theme?: string;
}

export interface LichenNoteInput {
  slug: string;
  title: string;
  wikiRef: string;
  createdAt: string;
}

export interface LichenRevisionInput {
  noteRef: string;
  diff: string;
  createdAt: string;
  parentRevision?: string;
  title?: string;
  status?: "live" | "deleted";
  message?: string;
  blobs?: LichenBlobRef[];
}

export class LichenError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "LichenError";
  }
}

export interface LichenClientOptions {
  appviewUrl?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface LichenClient {
  listWikis(did: string): Promise<LichenWikiView[]>;
  getWiki(
    target: { uri: string } | { did: string; slug: string },
    viewer?: string,
  ): Promise<LichenWikiInfo | null>;
  listNotes(wiki: string, includeDeleted?: boolean): Promise<LichenNoteView[]>;
  getNote(target: { uri: string } | { wiki: string; slug: string }): Promise<LichenNoteLookup>;
}

class LichenClientImpl implements LichenClient {
  private readonly base: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;

  constructor(options: LichenClientOptions) {
    this.base = (options.appviewUrl?.trim() || LICHEN_APPVIEW_URL).replace(/\/+$/, "");
    this.fetchImpl = (options.fetch ?? globalThis.fetch).bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  private url(method: string, params: Record<string, string | undefined>): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, value);
    }
    const query = search.toString();

    return `${this.base}/xrpc/${method}${query ? `?${query}` : ""}`;
  }

  private async request<T>(method: string, params: Record<string, string | undefined>): Promise<T> {
    const signal =
      typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
        ? AbortSignal.timeout(this.timeoutMs)
        : undefined;
    const response = await this.fetchImpl(this.url(method, params), { signal });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      throw new LichenError(
        response.status,
        body?.error,
        body?.message ?? body?.error ?? `${method} failed (${response.status})`,
      );
    }

    return (await response.json()) as T;
  }

  async listWikis(did: string): Promise<LichenWikiView[]> {
    const body = await this.request<{ wikis?: LichenWikiView[] }>("wiki.lichen.listWikis", {
      did,
    });

    return body.wikis ?? [];
  }

  async getWiki(
    target: { uri: string } | { did: string; slug: string },
    viewer?: string,
  ): Promise<LichenWikiInfo | null> {
    const params: Record<string, string | undefined> =
      "uri" in target
        ? { uri: target.uri, viewer }
        : { did: target.did, slug: target.slug, viewer };
    try {
      return await this.request<LichenWikiInfo>("wiki.lichen.getWiki", params);
    } catch (error) {
      if (error instanceof LichenError && error.code === "NotFound") return null;
      throw error;
    }
  }

  async listNotes(wiki: string, includeDeleted = false): Promise<LichenNoteView[]> {
    const notes: LichenNoteView[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const body = await this.request<{ notes?: LichenNoteView[]; cursor?: string }>(
        "wiki.lichen.listNotes",
        {
          wiki,
          limit: "100",
          ...(cursor ? { cursor } : {}),
          ...(includeDeleted ? { includeDeleted: "true" } : {}),
        },
      );
      notes.push(...(body.notes ?? []));
      cursor = body.cursor;
      pages++;
      if (pages > 1000) throw new Error("Lichen listNotes did not terminate");
    } while (cursor);

    return notes;
  }

  async getNote(
    target: { uri: string } | { wiki: string; slug: string },
  ): Promise<LichenNoteLookup> {
    const params: Record<string, string | undefined> =
      "uri" in target ? { uri: target.uri } : { wiki: target.wiki, slug: target.slug };
    try {
      return { status: "ok", note: await this.request<LichenNote>("wiki.lichen.getNote", params) };
    } catch (error) {
      if (error instanceof LichenError) {
        if (error.code === "NoteDeleted") return { status: "deleted" };
        if (error.code === "NotFound") return { status: "not-found" };
      }
      throw error;
    }
  }
}

export function createLichenClient(options: LichenClientOptions = {}): LichenClient {
  return new LichenClientImpl(options);
}

function putLichenRecord(
  repo: Pick<PublicRepo, "putRecord">,
  collection: string,
  rkey: string,
  fields: Record<string, unknown>,
): Promise<{ uri: string; cid: string | null }> {
  return repo.putRecord(collection, rkey, { $type: collection, ...fields });
}

export function putLichenWiki(
  repo: Pick<PublicRepo, "putRecord">,
  slug: string,
  input: LichenWikiInput,
): Promise<{ uri: string; cid: string | null }> {
  return putLichenRecord(repo, LICHEN_WIKI, slug, {
    name: input.name,
    visibility: input.visibility,
    language: input.language,
    createdAt: input.createdAt,
    ...(input.description ? { description: input.description } : {}),
    ...(input.homeSlug ? { homeSlug: input.homeSlug } : {}),
    ...(input.theme ? { theme: input.theme } : {}),
  });
}

export function putLichenNote(
  repo: Pick<PublicRepo, "putRecord">,
  rkey: string,
  input: LichenNoteInput,
): Promise<{ uri: string; cid: string | null }> {
  return putLichenRecord(repo, LICHEN_NOTE, rkey, {
    slug: input.slug,
    title: input.title,
    wikiRef: input.wikiRef,
    createdAt: input.createdAt,
  });
}

export function putLichenRevision(
  repo: Pick<PublicRepo, "putRecord">,
  rkey: string,
  input: LichenRevisionInput,
): Promise<{ uri: string; cid: string | null }> {
  return putLichenRecord(repo, LICHEN_NOTE_REVISION, rkey, {
    noteRef: input.noteRef,
    diff: input.diff,
    diffFormat: "diff-match-patch",
    createdAt: input.createdAt,
    ...(input.parentRevision ? { parentRevision: input.parentRevision } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.message ? { message: input.message } : {}),
    ...(input.blobs?.length ? { blobs: input.blobs } : {}),
  });
}

export function lichenBlobRef(raw: unknown): LichenBlobRef {
  if (!raw || typeof raw !== "object") throw new Error("Lichen blob upload returned no blob");
  const value = raw as { ref?: { $link?: unknown }; mimeType?: unknown; size?: unknown };
  const link = value.ref?.$link;
  if (typeof link !== "string" || !link) throw new Error("Lichen blob upload returned no CID");

  return {
    $type: "blob",
    ref: { $link: link },
    mimeType: typeof value.mimeType === "string" ? value.mimeType : "application/octet-stream",
    size: typeof value.size === "number" ? value.size : 0,
  };
}

const dmp = new DiffMatchPatch();

/** Lichen revision payload: diff-match-patch patch text against parent content. */
export function createLichenDiff(oldText: string, newText: string): string {
  const patches = dmp.patch_make(oldText, newText);

  return dmp.patch_toText(patches);
}

/** Applies a Lichen diff. Exported for tests and verification. */
export function applyLichenDiff(oldText: string, patchText: string): string {
  const patches = dmp.patch_fromText(patchText);
  const [text] = dmp.patch_apply(patches, oldText);

  return text;
}

const LICHEN_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNSAFE_SLUG = /[^\p{L}\p{N}\p{M}_-]/u;

export function isValidLichenSlug(value: string): boolean {
  return LICHEN_SLUG_RE.test(value) && value.length <= 256;
}

export function isSafeLichenSlug(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= 256 &&
    value.normalize("NFC") === value &&
    !UNSAFE_SLUG.test(value)
  );
}

/**
 * Produces a slug Lichen accepts. ASCII transliteration is preferred; scripts
 * that do not transliterate keep their letters, matching Lichen's own toSlug.
 */
export function lichenSlug(text: string, fallback = "note"): string {
  const normalized = text.normalize("NFC");
  const letters = normalized.match(/\p{L}/gu) ?? [];
  const transliterates = letters.every((letter) =>
    /[A-Za-z]/.test(letter.normalize("NFKD").replace(/\p{M}/gu, "")),
  );
  if (transliterates) {
    const ascii = normalized
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 200);
    if (ascii) return ascii;
  }

  const unicode = normalized
    .replace(/[A-Z]/g, (char) => char.toLowerCase())
    .replace(/\s+/gu, "-")
    .replace(new RegExp(UNSAFE_SLUG.source, "gu"), "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 200);
  if (unicode) return unicode;

  const base = fallback
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 200);

  return base || "note";
}

export function uniqueLichenSlug(
  desired: string,
  used: ReadonlySet<string>,
  fallback = "note",
): string {
  const base = lichenSlug(desired, fallback);
  if (!used.has(base.toLowerCase()) && base !== "_sidebar") return base;
  for (let suffix = 2; suffix < 10_000; suffix++) {
    const next = `${base}-${suffix}`;
    if (!used.has(next.toLowerCase()) && next !== "_sidebar") return next;
  }

  throw new Error(`Could not allocate a Lichen slug for ${desired}`);
}
