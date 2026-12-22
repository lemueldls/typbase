import { MemoryBackend, WorkspaceStore } from "@typbase/storage";
import { describe, expect, it } from "vitest";

describe("page details", () => {
  it("defaults and normalizes metadata", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "page-details");
    const page = await store.createPage({
      title: "Details",
      tags: [" Tag ", "tag", "second"],
      aliases: [" Old Name ", "old name", ""],
      description: "  Summary  ",
      lang: " en-GB ",
      cover: " https://example.com/cover.png ",
    });

    const created = store.getPage(page.id);
    expect(created?.tags).toEqual(["Tag", "second"]);
    expect(created?.aliases).toEqual(["Old Name"]);
    expect(created?.description).toBe("Summary");
    expect(created?.lang).toBe("en-GB");
    expect(created?.cover).toBe("https://example.com/cover.png");

    await store.updatePageDetails(page.id, {
      tags: [" New ", "new", ""],
      aliases: ["A", "a", " B "],
      description: "  Updated  ",
      lang: "   ",
      cover: null,
    });

    const updated = store.getPage(page.id);
    expect(updated?.tags).toEqual(["New"]);
    expect(updated?.aliases).toEqual(["A", "B"]);
    expect(updated?.description).toBe("Updated");
    expect(updated?.lang).toBeNull();
    expect(updated?.cover).toBeNull();
  });

  it("reads older pages with empty defaults", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "page-details-legacy");
    const seeded = store.listPages()[0];

    expect(seeded?.aliases).toEqual([]);
    expect(seeded?.description).toBe("");
    expect(seeded?.lang).toBeNull();
    expect(seeded?.cover).toBeNull();
  });
});
