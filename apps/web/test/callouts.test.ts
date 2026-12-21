import type { Completion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { calloutCompletion } from "../../../packages/codemirror/src/callouts";
import {
  CALLOUT_KINDS,
  formatCallout,
  matchCalloutSnippet,
} from "../../../packages/typing/src/callouts";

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

describe("callout snippets", () => {
  it("matches an open marker before an auto-closed bracket", () => {
    expect(matchCalloutSnippet("> [!wa]", 6)).toEqual({
      from: 0,
      to: 7,
      query: "wa",
    });
    expect(matchCalloutSnippet("  > [!]", 6)).toEqual({
      from: 2,
      to: 7,
      query: "",
    });
    expect(matchCalloutSnippet("text > [!note]", 10)).toBeNull();
  });

  it("formats an empty callout", () => {
    expect(formatCallout("warning")).toBe('#typbase.callout(kind: "warning")[]');
  });

  it("offers kinds filtered by the typed query", () => {
    const state = EditorState.create({ doc: "> [!wa]" });
    const result = calloutCompletion(new CompletionContext(state, 6, false));
    expect(result?.from).toBe(0);
    expect(result?.to).toBe(7);
    expect(result?.options.map((option) => option.label)).toEqual(["warning"]);
  });

  it("inserts the callout with the cursor in the body", () => {
    const state = EditorState.create({ doc: "> [" });
    const context = new CompletionContext(state, 3, false);
    // The marker is incomplete, so a marker completion returns null.
    expect(calloutCompletion(context)).toBeNull();

    const markerState = EditorState.create({ doc: "> [!]" });
    const result = calloutCompletion(new CompletionContext(markerState, 4, false));
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.options.map((option) => option.label)).toEqual([...CALLOUT_KINDS]);

    const warning = result.options.find((option) => option.label === "warning");
    expect(warning).toBeDefined();
    if (!warning) return;
    const spec = applyOption(warning, result.from, result.to ?? result.from);

    expect(spec?.changes.insert).toBe('#typbase.callout(kind: "warning")[]');
    expect(spec?.selection.anchor).toBe('#typbase.callout(kind: "warning")[]'.length - 1);
  });

  it("skips completion outside prose when a prose check rejects the position", () => {
    const state = EditorState.create({ doc: "> [!note]" });
    expect(calloutCompletion(new CompletionContext(state, 8, false), () => false)).toBeNull();
  });
});
