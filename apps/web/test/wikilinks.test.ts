import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { wikilinkCompletion } from "../../../packages/codemirror/src/wikilinks";
import {
  formatPageLink,
  matchWikilink,
  rankWikilinkPages,
} from "../../../packages/typing/src/wikilinks";

const pages = [
  { id: "home", title: "Home", path: "pages/home.typ" },
  { id: "today", title: "Today", path: "daily/2026-12-18.typ" },
];

describe("wikilink snippets", () => {
  it("matches open, closed, and aliased snippets", () => {
    expect(matchWikilink("[[]]", 2)).toMatchObject({
      from: 0,
      to: 4,
      query: "",
      alias: "",
      closed: true,
    });
    expect(matchWikilink("See [[Today|today's note", 24)).toMatchObject({
      from: 4,
      to: 24,
      query: "Today",
      alias: "today's note",
      closed: false,
    });
    expect(matchWikilink("See [[Today]] later", 8)).toMatchObject({
      from: 4,
      to: 13,
      query: "To",
      closed: true,
    });
  });

  it("ranks exact and prefix page matches before the rest", () => {
    expect(rankWikilinkPages(pages, "home").map((page) => page.id)).toEqual(["home"]);
    expect(rankWikilinkPages(pages, "to").map((page) => page.id)).toEqual(["today"]);
  });

  it("formats a page link with an optional alias", () => {
    expect(formatPageLink("home", "Start here")).toBe('#typbase.page-link("home")[Start here]');
  });

  it("offers existing pages and an optional create entry", async () => {
    const state = EditorState.create({ doc: "[[]]" });
    const context = new CompletionContext(state, 2, false);
    const result = wikilinkCompletion(context, { pages: () => pages });
    expect(result?.from).toBe(0);
    expect(result?.to).toBe(4);
    expect(result?.options.map((option) => option.label)).toEqual(["Home", "Today"]);
    expect(result?.options.map((option) => option.type)).toEqual(["page", "page"]);

    const createState = EditorState.create({ doc: "[[New page]]" });
    const createContext = new CompletionContext(createState, 10, false);
    const createResult = wikilinkCompletion(createContext, {
      pages: () => pages,
      createPage: () => ({ id: "new", title: "New page", path: "pages/new-page.typ" }),
      labels: { createPage: (title) => `Create ${title}` },
    });
    expect(createResult?.options.map((option) => option.label)).toContain("Create New page");
    expect(createResult?.options.find((option) => option.label === "Create New page")?.type).toBe(
      "page-create",
    );
  });

  it("hides create when an exact page title already matches", () => {
    const state = EditorState.create({ doc: "[[Home]]" });
    const context = new CompletionContext(state, 6, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      createPage: () => pages[0]!,
    });
    expect(result?.options.map((option) => option.label)).toEqual(["Home"]);
  });

  it("skips completion outside prose when a prose check rejects the position", () => {
    const state = EditorState.create({ doc: "`[[Home]]`" });
    const context = new CompletionContext(state, 7, false);
    expect(wikilinkCompletion(context, { pages: () => pages }, () => false)).toBeNull();
  });
});
