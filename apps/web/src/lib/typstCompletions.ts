import type { TypstState } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";

import { blobReference, mimeExtension, sniffMime } from "@typbase/storage";

import { effectiveLocale } from "~/composables/appLocale";
import { specString } from "~/lib/packages";

/** One value the engine offers inside a string argument. */
export interface CompletionValue {
  /** Text shown and matched in the completion list. */
  label: string;
  /** Text inserted into the source. */
  value: string;
  /** Optional detail line shown beside the entry. */
  detail?: string;
}

/** One page anchor offered after `#` in a page-link target. */
export interface CompletionAnchor {
  pageId: string;
  label: string;
  value: string;
  kind?: string;
}

/**
 * Workspace lists the engine's completion pass reads. Keys match
 * `CompletionData` in `packages/engine/src/complete.rs`.
 */
interface CompletionData {
  pages: CompletionValue[];
  categories: CompletionValue[];
  /** Distinct page tags, including tags on daily notes. */
  tags: CompletionValue[];
  /** Effective page languages, from `lang` or the workspace locale. */
  langs: CompletionValue[];
  /** Months with at least one daily note, as `YYYY-MM`. */
  months: CompletionValue[];
  /** Dates with a daily note, as `YYYY-MM-DD`. */
  dates: CompletionValue[];
  plugins: CompletionValue[];
  /** Image blobs offered inside `#image("…")`. */
  images: CompletionValue[];
  /** Installed package specs (`@namespace/name:version`) for `#import`. */
  packages: string[];
  /** Heading and label anchors for page-link targets. */
  anchors: CompletionAnchor[];
  /** Workspace page paths for `#import` and `#include`. */
  sources: CompletionValue[];
}

const DAILY_PATH = /^daily\/(\d{4}-\d{2}-\d{2})\.typ$/;

/** Sniffed MIME per blob hash. Blob entries do not store a media type. */
const imageMimeCache = new WeakMap<WorkspaceStore, Map<string, string>>();

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Lists image blobs as `#image` path completions. */
export async function imageCompletionData(store: WorkspaceStore): Promise<CompletionValue[]> {
  const entries = await store.listBlobs();
  let cache = imageMimeCache.get(store);
  if (!cache) {
    cache = new Map();
    imageMimeCache.set(store, cache);
  }

  const seen = new Set<string>();
  const images: CompletionValue[] = [];

  for (const entry of entries) {
    seen.add(entry.hash);
    let mime = cache.get(entry.hash);
    if (!mime) {
      const bytes = await store.getBlob(entry.hash);
      if (!bytes) continue;
      mime = sniffMime(bytes);
      cache.set(entry.hash, mime);
    }
    if (!mime.startsWith("image/")) continue;

    const extension = mimeExtension(mime);
    images.push({
      label: `${entry.hash}.${extension}`,
      value: blobReference(entry.hash, mime),
      detail: `${mime} · ${sizeLabel(entry.size)}`,
    });
  }

  for (const hash of cache.keys()) {
    if (!seen.has(hash)) cache.delete(hash);
  }

  return images.sort((left, right) => left.value.localeCompare(right.value));
}

function completionValues(values: Iterable<string>): CompletionValue[] {
  const byKey = new Map<string, string>();
  for (const raw of values) {
    const value = raw.trim();
    if (!value) continue;

    const key = value.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, value);
  }

  return [...byKey.values()]
    .sort((left, right) => left.localeCompare(right))
    .map((value) => ({ label: value, value }));
}

export function workspaceCompletionData(
  store: WorkspaceStore,
  images: readonly CompletionValue[] = [],
  anchors: readonly CompletionAnchor[] = [],
): CompletionData {
  const pages = store.listPages();
  const categories = store.listCategories();
  const months = new Map<string, number>();
  const dates: CompletionValue[] = [];
  const tags: string[] = [];
  const fallbackLang = effectiveLocale(store.getSettings());

  for (const page of pages) {
    tags.push(...(page.tags ?? []));
    const date = DAILY_PATH.exec(page.path)?.[1];
    if (!date) continue;

    dates.push({ label: date, value: date, detail: page.title });
    const month = date.slice(0, 7);
    months.set(month, (months.get(month) ?? 0) + 1);
  }

  return {
    pages: pages.map((page) => ({
      label: page.title || page.path,
      value: page.id,
      detail: page.path,
    })),
    categories: categories.map((category) => ({
      label: category.name,
      value: category.id,
    })),
    tags: completionValues(tags),
    langs: completionValues(pages.map((page) => page.lang?.trim() || fallbackLang)),
    months: [...months.entries()]
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([month, count]) => ({
        label: month,
        value: month,
        detail: `${count} daily ${count === 1 ? "note" : "notes"}`,
      })),
    dates: dates.sort((left, right) => right.value.localeCompare(left.value)),
    plugins: store.listPluginInstances().map((instance) => ({
      label: instance.title || instance.pluginId,
      value: instance.id,
      detail: instance.pluginId,
    })),
    images: [...images],
    packages: store.getSettings().installedPackages.map((pkg) => specString(pkg)),
    anchors: [...anchors],
    sources: pages.map((page) => ({
      label: `/${page.path}`,
      value: `/${page.path}`,
      detail: page.title || page.path,
    })),
  };
}

export function applyCompletionData(
  state: TypstState,
  store: WorkspaceStore,
  images: readonly CompletionValue[] = [],
  anchors: readonly CompletionAnchor[] = [],
): void {
  try {
    state.setCompletionData(workspaceCompletionData(store, images, anchors));
  } catch (error) {
    console.warn("[typst] completion data update failed:", error);
  }
}
