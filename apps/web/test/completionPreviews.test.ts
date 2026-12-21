import type { TypstState } from "@typbase/engine";

import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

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
