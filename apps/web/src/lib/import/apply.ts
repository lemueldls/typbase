import type { WorkspaceStore } from "@typbase/storage";
import type { PageMeta } from "@typbase/typing";

import { anchorKey, markdownToTypst, typstEscape } from "~/lib/markdown/import";

import type { ImportApplyResult, ImportPlan, ImportWarning, PlannedAsset } from "./types";

function reportSource(plan: ImportPlan, warnings: ImportWarning[], assetCount: number): string {
  const lines = [
    "= Import report",
    "",
    `Imported from ${typstEscape(plan.name)}: ${plan.pages.length} pages and ${assetCount} attachments.`,
  ];
  if (warnings.length) {
    lines.push("", `== Warnings (${warnings.length})`, "");
    const shown = warnings.slice(0, 500);
    for (const warning of shown) {
      const prefix = warning.file ? `${warning.file}: ` : "";
      lines.push(`- ${typstEscape(prefix + warning.message)}`);
    }
    if (warnings.length > shown.length) {
      lines.push("", `…and ${warnings.length - shown.length} more warnings.`);
    }
  } else {
    lines.push("", "No warnings were reported.");
  }

  return `${lines.join("\n")}\n`;
}

export interface ImportApplyOptions {
  /** Workspace name chosen in the import form; defaults to the bundle name. */
  name?: string;
}

export async function applyImportPlan(
  store: WorkspaceStore,
  plan: ImportPlan,
  options: ImportApplyOptions = {},
): Promise<ImportApplyResult> {
  if (!plan.pages.length) throw new Error("The import did not find any pages.");
  if (store.listPages().length) {
    throw new Error("Import needs an empty workspace.");
  }

  const warnings: ImportWarning[] = [...plan.warnings];
  const seenWarnings = new Set(
    warnings.map((warning) => `${warning.file ?? ""}\0${warning.message}`),
  );
  const warn = (warning: ImportWarning): void => {
    const key = `${warning.file ?? ""}\0${warning.message}`;
    if (seenWarnings.has(key)) return;
    seenWarnings.add(key);
    warnings.push(warning);
  };

  const categories = new Map<string, string>();
  for (const name of plan.categories) {
    const category = await store.addCategory(name);
    categories.set(name, category.id);
  }

  const pagesByKey = new Map<string, PageMeta>();
  const importedPages: PageMeta[] = [];
  for (const planned of plan.pages) {
    const categoryId = planned.categoryName ? (categories.get(planned.categoryName) ?? null) : null;
    const meta = await store.createPage({
      title: planned.title,
      path: planned.path,
      kind: "document",
      categoryId,
      tags: planned.tags,
      aliases: planned.aliases,
      description: planned.description,
      lang: planned.lang ?? null,
      cover: planned.cover ?? null,
      content: "",
    });
    pagesByKey.set(planned.key, meta);
    importedPages.push(meta);
  }

  const usedAssets = new Set<PlannedAsset>();
  const converted: Array<{ id: string; source: string }> = [];
  for (const planned of plan.pages) {
    const meta = pagesByKey.get(planned.key);
    if (!meta) continue;
    const sourcePath = planned.sourcePath;
    const context = {
      currentPageId: meta.id,
      currentSourcePath: sourcePath,
      resolvePage: (target: string) => {
        const targetPage = plan.resolvePage(target, sourcePath);
        if (!targetPage) return null;
        const targetMeta = pagesByKey.get(targetPage.key);
        if (!targetMeta) return null;

        return {
          id: targetMeta.id,
          title: targetPage.title,
          resolveAnchor: (anchor: string) => targetPage.anchors.get(anchorKey(anchor)),
        };
      },
      resolveCurrentAnchor: (anchor: string) => planned.anchors.get(anchorKey(anchor)),
      resolveAsset: (source: string) => {
        const asset = plan.resolveAsset(source, sourcePath);
        if (!asset) return null;
        usedAssets.add(asset);

        return { reference: asset.reference, mime: asset.mime };
      },
    };
    const result = markdownToTypst(planned.markdown, context);
    for (const message of result.warnings) {
      warn({ file: planned.sourcePath, message });
    }
    converted.push({ id: meta.id, source: result.source });
  }

  const storedHashes = new Set<string>();
  for (const asset of usedAssets) {
    if (storedHashes.has(asset.hash)) continue;
    storedHashes.add(asset.hash);
    await store.putBlob(asset.bytes);
  }
  for (const entry of converted) {
    await store.setPageText(entry.id, entry.source);
  }

  const homeMeta = (plan.homeKey ? pagesByKey.get(plan.homeKey) : undefined) ?? importedPages[0]!;
  const workspaceName = options.name?.trim() || plan.name;
  store.updateSettings({ name: workspaceName, homePageId: homeMeta.id });

  let reportPageId: string | null = null;
  if (warnings.length) {
    const report = await store.createPage({
      title: "Import report",
      path: "pages/import-report.typ",
      content: reportSource(plan, warnings, usedAssets.size),
    });
    reportPageId = report.id;
  }

  return {
    pages: importedPages,
    warnings,
    homePageId: homeMeta.id,
    reportPageId,
  };
}
