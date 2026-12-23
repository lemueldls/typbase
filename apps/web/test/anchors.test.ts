import type { AnchorSpan } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";

import { formatPageHref, parsePageHref, splitPageTarget } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import { AnchorIndex } from "../src/lib/anchors";

describe("page link targets", () => {
  it("parses and formats optional anchors", () => {
    expect(splitPageTarget("page-a#intro")).toEqual({ pageId: "page-a", anchor: "intro" });
    expect(splitPageTarget("page-a")).toEqual({ pageId: "page-a" });
    expect(parsePageHref("typbase://page/page-a#intro")).toEqual({
      pageId: "page-a",
      anchor: "intro",
    });
    expect(parsePageHref("https://typst.app")).toBeNull();
    expect(formatPageHref("page-a", "intro")).toBe("typbase://page/page-a#intro");
  });
});

describe("AnchorIndex", () => {
  it("indexes pages for completion and resolves cached anchors", async () => {
    const pages = [{ id: "a" }, { id: "b" }];
    const texts: Record<string, string> = { a: "= Intro <sec>", b: "= Details" };
    const store = {
      workspaceId: "w",
      listPages: () => pages,
      getPage: (id: string) => pages.find((page) => page.id === id) ?? null,
      loadPageText: async (id: string) => texts[id] ?? "",
      onLocalCommit: () => () => {},
      onStructureChange: () => () => {},
    } as unknown as WorkspaceStore;
    const extract = async (text: string): Promise<AnchorSpan[]> =>
      text.includes("Intro")
        ? [{ id: "sec", title: "Intro", kind: "heading", from: 0, to: 15 }]
        : [{ id: "details", title: "Details", kind: "heading", from: 0, to: 9 }];

    const index = new AnchorIndex(store, extract);
    await index.start();

    expect(index.get("a").map((anchor) => anchor.id)).toEqual(["sec"]);
    expect(index.completionAnchors()).toEqual([
      { pageId: "a", label: "Intro", value: "sec", kind: "heading" },
      { pageId: "b", label: "Details", value: "details", kind: "heading" },
    ]);
    expect(await index.resolve("b", "details")).toMatchObject({ id: "details" });
  });

  it("loads a page on demand when it has not been swept yet", async () => {
    const store = {
      workspaceId: "w",
      listPages: () => [{ id: "a" }],
      getPage: (id: string) => (id === "a" ? { id } : null),
      loadPageText: async () => "= Intro <sec>",
      onLocalCommit: () => () => {},
      onStructureChange: () => () => {},
    } as unknown as WorkspaceStore;
    const index = new AnchorIndex(store, async () => [
      { id: "sec", title: "Intro", kind: "heading", from: 0, to: 15 },
    ]);

    expect(await index.resolve("a", "sec")).toMatchObject({ id: "sec" });
    expect(await index.resolve("missing", "sec")).toBeUndefined();
  });
});
