import { afterEach, describe, expect, it } from "vitest";

import {
  pageCaret,
  rememberPageCaret,
  requestPageInsert,
  setPageInsertHandler,
} from "../src/lib/pageInsert";

afterEach(() => {
  setPageInsertHandler(undefined);
});

describe("page insert requests", () => {
  it("uses the mounted editor only for its own page", () => {
    const calls: Array<{ pageId: string; text: string }> = [];
    setPageInsertHandler((pageId, text) => {
      calls.push({ pageId, text });

      return pageId === "page-a";
    });

    expect(requestPageInsert("page-a", "hello")).toBe(true);
    expect(requestPageInsert("page-b", "hello")).toBe(false);
    expect(calls).toEqual([
      { pageId: "page-a", text: "hello" },
      { pageId: "page-b", text: "hello" },
    ]);
  });

  it("remembers a caret per page", () => {
    rememberPageCaret("caret-a", 12);
    rememberPageCaret("caret-b", 3);

    expect(pageCaret("caret-a")).toBe(12);
    expect(pageCaret("caret-b")).toBe(3);
    expect(pageCaret("caret-c")).toBeUndefined();
  });
});
