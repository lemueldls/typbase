import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { buildPresenceDecorations, type PresencePeer } from "../src/lib/presenceCursor";

function peers(cursor: PresencePeer["cursor"]): Map<string, PresencePeer> {
  return new Map([
    [
      "peer",
      {
        persona: { name: "Peer", color: "#4f9ddb" },
        cursor,
      },
    ],
  ]);
}

describe("presenceCursors", () => {
  it("renders a collapsed peer selection as a zero-height cursor widget", () => {
    const state = EditorState.create({ doc: "Hello" });
    const decorations = buildPresenceDecorations(
      state,
      "doc",
      peers({ docId: "doc", from: 2, to: 2 }),
    );

    expect(decorations.size).toBe(1);
    decorations.between(0, state.doc.length, (_from, _to, value) => {
      expect(value.spec.widget.estimatedHeight).toBe(0);
    });
  });

  it("renders a non-empty peer selection as a mark and a cursor widget", () => {
    const state = EditorState.create({ doc: "Hello" });
    const decorations = buildPresenceDecorations(
      state,
      "doc",
      peers({ docId: "doc", from: 1, to: 3 }),
    );

    expect(decorations.size).toBe(2);
  });

  it("leaves a cursor inside a replaced frame to the frame overlay", () => {
    const state = EditorState.create({ doc: "Hello" });
    const decorations = buildPresenceDecorations(
      state,
      "doc",
      peers({ docId: "doc", from: 3, to: 3 }),
      [{ from: 0, to: 5, block: true }],
    );

    expect(decorations.size).toBe(0);
  });

  it("keeps only the source part of a selection crossing a replaced frame", () => {
    const state = EditorState.create({ doc: "Hello world" });
    const decorations = buildPresenceDecorations(
      state,
      "doc",
      peers({ docId: "doc", from: 5, to: 11 }),
      [{ from: 2, to: 8, block: false }],
    );
    const ranges: Array<{ from: number; to: number; mark: boolean; widget: boolean }> = [];
    decorations.between(0, state.doc.length, (from, to, value) => {
      ranges.push({
        from,
        to,
        mark: value.spec.class === "typbase-remote-cursor",
        widget: Boolean(value.spec.widget),
      });
    });

    expect(ranges).toEqual([
      { from: 8, to: 11, mark: true, widget: false },
      { from: 11, to: 11, mark: false, widget: true },
    ]);
  });
});
