import type { Completion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { wikilinkCompletion } from "../../../packages/codemirror/src/wikilinks";
import {
  formatEmbed,
  formatPageLink,
  matchWikilink,
  rankWikilinkPages,
} from "../../../packages/typing/src/wikilinks";

const pages = [
  { id: "home", title: "Home", path: "pages/home.typ", aliases: ["Start", "Old Home"] },
  { id: "today", title: "Today", path: "daily/2026-12-18.typ" },
];

type ApplySpec = {
  changes: { from: number; to: number; insert: string };
  selection: { anchor: number };
};

function applyOption(option: Completion, from: number, to: number): ApplySpec | undefined {
  let spec: ApplySpec | undefined;
  const apply = option.apply;
  if (typeof apply !== "function") return undefined;
  const view = {
    dispatch(value: ApplySpec) {
      spec = value;
    },
  } as unknown as EditorView;
  apply(view, option, from, to);

  return spec;
}

describe("wikilink snippets", () => {
  it("matches open, closed, and aliased snippets", () => {
    expect(matchWikilink("[[]]", 2)).toMatchObject({
      from: 0,
      to: 4,
      query: "",
      alias: "",
      closed: true,
      embed: false,
    });
    expect(matchWikilink("See [[Today|today's note", 24)).toMatchObject({
      from: 4,
      to: 24,
      query: "Today",
      alias: "today's note",
      closed: false,
      embed: false,
    });
    expect(matchWikilink("See [[Today]] later", 8)).toMatchObject({
      from: 4,
      to: 13,
      query: "To",
      closed: true,
      embed: false,
    });
  });

  it("matches embeds with their leading bang", () => {
    expect(matchWikilink("![[Home]]", 6)).toMatchObject({
      from: 0,
      to: 9,
      query: "Hom",
      closed: true,
      embed: true,
    });
  });

  it("splits page, anchor, and alias", () => {
    expect(matchWikilink("See [[Home#Intro|start]] now", 22)).toMatchObject({
      query: "Home",
      anchor: "Intro",
      hasAnchor: true,
      alias: "start",
    });
    expect(matchWikilink("[[#Intro]]", 8)).toMatchObject({
      query: "",
      anchor: "Intro",
      hasAnchor: true,
    });
  });

  it("ranks exact and prefix page matches before the rest", () => {
    expect(rankWikilinkPages(pages, "home").map((page) => page.id)).toEqual(["home"]);
    expect(rankWikilinkPages(pages, "to").map((page) => page.id)).toEqual(["today"]);
    expect(rankWikilinkPages(pages, "start").map((page) => page.id)).toEqual(["home"]);
    expect(rankWikilinkPages(pages, "old").map((page) => page.id)).toEqual(["home"]);
  });

  it("formats a page link with an optional alias", () => {
    expect(formatPageLink("home", "Start here")).toBe('#typbase.page-link("home")[Start here]');
    expect(formatPageLink("home", "", "intro")).toBe('#typbase.page-link("home#intro")');
  });

  it("formats an embed", () => {
    expect(formatEmbed("home")).toBe('#typbase.embed("home")');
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

  it("completes embeds without offering page creation", () => {
    const state = EditorState.create({ doc: "![[]]" });
    const context = new CompletionContext(state, 3, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      createPage: () => ({ id: "new", title: "New page", path: "pages/new-page.typ" }),
    });
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.from).toBe(0);
    expect(result.to).toBe(5);
    expect(result.options.map((option) => option.label)).toEqual(["Home", "Today"]);

    const first = result.options[0];
    const spec = first ? applyOption(first, result.from, result.to ?? result.from) : undefined;
    expect(spec?.changes.insert).toBe('#typbase.embed("home")');
    expect(spec?.selection.anchor).toBe('#typbase.embed("home")'.length);

    const typed = EditorState.create({ doc: "![[New page]]" });
    const typedResult = wikilinkCompletion(new CompletionContext(typed, 11, false), {
      pages: () => pages,
      createPage: () => ({ id: "new", title: "New page", path: "pages/new-page.typ" }),
    });
    expect(typedResult).toBeNull();
  });

  it("hides create when an exact page title or alias already matches", () => {
    const state = EditorState.create({ doc: "[[Home]]" });
    const context = new CompletionContext(state, 6, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      createPage: () => pages[0]!,
    });
    expect(result?.options.map((option) => option.label)).toEqual(["Home"]);

    const aliasState = EditorState.create({ doc: "[[Start]]" });
    const aliasContext = new CompletionContext(aliasState, 7, false);
    const aliasResult = wikilinkCompletion(aliasContext, {
      pages: () => pages,
      createPage: () => pages[1]!,
    });
    expect(aliasResult?.options.map((option) => option.label)).toEqual(["Home"]);
  });

  it("matches aliases and shows them in the detail", () => {
    const state = EditorState.create({ doc: "[[Old]]" });
    const context = new CompletionContext(state, 5, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      createPage: () => pages[0]!,
    });
    expect(result?.options[0]?.label).toBe("Home");
    expect(result?.options[0]?.detail).toContain("Old Home");
  });

  it("completes headings after a hash and inserts an anchor link", () => {
    const state = EditorState.create({ doc: "[[Home#In]]" });
    const context = new CompletionContext(state, 9, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      anchors: () => [
        { id: "intro", title: "Introduction", kind: "heading", level: 1 },
        { id: "details", title: "Details", kind: "heading", level: 2 },
      ],
    });
    expect(result?.options.map((option) => option.label)).toEqual(["Introduction"]);
    expect(result?.options[0]?.type).toBe("heading");
    expect(result?.options[0]?.detail).toBeUndefined();
    const option = result?.options[0];
    const spec = option ? applyOption(option, result.from, result.to ?? result.from) : undefined;
    expect(spec?.changes.insert).toBe('#typbase.page-link("home#intro")[Introduction]');
  });

  it("completes anchors for the current page and keeps an explicit alias", () => {
    const state = EditorState.create({ doc: "[[#De|read this]]" });
    const context = new CompletionContext(state, 15, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      currentPageId: () => "today",
      anchors: (pageId) =>
        pageId === "today" ? [{ id: "details", title: "Details", kind: "heading", level: 2 }] : [],
    });
    expect(result?.options[0]?.type).toBe("heading");
    const option = result?.options[0];
    const spec = option ? applyOption(option, result.from, result.to ?? result.from) : undefined;
    expect(spec?.changes.insert).toBe('#typbase.page-link("today#details")[read this]');
  });

  it("uses a label icon type for explicit label anchors", () => {
    const state = EditorState.create({ doc: "[[Home#pl]]" });
    const context = new CompletionContext(state, 9, false);
    const result = wikilinkCompletion(context, {
      pages: () => pages,
      anchors: () => [{ id: "plot", title: "plot", kind: "label" }],
    });
    expect(result?.options[0]?.type).toBe("label");
    expect(result?.options[0]?.detail).toBeUndefined();
  });

  it("does not complete anchors on embeds", () => {
    const state = EditorState.create({ doc: "![[Home#In]]" });
    const context = new CompletionContext(state, 11, false);
    expect(
      wikilinkCompletion(context, {
        pages: () => pages,
        anchors: () => [{ id: "intro", title: "Introduction", kind: "heading" }],
      }),
    ).toBeNull();
  });

  it("skips completion outside prose when a prose check rejects the position", () => {
    const state = EditorState.create({ doc: "`[[Home]]`" });
    const context = new CompletionContext(state, 7, false);
    expect(wikilinkCompletion(context, { pages: () => pages }, () => false)).toBeNull();
  });
});
