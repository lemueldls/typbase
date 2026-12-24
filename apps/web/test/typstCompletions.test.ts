import type { WorkspaceStore } from "@typbase/storage";
import type { InstalledPackage } from "@typbase/typing";

import { describe, expect, it, vi } from "vitest";

import { imageCompletionData, workspaceCompletionData } from "../src/lib/typstCompletions";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TEXT = new TextEncoder().encode("hello");

function storeWith(input: {
  pages: Array<{
    id: string;
    path: string;
    title: string;
    tags?: string[];
    lang?: string | null;
  }>;
  categories?: Array<{ id: string; name: string }>;
  plugins?: Array<{ id: string; pluginId: string; title: string }>;
  installedPackages?: InstalledPackage[];
  locale?: string;
}): WorkspaceStore {
  return {
    listPages: () => input.pages,
    listCategories: () => input.categories ?? [],
    listPluginInstances: () => input.plugins ?? [],
    getSettings: () => ({
      installedPackages: input.installedPackages ?? [],
      locale: input.locale ?? "en",
    }),
  } as unknown as WorkspaceStore;
}

describe("workspace completion data", () => {
  it("shows page titles and inserts ids", () => {
    const data = workspaceCompletionData(
      storeWith({
        pages: [
          { id: "page-welcome", path: "pages/welcome.typ", title: "Welcome" },
          { id: "page-notes", path: "pages/notes.typ", title: "" },
        ],
      }),
    );

    expect(data.pages).toEqual([
      { label: "Welcome", value: "page-welcome", detail: "pages/welcome.typ" },
      { label: "pages/notes.typ", value: "page-notes", detail: "pages/notes.typ" },
    ]);
  });

  it("lists page paths for import and include completion", () => {
    const data = workspaceCompletionData(
      storeWith({
        pages: [
          { id: "page-welcome", path: "pages/welcome.typ", title: "Welcome" },
          { id: "page-notes", path: "pages/notes.typ", title: "" },
        ],
      }),
    );

    expect(data.sources).toEqual([
      { label: "/pages/welcome.typ", value: "/pages/welcome.typ", detail: "Welcome" },
      { label: "/pages/notes.typ", value: "/pages/notes.typ", detail: "pages/notes.typ" },
    ]);
  });

  it("derives sorted months and dates from daily paths", () => {
    const data = workspaceCompletionData(
      storeWith({
        pages: [
          { id: "day-one", path: "daily/2026-10-05.typ", title: "October 5" },
          { id: "day-two", path: "daily/2026-11-23.typ", title: "November 23" },
          { id: "day-three", path: "daily/2026-11-01.typ", title: "November 1" },
          { id: "regular", path: "pages/welcome.typ", title: "Welcome" },
        ],
      }),
    );

    expect(data.months).toEqual([
      { label: "2026-11", value: "2026-11", detail: "2 daily notes" },
      { label: "2026-10", value: "2026-10", detail: "1 daily note" },
    ]);
    expect(data.dates.map((date) => date.value)).toEqual([
      "2026-11-23",
      "2026-11-01",
      "2026-10-05",
    ]);
  });

  it("lists distinct tags and effective page languages", () => {
    const data = workspaceCompletionData(
      storeWith({
        locale: "en",
        pages: [
          { id: "a", path: "pages/a.typ", title: "A", tags: ["Reading", "Work"], lang: null },
          { id: "b", path: "pages/b.typ", title: "B", tags: ["reading"], lang: "fr" },
          { id: "c", path: "pages/c.typ", title: "C", tags: ["Journal"], lang: "en-GB" },
        ],
      }),
    );

    expect(data.tags).toEqual([
      { label: "Journal", value: "Journal" },
      { label: "Reading", value: "Reading" },
      { label: "Work", value: "Work" },
    ]);
    expect(data.langs).toEqual([
      { label: "en", value: "en" },
      { label: "en-GB", value: "en-GB" },
      { label: "fr", value: "fr" },
    ]);
  });

  it("lists categories and plugin instances by their display names", () => {
    const data = workspaceCompletionData(
      storeWith({
        pages: [],
        categories: [{ id: "cat-work", name: "Work" }],
        plugins: [{ id: "instance-calendar", pluginId: "calendar", title: "Team calendar" }],
      }),
    );

    expect(data.categories).toEqual([{ label: "Work", value: "cat-work" }]);
    expect(data.plugins).toEqual([
      { label: "Team calendar", value: "instance-calendar", detail: "calendar" },
    ]);
  });

  it("lists installed Typst package specs for import completion", () => {
    const data = workspaceCompletionData(
      storeWith({
        pages: [],
        installedPackages: [
          { namespace: "preview", name: "cetz", version: "0.3.4" },
          { namespace: "preview", name: "tablex", version: "0.0.7" },
        ],
      }),
    );

    expect(data.packages).toEqual(["@preview/cetz:0.3.4", "@preview/tablex:0.0.7"]);
  });

  it("lists image blobs with cached sniffed MIME types", async () => {
    let entries = [
      { hash: "a3f19c2b4d5e6f70", size: PNG.length },
      { hash: "bbbbbbbbbbbbbbbb", size: TEXT.length },
    ];
    const getBlob = vi.fn(async (hash: string) => (hash === "a3f19c2b4d5e6f70" ? PNG : TEXT));
    const store = {
      listBlobs: async () => entries,
      getBlob,
    } as unknown as WorkspaceStore;

    expect(await imageCompletionData(store)).toEqual([
      {
        label: "a3f19c2b4d5e6f70.png",
        value: "/typbase/blob/a3f19c2b4d5e6f70.png",
        detail: "image/png · 8 B",
      },
    ]);
    expect(getBlob).toHaveBeenCalledTimes(2);

    expect(await imageCompletionData(store)).toEqual([
      {
        label: "a3f19c2b4d5e6f70.png",
        value: "/typbase/blob/a3f19c2b4d5e6f70.png",
        detail: "image/png · 8 B",
      },
    ]);
    expect(getBlob).toHaveBeenCalledTimes(2);

    entries = [];
    expect(await imageCompletionData(store)).toEqual([]);
    expect(getBlob).toHaveBeenCalledTimes(2);
  });

  it("passes image completion values to the engine payload", () => {
    const images = [
      {
        label: "a3f19c2b4d5e6f70.png",
        value: "/typbase/blob/a3f19c2b4d5e6f70.png",
        detail: "image/png · 8 B",
      },
    ];
    const data = workspaceCompletionData(storeWith({ pages: [] }), images);

    expect(data.images).toEqual(images);
  });

  it("passes page anchors to the engine payload", () => {
    const anchors = [
      { pageId: "home", label: "Intro", value: "intro", kind: "heading" },
      { pageId: "home", label: "plot", value: "plot", kind: "label" },
    ];
    const data = workspaceCompletionData(storeWith({ pages: [] }), [], anchors);

    expect(data.anchors).toEqual(anchors);
  });
});
