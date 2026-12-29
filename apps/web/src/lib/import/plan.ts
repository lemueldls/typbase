import { blobId, blobReference, hashBytes, sniffMime } from "@typbase/storage";
import { normalizePosixPath, posixBasename, posixDirname, slugify } from "@typbase/typing";

import { frontmatterText, parseFrontmatter } from "~/lib/markdown/frontmatter";
import { anchorKey, scanMarkdownAnchors } from "~/lib/markdown/import";

import type { ImportBundle, ImportPlan, ImportWarning, PlannedAsset, PlannedPage } from "./types";

export interface ImportPlanOptions {
  /** Create a category from each top-level source folder. Defaults to Obsidian only. */
  foldersAsCategories?: boolean;
}

const KNOWN_FRONTMATTER = new Set([
  "title",
  "aliases",
  "alias",
  "tags",
  "tag",
  "description",
  "summary",
  "lang",
  "language",
  "cover",
  "image",
  "cssclasses",
  "created",
  "updated",
  "date",
  "published",
  "permalink",
  "slug",
  "draft",
  "publish",
  "status",
  "weather",
  "mood",
  "author",
  "authors",
  "source",
  "url",
  "rating",
]);

function cleanSlug(value: string, maxLength = 80): string {
  const slug = slugify(value);
  if (slug.length <= maxLength) return slug;

  return slug.slice(0, maxLength).replace(/-+$/g, "") || "untitled";
}

function uniquePath(base: string, used: Set<string>): string {
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = base.replace(/\.typ$/i, `-${suffix}.typ`);
    suffix++;
  }
  used.add(candidate.toLowerCase());

  return candidate;
}

function sourceStem(sourcePath: string): string {
  return posixBasename(sourcePath).replace(/\.(?:md|markdown)$/i, "");
}

function pagePathFor(
  note: ImportBundle["notes"][number],
  kind: ImportBundle["kind"],
  used: Set<string>,
): string {
  if (kind === "lichen") {
    const leaf = cleanSlug(note.slug || note.title || sourceStem(note.sourcePath));

    return uniquePath(`pages/${leaf}.typ`, used);
  }

  const source = normalizePosixPath(note.sourcePath);
  const segments = source.split("/").filter(Boolean);
  const leaf = cleanSlug(sourceStem(segments.at(-1) ?? "untitled"));
  const dirs = segments
    .slice(0, -1)
    .map((segment) => cleanSlug(segment))
    .filter(Boolean);
  const base = dirs.length ? `pages/${dirs.join("/")}/${leaf}.typ` : `pages/${leaf}.typ`;

  return uniquePath(base, used);
}

function normalizePath(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // Keep the raw path when percent-decoding fails.
  }

  return normalizePosixPath(decoded);
}

function pathLower(value: string): string {
  return normalizePath(value).toLowerCase();
}

function basenameLower(value: string): string {
  return posixBasename(pathLower(value));
}

function addPageKey(map: Map<string, PlannedPage[]>, raw: string, page: PlannedPage): void {
  const key = raw.trim().toLowerCase();
  if (!key) return;
  const list = map.get(key);
  if (list) {
    if (!list.includes(page)) list.push(page);
  } else {
    map.set(key, [page]);
  }
}

function listify(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === "string" || typeof entry === "number" ? String(entry) : ""))
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,\n]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  return [];
}

function assetIndexes(assets: PlannedAsset[]): {
  raw: Map<string, PlannedAsset>;
  paths: Map<string, PlannedAsset>;
  bases: Map<string, PlannedAsset[]>;
} {
  const raw = new Map<string, PlannedAsset>();
  const paths = new Map<string, PlannedAsset>();
  const bases = new Map<string, PlannedAsset[]>();
  for (const asset of assets) {
    raw.set(asset.key.toLowerCase(), asset);
    raw.set(asset.sourcePath.toLowerCase(), asset);
    try {
      const url = new URL(asset.sourcePath);
      raw.set(url.href.toLowerCase(), asset);
      raw.set(url.pathname.toLowerCase(), asset);
    } catch {
      // Not an absolute URL.
    }
    const normalized = pathLower(asset.sourcePath);
    paths.set(normalized, asset);
    const base = basenameLower(asset.sourcePath);
    const list = bases.get(base);
    if (list) list.push(asset);
    else bases.set(base, [asset]);
  }

  return { raw, paths, bases };
}

export async function buildImportPlan(
  bundle: ImportBundle,
  options: ImportPlanOptions = {},
): Promise<ImportPlan> {
  const warnings: ImportWarning[] = [...bundle.warnings];
  const usedPaths = new Set<string>();
  const foldersAsCategories = options.foldersAsCategories ?? bundle.kind === "obsidian";
  const unknownKeys = new Map<string, number>();
  const pages: PlannedPage[] = [];

  for (const note of bundle.notes) {
    const parsed = parseFrontmatter(note.markdown);
    if (parsed.error) {
      warnings.push({
        file: note.sourcePath,
        message: `Frontmatter could not be parsed: ${parsed.error}`,
      });
    }
    for (const key of Object.keys(parsed.data)) {
      if (KNOWN_FRONTMATTER.has(key.toLowerCase())) continue;
      unknownKeys.set(key, (unknownKeys.get(key) ?? 0) + 1);
    }

    const data = parsed.data;
    const stem = sourceStem(note.sourcePath);
    const title = note.title?.trim() || frontmatterText(data, ["title"]) || stem || "Untitled";
    const tags = listify(data.tags ?? data.tag)
      .map((tag) => tag.replace(/^#+/, "").trim())
      .filter(Boolean);
    const aliases = listify(data.aliases ?? data.alias);
    const description = frontmatterText(data, ["description", "summary"]) || undefined;
    const lang =
      frontmatterText(data, ["lang", "language"]) ||
      (bundle.kind === "lichen" ? (bundle.language?.trim() ?? "") : "") ||
      undefined;
    const cover = frontmatterText(data, ["cover", "image"]) || undefined;
    const sourcePath = normalizePosixPath(note.sourcePath);
    const directories = sourcePath.split("/").filter(Boolean).slice(0, -1);
    const categoryName =
      foldersAsCategories && directories.length ? directories[0]!.trim() || undefined : undefined;
    const anchorScan = scanMarkdownAnchors(note.markdown);
    const anchors = new Map<string, string>();
    for (const heading of anchorScan.headings) {
      if (!anchors.has(anchorKey(heading.title))) anchors.set(anchorKey(heading.title), heading.id);
      if (!anchors.has(anchorKey(heading.id))) anchors.set(anchorKey(heading.id), heading.id);
    }
    for (const block of anchorScan.blockIds) {
      if (!anchors.has(anchorKey(block))) anchors.set(anchorKey(block), block);
      if (!anchors.has(anchorKey(`^${block}`))) anchors.set(anchorKey(`^${block}`), block);
    }

    pages.push({
      key: note.key,
      sourcePath,
      slug: note.slug,
      title,
      path: pagePathFor(note, bundle.kind, usedPaths),
      markdown: note.markdown,
      aliases,
      tags,
      description,
      lang,
      cover,
      categoryName,
      anchors,
    });
  }

  if (unknownKeys.size) {
    const summary = [...unknownKeys.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12)
      .map(([key, count]) => `${key} (${count})`)
      .join(", ");
    warnings.push({ message: `Frontmatter properties kept only as metadata: ${summary}` });
  }

  const pageIndex = new Map<string, PlannedPage[]>();
  for (const page of pages) {
    addPageKey(pageIndex, page.key, page);
    addPageKey(pageIndex, page.sourcePath, page);
    addPageKey(pageIndex, page.sourcePath.replace(/\.(?:md|markdown)$/i, ""), page);
    addPageKey(pageIndex, basenameLower(page.sourcePath), page);
    addPageKey(pageIndex, basenameLower(page.sourcePath).replace(/\.(?:md|markdown)$/i, ""), page);
    addPageKey(pageIndex, page.title, page);
    addPageKey(pageIndex, page.path, page);
    addPageKey(pageIndex, page.path.replace(/\.typ$/i, ""), page);
    if (page.slug) addPageKey(pageIndex, page.slug, page);
    for (const alias of page.aliases) addPageKey(pageIndex, alias, page);
  }

  const plannedAssets: PlannedAsset[] = [];
  for (const asset of bundle.assets) {
    const fullHash = await hashBytes(asset.bytes);
    const id = blobId(fullHash);
    const mime =
      asset.mime && asset.mime !== "application/octet-stream" ? asset.mime : sniffMime(asset.bytes);
    plannedAssets.push({
      key: asset.key,
      sourcePath: asset.sourcePath,
      bytes: asset.bytes,
      mime,
      hash: id,
      reference: blobReference(id, mime),
    });
  }
  const assets = assetIndexes(plannedAssets);

  function resolvePage(target: string, currentSourcePath: string | undefined): PlannedPage | null {
    const raw = target.trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    const tryKey = (key: string): PlannedPage[] => {
      const direct = pageIndex.get(key);
      return direct ? [...direct] : [];
    };
    const candidates: PlannedPage[] = [];
    const push = (list: PlannedPage[]) => {
      for (const page of list) if (!candidates.includes(page)) candidates.push(page);
    };
    push(tryKey(lower));
    if (!candidates.length) {
      const normalized = pathLower(raw);
      push(tryKey(normalized));
      push(tryKey(normalized.replace(/\.(?:md|markdown)$/i, "")));
      if (currentSourcePath) {
        const currentDir = posixDirname(currentSourcePath);
        const joined = currentDir ? pathLower(`${currentDir}/${raw}`) : pathLower(raw);
        push(tryKey(joined));
        push(tryKey(joined.replace(/\.(?:md|markdown)$/i, "")));
      }
    }
    if (!candidates.length && raw.includes("/")) {
      const normalized = `/${pathLower(raw)}`;
      for (const page of pages) {
        const source = `/${pathLower(page.sourcePath)}`;
        if (source.endsWith(normalized) || source.endsWith(`${normalized}.md`)) push([page]);
      }
    }
    if (!candidates.length) {
      const base = basenameLower(raw);
      push(tryKey(base));
      push(tryKey(base.replace(/\.(?:md|markdown)$/i, "")));
    }
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0]!;
    if (currentSourcePath) {
      const currentTop = currentSourcePath.split("/")[0]?.toLowerCase();
      const sameFolder = candidates.find(
        (page) => page.sourcePath.split("/")[0]?.toLowerCase() === currentTop,
      );
      if (sameFolder) return sameFolder;
    }

    return candidates[0]!;
  }

  function resolveAsset(
    source: string,
    currentSourcePath: string | undefined,
  ): PlannedAsset | null {
    const raw = source.trim().replace(/^<|>$/g, "");
    if (!raw) return null;
    const rawHit = assets.raw.get(raw.toLowerCase());
    if (rawHit) return rawHit;
    let path = raw;
    try {
      const url = new URL(raw);
      path = url.pathname;
      const urlHit =
        assets.raw.get(url.pathname.toLowerCase()) ?? assets.paths.get(pathLower(url.pathname));
      if (urlHit) return urlHit;
    } catch {
      // Relative path.
    }
    const clean = path.split(/[?#]/, 1)[0] ?? path;
    const candidates: string[] = [];
    if (currentSourcePath) {
      const currentDir = posixDirname(currentSourcePath);
      candidates.push(currentDir ? pathLower(`${currentDir}/${clean}`) : pathLower(clean));
    }
    candidates.push(pathLower(clean));
    for (const candidate of candidates) {
      const hit = assets.paths.get(candidate);
      if (hit) return hit;
    }
    const baseList = assets.bases.get(basenameLower(clean));
    if (baseList?.length === 1) return baseList[0]!;

    return null;
  }

  const homeKey =
    (bundle.homeKey
      ? pages.find((page) => page.key === bundle.homeKey || page.slug === bundle.homeKey)?.key
      : undefined) ??
    pages.find((page) =>
      ["home", "index", "readme"].includes(
        (page.slug || page.title || sourceStem(page.sourcePath)).toLowerCase(),
      ),
    )?.key ??
    pages[0]?.key;

  const categories = [
    ...new Set(
      pages
        .map((page) => page.categoryName)
        .filter((name): name is string => Boolean(name?.trim())),
    ),
  ];

  return {
    kind: bundle.kind,
    name: bundle.name,
    language: bundle.language,
    homeKey,
    pages,
    assets: plannedAssets,
    categories,
    warnings,
    resolvePage,
    resolveAsset,
  };
}
