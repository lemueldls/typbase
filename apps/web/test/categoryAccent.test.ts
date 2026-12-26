import type { Category } from "@typbase/typing";

import { CATEGORY_HUES } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import {
  DAILY_ACCENT_HUE,
  accentHue,
  categoryHue,
  hueColorVar,
  pageAccent,
} from "../src/lib/categoryAccent";

describe("category accents", () => {
  it("hashes category ids to a stable hue", () => {
    const hue = categoryHue("research");

    expect(CATEGORY_HUES).toContain(hue);
    expect(categoryHue("research")).toBe(hue);
  });

  it("prefers an explicit category color", () => {
    expect(categoryHue("research", "red")).toBe("red");
  });

  it("reserves cyan for daily notes", () => {
    expect(CATEGORY_HUES).not.toContain("cyan");
    expect(categoryHue("research", "cyan" as never)).not.toBe("cyan");
    expect(hueColorVar(DAILY_ACCENT_HUE)).toBe("var(--color-cyan)");
  });

  it("colors uncategorized daily notes but leaves regular pages neutral", () => {
    expect(accentHue({ categoryId: null, daily: true }, [])).toBe(DAILY_ACCENT_HUE);
    expect(pageAccent({ categoryId: null, path: "daily/2026-12-26.typ" }, [])).toBe(
      DAILY_ACCENT_HUE,
    );
    expect(pageAccent({ categoryId: null, path: "pages/note.typ" }, [])).toBeNull();
  });

  it("uses a category color for categorized pages and daily notes", () => {
    const categories: Category[] = [{ id: "journal", name: "Journal", color: "violet" }];

    expect(pageAccent({ categoryId: "journal", path: "daily/2026-12-26.typ" }, categories)).toBe(
      "violet",
    );
    expect(pageAccent({ categoryId: "journal", path: "pages/note.typ" }, categories)).toBe(
      "violet",
    );
    expect(pageAccent({ categoryId: "missing", path: "pages/note.typ" }, categories)).toBe(
      categoryHue("missing"),
    );
  });

  it("maps a hue token to its palette variable", () => {
    expect(hueColorVar("cyan")).toBe("var(--color-cyan)");
  });
});
