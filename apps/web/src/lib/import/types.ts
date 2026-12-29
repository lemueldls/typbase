import type { PageMeta } from "@typbase/typing";

export interface ImportWarning {
  file?: string;
  message: string;
}

export interface ImportNoteInput {
  /** Stable key inside the bundle. */
  key: string;
  /** Source path for Obsidian, slug for Lichen. */
  sourcePath: string;
  markdown: string;
  /** Source-provided title, when the API has one. */
  title?: string;
  slug?: string;
}

export interface ImportAssetInput {
  key: string;
  sourcePath: string;
  bytes: Uint8Array;
  mime?: string;
}

export interface ImportBundle {
  kind: "obsidian" | "lichen";
  name: string;
  language?: string;
  homeKey?: string;
  notes: ImportNoteInput[];
  assets: ImportAssetInput[];
  warnings: ImportWarning[];
}

export interface PlannedAsset {
  key: string;
  sourcePath: string;
  bytes: Uint8Array;
  mime: string;
  hash: string;
  reference: string;
}

export interface PlannedPage {
  key: string;
  sourcePath: string;
  slug?: string;
  title: string;
  /** Virtual Typst path, e.g. `pages/notes/foo.typ`. */
  path: string;
  markdown: string;
  aliases: string[];
  tags: string[];
  description?: string;
  lang?: string | null;
  cover?: string | null;
  categoryName?: string;
  anchors: Map<string, string>;
}

export interface ImportPlan {
  kind: ImportBundle["kind"];
  name: string;
  language?: string;
  homeKey?: string;
  pages: PlannedPage[];
  assets: PlannedAsset[];
  categories: string[];
  warnings: ImportWarning[];
  resolvePage(target: string, currentSourcePath: string | undefined): PlannedPage | null;
  resolveAsset(source: string, currentSourcePath: string | undefined): PlannedAsset | null;
}

export interface ImportApplyResult {
  pages: PageMeta[];
  warnings: ImportWarning[];
  homePageId: string | null;
  reportPageId: string | null;
}
