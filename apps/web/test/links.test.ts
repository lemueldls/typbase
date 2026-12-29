import { describe, expect, it } from "vitest";

import type { LinkRecord } from "../src/lib/links";

import {
  extractLinksFallback,
  extractPageTargets,
  extractRenderedDynamicLinks,
  instrumentDynamicPageLinks,
  linkTargets,
  resolveDynamicRecords,
  resolveDynamicPageLinks,
  toLinkRecords,
} from "../src/lib/links";

/** A record as the extractor leaves a dynamic call: span only, no target. */
function dynamicSpan(from: number, to: number): LinkRecord {
  return {
    kind: "page-link",
    target: "",
    from,
    to,
    target_from: from + 18,
    target_to: to - 1,
    dynamic: true,
    callSignature: `${from}:${to}`,
    sourceId: "source",
    targetId: null,
    snippet: { text: "#typbase.page-link(page.id)", from: 0, to: 28 },
    pending: false,
  };
}

describe("resolveDynamicRecords", () => {
  it("points every target at the loop that produced it", () => {
    const records = resolveDynamicRecords([dynamicSpan(10, 40)], ["a", "b"]);
    expect(records.map((record) => record.targetId)).toEqual(["a", "b"]);
    expect(records.every((record) => record.from === 10 && record.to === 40)).toBe(true);
    expect(records.every((record) => record.dynamic)).toBe(true);
  });

  it("pairs targets with calls when the counts line up", () => {
    const records = resolveDynamicRecords([dynamicSpan(0, 20), dynamicSpan(30, 50)], ["a", "b"]);
    expect(records.map((record) => [record.targetId, record.from])).toEqual([
      ["a", 0],
      ["b", 30],
    ]);
  });

  it("falls back to the first call when a loop makes more targets than calls", () => {
    const records = resolveDynamicRecords(
      [dynamicSpan(0, 20), dynamicSpan(30, 50)],
      ["a", "b", "c"],
    );
    expect(records.map((record) => record.targetId)).toEqual(["a", "b", "c"]);
    expect(records.every((record) => record.from === 0)).toBe(true);
  });

  it("returns nothing without a span", () => {
    expect(resolveDynamicRecords([], ["a"])).toEqual([]);
  });
});

describe("extractPageTargets", () => {
  it("reads page hrefs in order without duplicates", () => {
    const html =
      '<a href="typbase://page/a">A</a>' +
      '<a href="typbase://page/b">B</a>' +
      '<a href="typbase://page/a">A</a>';

    expect(extractPageTargets(html)).toEqual(["a", "b"]);
  });

  it("ignores links that are not page links", () => {
    expect(extractPageTargets('<a href="https://typst.app">x</a>')).toEqual([]);
  });

  it("resolves anchored links to their page id", () => {
    const html = '<a href="typbase://page/a#intro">A</a><a href="typbase://page/b#details">B</a>';

    expect(extractPageTargets(html)).toEqual(["a", "b"]);
  });
});

describe("dynamic page-link provenance", () => {
  it("instruments only dynamic page-link calls", () => {
    const source = '#typbase.page-link(next.id)\n#typbase.page-link("fixed")';
    const from = source.indexOf("#typbase.page-link");
    const to = source.indexOf("\n");
    const targetFrom = source.indexOf("next.id");
    const spans = [
      {
        kind: "page-link",
        target: "",
        from,
        to,
        target_from: targetFrom,
        target_to: targetFrom + "next.id".length,
        dynamic: true,
      },
    ];

    const instrumented = instrumentDynamicPageLinks(source, "#let typbase = (:)", spans);

    expect(instrumented.source).toBe(
      '#typbaseResolvePageLink(0, next.id)\n#typbase.page-link("fixed")',
    );
    expect(instrumented.prelude).toContain(
      'class: "typbaseResolvePageLinkCall-" + str(call_index)',
    );
    expect(instrumented.prelude).toContain("(typbase.page-link)(page_id, ..rest)");
    expect(instrumented).toMatchObject({
      callSites: [{ from, to, signature: source.slice(from, targetFrom + "next.id".length) }],
    });
  });

  it("keeps code-mode calls in code mode", () => {
    const source = "#for page in pages { typbase.page-link(page.id) }";
    const from = source.indexOf("typbase.page-link");
    const to = source.indexOf(")", from) + 1;
    const targetFrom = source.indexOf("page.id", from);
    const instrumented = instrumentDynamicPageLinks(source, "", [
      {
        kind: "page-link",
        target: "",
        from,
        to,
        target_from: targetFrom,
        target_to: targetFrom + "page.id".length,
        dynamic: true,
      },
    ]);

    expect(instrumented.source).toBe("#for page in pages { typbaseResolvePageLink(0, page.id) }");
  });

  it("maps rendered links to the innermost dynamic call and keeps unmarked targets", () => {
    const html =
      '<span class="typbaseResolvePageLinkCall-0"><a href="typbase://page/golden">Golden</a>' +
      '<span class="typbaseResolvePageLinkCall-1"><a href="typbase://page/attention">Attention</a></span></span>' +
      '<a href="typbase://page/static">Static</a>';
    const resolution = extractRenderedDynamicLinks(
      html,
      [
        { from: 10, to: 20, signature: "golden call" },
        { from: 30, to: 40, signature: "attention call" },
      ],
      "typbaseResolvePageLinkCall-",
    );

    expect(resolution).toEqual({
      links: [
        { target: "golden", from: 10, to: 20 },
        { target: "attention", from: 30, to: 40 },
      ],
      unassignedTargets: ["static"],
      callSites: [
        { from: 10, to: 20, signature: "golden call" },
        { from: 30, to: 40, signature: "attention call" },
      ],
    });
  });

  it("uses each marked range instead of pairing by target order", () => {
    const first = dynamicSpan(0, 20);
    first.snippet.text = "Continue reading call";
    const second = dynamicSpan(30, 50);
    second.snippet.text = "page.id loop";
    const records = resolveDynamicPageLinks([first, second], {
      links: [
        { target: "attention", from: 30, to: 50 },
        { target: "golden", from: 0, to: 20 },
      ],
      unassignedTargets: [],
      callSites: [
        { from: 0, to: 20, signature: "0:20" },
        { from: 30, to: 50, signature: "30:50" },
      ],
    });

    expect(records.map((record) => [record.targetId, record.snippet.text])).toEqual([
      ["attention", "page.id loop"],
      ["golden", "Continue reading call"],
    ]);
  });

  it("keeps a marked link when an unmarked target matches a static link", () => {
    const pageLink = dynamicSpan(0, 20);
    const embed = { ...dynamicSpan(30, 50), kind: "embed" };
    const records = resolveDynamicPageLinks(
      [pageLink, embed],
      {
        links: [{ target: "shared", from: 0, to: 20 }],
        unassignedTargets: ["shared"],
        callSites: [{ from: 0, to: 20, signature: "0:20" }],
      },
      new Set(["shared"]),
    );

    expect(records.map((record) => [record.kind, record.targetId])).toEqual([
      ["page-link", "shared"],
    ]);
  });
});

describe("extractLinksFallback", () => {
  it("keeps the page id and anchor for page links", () => {
    const spans = extractLinksFallback('#typbase.page-link("a#intro")\n');
    expect(spans[0]).toMatchObject({ kind: "page-link", target: "a", anchor: "intro" });
  });
});

describe("toLinkRecords", () => {
  it("resolves page aliases", () => {
    const targets = linkTargets([
      {
        id: "page-a",
        path: "pages/a.typ",
        title: "A",
        kind: "document",
        categoryId: null,
        tags: [],
        aliases: ["Old Name"],
        createdAt: 0,
        updatedAt: 0,
        pinned: false,
        publishedAt: null,
        publishUri: null,
      },
    ]);

    expect(targets.get("page-a")).toBe("page-a");
    expect(targets.get("pages/a.typ")).toBe("page-a");
    expect(targets.get("Old Name")).toBe("page-a");
  });

  it("keeps a dynamic call with a null target and its call snippet", () => {
    const source = "#typbase.page-link(page.id)\n";
    const records = toLinkRecords(
      "source",
      [
        {
          kind: "page-link",
          target: "",
          from: 0,
          to: source.trimEnd().length,
          target_from: "#typbase.page-link(".length,
          target_to: source.trimEnd().length - 1,
          dynamic: true,
        },
      ],
      new Map(),
      source,
    );

    expect(records).toHaveLength(1);
    expect(records[0]?.dynamic).toBe(true);
    expect(records[0]?.targetId).toBeNull();
    expect(records[0]?.snippet.text).toBe("#typbase.page-link(page.id)");
  });
});
