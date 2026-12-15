//! Rendered frame widgets keep their DOM when a document edit only shifts
//! their source range.

import type { EditorView } from "@codemirror/view";
import type { SvgRangedFrame } from "@typbase/engine";

import { describe, expect, it } from "vitest";

import { TypstWidget } from "../../../packages/codemirror/src/frames";

function frame(start: number, end: number): SvgRangedFrame {
  return {
    range: { start, end },
    render: {
      svg: '<svg viewBox="0 0 10 10"></svg>',
      width: 10,
      height: 10,
      xOffset: 0,
      yOffset: 0,
      textTop: 0,
      hash: 42,
    },
  };
}

function fakeContainer(): { dom: HTMLElement; svgWrites: () => number } {
  let writes = 0;
  const dom = {
    dataset: {},
    style: { setProperty() {} },
    setHTMLUnsafe() {
      writes += 1;
    },
  };

  return { dom: dom as unknown as HTMLElement, svgWrites: () => writes };
}

function widget(view: EditorView, source: SvgRangedFrame): TypstWidget {
  return new TypstWidget(
    view,
    source,
    true,
    {} as never,
    {} as never,
    undefined,
    100,
    undefined,
    undefined,
    true,
    [],
    "test.typ",
  );
}

describe("frame widget reuse", () => {
  it("reuses the DOM when only the source range moves", () => {
    const view = {} as unknown as EditorView;
    const oldWidget = widget(view, frame(0, 1));
    const moved = widget(view, frame(5, 6));
    const { dom, svgWrites } = fakeContainer();

    expect(oldWidget.eq(moved)).toBe(false);
    expect(moved.updateDOM(dom, view, oldWidget)).toBe(true);
    expect(dom.dataset.frameFrom).toBe("5");
    expect(dom.dataset.frameTo).toBe("6");
    expect(svgWrites()).toBe(1);

    const movedAgain = widget(view, frame(9, 10));
    expect(movedAgain.updateDOM(dom, view, moved)).toBe(true);
    expect(dom.dataset.frameFrom).toBe("9");
    expect(svgWrites()).toBe(1);
  });
});
