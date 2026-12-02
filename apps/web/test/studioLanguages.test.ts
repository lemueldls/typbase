import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { cssLanguage, jsonLanguage } from "../src/lib/studioLanguages";

function nodeNames(language: typeof jsonLanguage, doc: string): string[] {
  const state = EditorState.create({ doc, extensions: [language] });
  const tree = ensureSyntaxTree(state, doc.length, 5000);
  const names: string[] = [];

  tree?.iterate({
    enter: (node) => {
      names.push(node.name);
    },
  });

  return names;
}

describe("studio languages", () => {
  it("highlights JSON keys, strings, and numbers", () => {
    const names = nodeNames(jsonLanguage, '{"title": "Hello", "count": 2}');

    expect(names).toContain("propertyName");
    expect(names).toContain("string");
    expect(names).toContain("number");
  });

  it("highlights CSS selectors, properties, and values", () => {
    const names = nodeNames(cssLanguage, ".card { color: var(--text); }");

    expect(names).toContain("typeName");
    expect(names).toContain("propertyName");
    expect(names).toContain("variableName");
  });
});
