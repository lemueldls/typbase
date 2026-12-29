import { createLichenClient, LICHEN_APPVIEW_URL, resolveDid } from "@typbase/spaces";
import { sniffMime } from "@typbase/storage";

import type { ImportAssetInput, ImportBundle, ImportNoteInput, ImportWarning } from "./types";

export interface LichenImportOptions {
  appviewUrl?: string;
  fetch?: typeof globalThis.fetch;
}

interface ParsedWikiInput {
  appview: string;
  identifier: string;
  slug: string;
}

export function parseLichenInput(
  input: string,
  fallbackAppview = LICHEN_APPVIEW_URL,
): ParsedWikiInput | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("at://")) {
    const match = /^at:\/\/([^/]+)\/[^/]+\/([^/?#]+)/i.exec(trimmed);
    if (!match) return null;

    return {
      appview: fallbackAppview.replace(/\/+$/, ""),
      identifier: match[1]!,
      slug: decode(match[2]!),
    };
  }

  let appview = fallbackAppview.replace(/\/+$/, "");
  let path = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      appview = url.origin;
      path = url.pathname;
    } catch {
      return null;
    }
  }
  const parts = path.split("/").filter(Boolean).map(decode);
  if (parts.length < 2) return null;
  const first = parts[0]!;
  const identifier = first.startsWith("@") ? first.slice(1) : first;
  const slug = parts[1]!;
  if (!identifier || !slug) return null;

  return { appview, identifier, slug };
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function blobRefs(markdown: string): string[] {
  const refs = new Set<string>();
  for (const match of markdown.matchAll(
    /(\/blob\/[^\s)"'<>]+|\/space\/[^\s)"'<>]+\/blob\/[^\s)"'<>]+)/g,
  )) {
    if (match[1]) refs.add(match[1]);
  }

  return [...refs];
}

async function readBlob(
  appview: string,
  reference: string,
  fetchImpl: typeof globalThis.fetch,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  let url: URL;
  try {
    url = new URL(reference, `${appview}/`);
  } catch {
    return null;
  }
  if (url.origin !== new URL(appview).origin) return null;
  const response = await fetchImpl(url);
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  const declared = response.headers.get("content-type")?.split(";")[0]?.trim();
  const mime = declared && declared !== "application/octet-stream" ? declared : sniffMime(bytes);

  return { bytes, mime };
}

/** Reads a public Lichen wiki through its appview API. */
export async function readLichenWiki(
  input: string,
  options: LichenImportOptions = {},
): Promise<ImportBundle> {
  const parsed = parseLichenInput(input, options.appviewUrl ?? LICHEN_APPVIEW_URL);
  if (!parsed) {
    throw new Error("Enter a Lichen wiki URL such as https://lichen.wiki/@handle/wiki");
  }
  const fetchImpl: typeof globalThis.fetch = (options.fetch ?? globalThis.fetch).bind(globalThis);
  const appview = (options.appviewUrl ?? parsed.appview).replace(/\/+$/, "");
  const did = await resolveDid(parsed.identifier, { fetch: fetchImpl });
  if (!did) throw new Error(`Could not resolve handle ${parsed.identifier}`);
  const client = createLichenClient({ appviewUrl: appview, fetch: fetchImpl });
  const wiki = await client.getWiki({ did, slug: parsed.slug });
  if (!wiki) throw new Error(`Lichen wiki “${parsed.slug}” was not found.`);
  const summaries = await client.listNotes(wiki.uri);
  const warnings: ImportWarning[] = [];
  const notes: ImportNoteInput[] = [];
  const assets: ImportAssetInput[] = [];
  const assetRefs = new Set<string>();
  let homeKey: string | undefined;

  for (const summary of summaries) {
    if (summary.status === "deleted") continue;
    const lookup = await client.getNote({ wiki: wiki.uri, slug: summary.slug });
    if (lookup.status !== "ok") {
      warnings.push({
        file: summary.slug,
        message:
          lookup.status === "deleted"
            ? "Note was deleted in Lichen and was skipped."
            : "Note was not found in Lichen and was skipped.",
      });
      continue;
    }
    const note = lookup.note;
    const key = `lichen:${note.slug}`;
    if (wiki.homeSlug && note.slug === wiki.homeSlug) homeKey = key;
    notes.push({
      key,
      sourcePath: note.slug,
      slug: note.slug,
      title: note.title,
      markdown: note.content,
    });
    for (const ref of blobRefs(note.content)) {
      if (assetRefs.has(ref)) continue;
      assetRefs.add(ref);
      try {
        const blob = await readBlob(appview, ref, fetchImpl);
        if (!blob) {
          warnings.push({ file: note.slug, message: `Could not fetch image ${ref}.` });
          continue;
        }
        assets.push({
          key: `lichen:${ref}`,
          sourcePath: ref,
          bytes: blob.bytes,
          mime: blob.mime,
        });
      } catch (cause) {
        warnings.push({
          file: note.slug,
          message: `Could not fetch image ${ref}: ${cause instanceof Error ? cause.message : String(cause)}`,
        });
      }
    }
  }

  if (!notes.length) throw new Error("This Lichen wiki has no readable notes.");

  return {
    kind: "lichen",
    name: wiki.name || wiki.slug,
    language: wiki.language || undefined,
    homeKey,
    notes,
    assets,
    warnings,
  };
}
