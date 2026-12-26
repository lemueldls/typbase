import type { Category, CategoryHue, PageMeta } from "@typbase/typing";

import { CATEGORY_HUES, isCategoryHue } from "@typbase/typing";

/** Uncategorized daily notes use this reserved hue everywhere. */
export const DAILY_ACCENT_HUE = "cyan" as const;

export type AccentHue = CategoryHue | typeof DAILY_ACCENT_HUE;

/** Palette hue for a category. */
export function categoryHue(categoryId: string, explicit?: CategoryHue | null): CategoryHue {
  if (isCategoryHue(explicit)) return explicit;

  let hash = 0;
  for (const char of categoryId) hash = (hash * 31 + char.charCodeAt(0)) | 0;

  return CATEGORY_HUES[Math.abs(hash) % CATEGORY_HUES.length] ?? "blue";
}

/** CSS color value for a palette hue token. */
export function hueColorVar(hue: AccentHue): string {
  return `var(--color-${hue})`;
}

/** Resolves a page-like subject to its accent hue. Null means no flair. */
export function accentHue(
  subject: { categoryId: string | null; daily?: boolean },
  categories: readonly Pick<Category, "id" | "color">[],
): AccentHue | null {
  if (subject.categoryId) {
    const category = categories.find((entry) => entry.id === subject.categoryId);
    return categoryHue(subject.categoryId, category?.color);
  }

  return subject.daily ? DAILY_ACCENT_HUE : null;
}

/** Accent hue for a page. Categorized daily notes keep the category color. */
export function pageAccent(
  page: Pick<PageMeta, "categoryId" | "path">,
  categories: readonly Pick<Category, "id" | "color">[],
): AccentHue | null {
  return accentHue(
    { categoryId: page.categoryId, daily: page.path.startsWith("daily/") },
    categories,
  );
}
