import type { TypstRequest } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";
import type { PageMeta } from "@typbase/typing";

import { describe, expect, it, vi } from "vitest";

import { buildQueryJson, resolveRequestPayloads } from "../src/lib/typstRequests";

vi.mock("~/lib/engineHealth", () => ({ engineAvailable: () => false }));
vi.mock("~/lib/linkIndex", () => ({ getLinkIndex: () => null }));

function page(overrides: Partial<PageMeta> & Pick<PageMeta, "id" | "title" | "path">): PageMeta {
  return {
    kind: "document",
    categoryId: null,
    tags: [],
    ...overrides,
  } as PageMeta;
}

const pages = [
  page({ id: "host", title: "Host", path: "host.typ" }),
  page({
    id: "target",
    title: "Target",
    path: "daily/2026-09-26.typ",
    tags: ["journal"],
  }),
  page({ id: "prev", title: "Previous", path: "daily/2026-09-25.typ" }),
  page({ id: "next", title: "Next", path: "daily/2026-09-27.typ" }),
];

function store(source = "= Target\n"): WorkspaceStore {
  return {
    getPage: (id: string) => pages.find((entry) => entry.id === id),
    listPages: () => pages,
    loadPageText: async (id: string) => (id === "target" ? source : "= Other\n"),
  } as unknown as WorkspaceStore;
}

const request: TypstRequest = { type: "source", value: "/typbase/src/target.typ" };

describe("resolveRequestPayloads embedded pages", () => {
  it("injects the generated imports and the embedded page's note binding", async () => {
    const payloads = await resolveRequestPayloads([request], store(), "host", undefined, {
      typbaseLibPath: "typbase/lib-test.typ",
    });

    expect(payloads).toHaveLength(1);
    const payload = payloads[0]!;
    expect(payload.type).toBe("source");
    if (payload.type !== "source") return;

    expect(payload.text).toContain('#import "/typbase/lib-test.typ" as typbase');
    expect(payload.text).toContain("#import typbase: palette as theme, fonts");
    expect(payload.text).toContain("#let note = (");
    expect(payload.text).toContain('id: "target"');
    expect(payload.text).toContain('title: "Target"');
    expect(payload.text).toContain('previous: "prev"');
    expect(payload.text).toContain('next: "next"');
    expect(payload.text.endsWith("= Target\n")).toBe(true);
  });

  it("limits embedded note neighbors to the site page allowlist", async () => {
    const payloads = await resolveRequestPayloads([request], store(), "host", {
      pageIds: new Set(["host", "target", "next"]),
      site: true,
    });

    expect(payloads).toHaveLength(1);
    const payload = payloads[0]!;
    expect(payload.type).toBe("source");
    if (payload.type !== "source") return;

    expect(payload.text).toContain("previous: none");
    expect(payload.text).toContain('next: "next"');
  });
});

describe("page imports", () => {
  it("serves page sources by path with module imports and no note", async () => {
    const seen: string[] = [];
    const payloads = await resolveRequestPayloads(
      [{ type: "source", value: "/daily/2026-09-26.typ" }],
      store(),
      "host",
      undefined,
      {
        typbaseLibPath: "typbase/lib-test.typ",
        onPageSource: (pageId) => seen.push(pageId),
      },
    );

    expect(seen).toEqual(["target"]);
    expect(payloads).toHaveLength(1);
    const payload = payloads[0]!;
    expect(payload.type).toBe("source");
    if (payload.type !== "source") return;

    expect(payload.text).toContain('#import "/typbase/lib-test.typ" as typbase');
    expect(payload.text).toContain("#import typbase: palette as theme, fonts");
    expect(payload.text).not.toContain("#let note");
    expect(payload.text.endsWith("= Target\n")).toBe(true);
  });

  it("resolves a page import through a temporary rename alias", async () => {
    const aliasedStore = {
      listPages: () => pages,
      listPagesByPath: (path: string) =>
        path === "pages/old.typ" ? [pages.find((entry) => entry.id === "target")!] : [],
      getPage: (id: string) => pages.find((entry) => entry.id === id),
      loadPageText: async (id: string) => (id === "target" ? "= Target\n" : "= Other\n"),
    } as unknown as WorkspaceStore;
    const payloads = await resolveRequestPayloads(
      [{ type: "source", value: "/pages/old.typ" }],
      aliasedStore,
      "host",
    );

    expect(payloads).toHaveLength(1);
    const payload = payloads[0]!;
    expect(payload.type).toBe("source");
    if (payload.type !== "source") return;
    expect(payload.path).toBe("pages/old.typ");
    expect(payload.text.endsWith("= Target\n")).toBe(true);
  });

  it("rejects duplicate page paths and private site imports", async () => {
    const duplicateStore = {
      listPages: () => pages,
      getPage: () => undefined,
      loadPageText: async () => "",
    } as unknown as WorkspaceStore;
    const duplicate = await resolveRequestPayloads(
      [{ type: "source", value: "/pages/dup.typ" }],
      {
        ...duplicateStore,
        listPages: () => [
          ...pages,
          page({ id: "dup1", title: "One", path: "pages/dup.typ" }),
          page({ id: "dup2", title: "Two", path: "pages/dup.typ" }),
        ],
      } as unknown as WorkspaceStore,
      "host",
    );
    expect(duplicate[0]?.type).toBe("source");
    if (duplicate[0]?.type === "source") {
      expect(duplicate[0].text).toContain("Page path pages/dup.typ is ambiguous");
    }

    const privateImport = await resolveRequestPayloads(
      [{ type: "source", value: "/daily/2026-09-26.typ" }],
      store(),
      "host",
      { pageIds: new Set(["host"]), site: true },
    );
    expect(privateImport[0]?.type).toBe("source");
    if (privateImport[0]?.type === "source") {
      expect(privateImport[0].text).toContain("Page target is not part of this site");
    }
  });
});

describe("buildQueryJson filters", () => {
  const queryPages = [
    page({
      id: "home",
      title: "Home",
      path: "pages/home.typ",
      tags: ["Reading Notes/Work"],
    }),
    page({
      id: "day",
      title: "Day",
      path: "daily/2026-11-23.typ",
      tags: ["Reading Notes/Work", "Journal"],
      lang: "fr",
    }),
    page({
      id: "other",
      title: "Other",
      path: "pages/other.typ",
      tags: ["Journal"],
      lang: "en-GB",
    }),
  ];

  const queryStore = {
    listPages: () => queryPages,
    getPage: (id: string) => queryPages.find((entry) => entry.id === id),
    getSettings: () => ({ locale: "en" }),
    loadPageText: async (id: string) => `= ${id}\n`,
  } as unknown as WorkspaceStore;

  const parse = async (path: string) => JSON.parse((await buildQueryJson(path, queryStore))!);

  it("filters pages by tag case-insensitively after decoding", async () => {
    const listed = await parse("typbase/query/pages/by-tag/reading%20notes%2Fwork.json");
    expect(listed.map((entry: PageMeta) => entry.id)).toEqual(["home", "day"]);

    const daily = await parse("typbase/query/daily/by-tag/journal.json");
    expect(daily.map((entry: PageMeta) => entry.id)).toEqual(["day"]);
  });

  it("filters pages by effective language", async () => {
    const english = await parse("typbase/query/pages/by-lang/en.json");
    expect(english.map((entry: PageMeta) => entry.id)).toEqual(["home"]);

    const regional = await parse("typbase/query/pages/by-lang/en-gb.json");
    expect(regional.map((entry: PageMeta) => entry.id)).toEqual(["other"]);

    const french = await parse("typbase/query/pages/by-lang/FR.json");
    expect(french.map((entry: PageMeta) => entry.id)).toEqual(["day"]);
  });

  it("filters daily notes by exact date", async () => {
    const day = await parse("typbase/query/daily/by-date/2026-11-23.json");
    expect(day.map((entry: PageMeta) => entry.id)).toEqual(["day"]);
    expect(await parse("typbase/query/daily/by-date/2026-11-24.json")).toEqual([]);
  });

  it("returns full page metadata with content", async () => {
    const content = await parse("typbase/query/content/day.json");
    expect(content).toMatchObject({
      id: "day",
      title: "Day",
      path: "daily/2026-11-23.typ",
      tags: ["Reading Notes/Work", "Journal"],
      lang: "fr",
      text: "= day\n",
    });
  });

  it("adds derived file stems to page query objects", async () => {
    const listed = await parse("typbase/query/pages.json");
    expect(listed.map((entry: PageMeta & { stem: string }) => entry.stem)).toEqual([
      "home",
      "2026-11-23",
      "other",
    ]);

    const byId = await parse("typbase/query/pages/by-id/day.json");
    expect(byId.stem).toBe("2026-11-23");

    const daily = await parse("typbase/query/daily/by-date/2026-11-23.json");
    expect(daily[0].stem).toBe("2026-11-23");

    const content = await parse("typbase/query/content/day.json");
    expect(content.stem).toBe("2026-11-23");
  });

  it("keeps metadata-only pages linkable without exposing their content", async () => {
    const sectionStore = {
      ...queryStore,
      getSections: (id: string) => [{ title: id }],
    } as unknown as WorkspaceStore;
    const scope = {
      pageIds: new Set(["home"]),
      metadataPageIds: new Set(["other"]),
    };

    const listed = JSON.parse(
      (await buildQueryJson("typbase/query/pages.json", sectionStore, scope))!,
    );
    expect(listed.map((entry: PageMeta) => entry.id)).toEqual(["home", "other"]);

    const linked = JSON.parse(
      (await buildQueryJson("typbase/query/pages/by-id/other.json", sectionStore, scope))!,
    );
    expect(linked.title).toBe("Other");

    expect(await buildQueryJson("typbase/query/content/other.json", sectionStore, scope)).toBe(
      "null",
    );
    expect(await buildQueryJson("typbase/query/sections/other.json", sectionStore, scope)).toBe(
      "[]",
    );
    expect(
      JSON.parse((await buildQueryJson("typbase/query/sections/home.json", sectionStore, scope))!),
    ).toEqual([{ title: "home" }]);
  });

  it("limits tag and language results to the site page allowlist", async () => {
    const content = await buildQueryJson(
      "typbase/query/pages/by-tag/reading%20notes%2Fwork.json",
      queryStore,
      { pageIds: new Set(["home"]), site: true },
    );
    expect(JSON.parse(content!).map((entry: PageMeta) => entry.id)).toEqual(["home"]);

    const english = await buildQueryJson("typbase/query/pages/by-lang/en.json", queryStore, {
      pageIds: new Set(["home"]),
      site: true,
    });
    expect(JSON.parse(english!).map((entry: PageMeta) => entry.id)).toEqual(["home"]);
  });
});
