import type { TypstState } from "@typbase/engine";

import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";

import { autocomplete } from "../../../packages/codemirror/src/language";

function imageState(): TypstState {
  return {
    autocomplete: () => ({
      offset: 8,
      completions: [
        {
          type: "constant",
          label: "a3f19c2b4d5e6f70.png",
          apply: "/typbase/blob/a3f19c2b4d5e6f70.png",
          detail: "image/png · 8 B",
        },
      ],
    }),
  } as unknown as TypstState;
}

describe("image completion previews", () => {
  it("shortens blob labels and attaches a preview callback", async () => {
    const state = EditorState.create({ doc: '#image("")' });
    const result = await autocomplete(
      new CompletionContext(state, 8, true),
      "file" as never,
      imageState(),
      undefined,
      (reference) => `/preview/${reference}`,
    );

    const option = result?.options[0];
    expect(option?.label).toBe("a3f19c2b4d5e6f70.png");
    expect(option?.displayLabel).toBe("a3f19c2b4d5e….png");
    expect(typeof option?.info).toBe("function");
  });

  it("keeps plain detail text without a preview resolver", async () => {
    const state = EditorState.create({ doc: '#image("")' });
    const result = await autocomplete(
      new CompletionContext(state, 8, true),
      "file" as never,
      imageState(),
    );

    const option = result?.options[0];
    expect(option?.displayLabel).toBeUndefined();
    expect(option?.info).toBe("image/png · 8 B");
  });
});

describe("completion info", () => {
  it("parses backticks into inline code", async () => {
    const state = EditorState.create({ doc: "foo" });
    const typstState = {
      autocomplete: () => ({
        offset: 0,
        completions: [{ type: "func", label: "foo", detail: "A `value` here." }],
      }),
    } as unknown as TypstState;
    const result = await autocomplete(
      new CompletionContext(state, 3, true),
      "file" as never,
      typstState,
    );

    const info = result?.options[0]?.info;
    expect(typeof info).toBe("function");

    type FakeNode = { tag: string; text?: string; textContent?: string };
    const children: FakeNode[] = [];
    vi.stubGlobal("document", {
      createElement: (tag: string) => ({
        tag,
        append: (...nodes: FakeNode[]) => children.push(...nodes),
      }),
      createTextNode: (text: string) => ({ tag: "#text", text }),
    });
    try {
      (info as () => unknown)();
      expect(children.map((child) => child.tag)).toEqual(["#text", "code", "#text"]);
      expect(children[1]?.textContent).toBe("value");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
