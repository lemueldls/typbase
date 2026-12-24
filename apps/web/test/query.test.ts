import { pageStem, parseQueryPath } from "@typbase/typing";
import { describe, expect, it } from "vitest";

describe("parseQueryPath", () => {
  it("parses kinds and decoded filter pairs", () => {
    expect(parseQueryPath("typbase/query/pages/by-category/work.json")).toEqual({
      kind: "pages",
      filterName: "by-category",
      filterValue: "work",
    });
    expect(parseQueryPath("typbase/query/pages/by-tag/reading%20notes%2Fwork.json")).toEqual({
      kind: "pages",
      filterName: "by-tag",
      filterValue: "reading notes/work",
    });
    expect(parseQueryPath("typbase/query/daily/by-date/2026-11-23.json")).toEqual({
      kind: "daily",
      filterName: "by-date",
      filterValue: "2026-11-23",
    });
  });

  it("parses single-segment filters and rejects unknown kinds", () => {
    expect(parseQueryPath("typbase/query/content/2026-11-23.json")).toEqual({
      kind: "content",
      filterName: "2026-11-23",
      filterValue: null,
    });
    expect(parseQueryPath("typbase/query/nope.json")).toBeNull();
  });

  it("keeps malformed percent escapes as text", () => {
    expect(parseQueryPath("typbase/query/pages/by-tag/100%.json")?.filterValue).toBe("100%");
  });
});

describe("pageStem", () => {
  it("returns the file stem from a page path", () => {
    expect(pageStem("pages/ångström-的笔记.typ")).toBe("ångström-的笔记");
    expect(pageStem("daily/2026-11-23.typ")).toBe("2026-11-23");
    expect(pageStem("pages/readme")).toBe("readme");
  });
});
