import { describe, expect, it } from "vitest";

import {
  pageViewers,
  parsePresence,
  presenceInitials,
  presenceViewers,
  viewerEditing,
  viewersByPage,
  type PresenceData,
} from "../src/lib/presence";

function presence(
  name: string,
  pageId: string | null,
  cursor: PresenceData["cursor"] = null,
  editing = cursor !== null,
): PresenceData {
  return {
    persona: { name, color: "#4f9ddb", avatar: null },
    pageId,
    cursor,
    editing,
  };
}

describe("presence", () => {
  it("parses page, cursor, and editing awareness", () => {
    expect(
      parsePresence({
        persona: { name: "Ada", color: "#e8555f", avatar: "https://example.test/ada.png" },
        pageId: "page-a",
        cursor: { docId: "page-a", from: 4, to: 7 },
        editing: true,
      }),
    ).toEqual({
      persona: { name: "Ada", color: "#e8555f", avatar: "https://example.test/ada.png" },
      pageId: "page-a",
      cursor: { docId: "page-a", from: 4, to: 7 },
      editing: true,
    });
  });

  it("derives page id and editing state for legacy payloads", () => {
    expect(
      parsePresence({
        persona: { name: "Old", color: "#e8555f" },
        cursor: { docId: "page-a", from: 1, to: 1 },
      }),
    ).toMatchObject({ pageId: "page-a", editing: true });
  });

  it("keeps an explicit null page id even when a cursor is present", () => {
    expect(
      parsePresence({
        persona: { name: "Ada", color: "#e8555f" },
        pageId: null,
        cursor: { docId: "page-a", from: 1, to: 1 },
      })?.pageId,
    ).toBeNull();
  });

  it("drops malformed awareness", () => {
    expect(parsePresence(null)).toBeNull();
    expect(parsePresence({ persona: { name: "", color: "#fff" } })).toBeNull();
    expect(parsePresence({ persona: { name: "Ada", color: "#fff" }, cursor: "bad" })).toEqual({
      persona: { name: "Ada", color: "#fff", avatar: null },
      pageId: null,
      cursor: null,
      editing: false,
    });
  });

  it("groups viewers by page and ignores page-less peers in markers", () => {
    const snapshot = new Map<string, PresenceData>([
      ["a", presence("Zed", "page-a", { docId: "page-a", from: 2, to: 2 })],
      ["b", presence("Ada", "page-a")],
      ["c", presence("Bob", "page-b")],
      ["d", presence("Cal", null)],
    ]);

    expect(pageViewers(snapshot, "page-a").map((viewer) => viewer.name)).toEqual(["Ada", "Zed"]);
    expect(
      viewersByPage(snapshot)
        .get("page-b")
        ?.map((viewer) => viewer.name),
    ).toEqual(["Bob"]);
    expect(viewersByPage(snapshot).has("null")).toBe(false);
  });

  it("only treats a focused editor on the same page as editing", () => {
    const [editing, viewing, elsewhere] = presenceViewers(
      new Map<string, PresenceData>([
        ["a", presence("Ada", "page-a", { docId: "page-a", from: 2, to: 2 }, true)],
        ["b", presence("Bob", "page-a", { docId: "page-a", from: 5, to: 5 }, false)],
        ["c", presence("Cal", "page-a", { docId: "page-b", from: 0, to: 0 }, true)],
      ]),
    );

    expect(viewerEditing(editing!)).toBe(true);
    expect(viewerEditing(viewing!)).toBe(false);
    expect(viewerEditing(elsewhere!)).toBe(false);
  });

  it("builds initials from names", () => {
    expect(presenceInitials("Ada Lovelace")).toBe("AL");
    expect(presenceInitials("Ada")).toBe("AD");
    expect(presenceInitials("  ")).toBe("?");
  });
});
