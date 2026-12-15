import type { Range } from "@codemirror/state";
import type { SourceStyleSpan } from "@typbase/engine";

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export const sourceStyleEffect = StateEffect.define<{ decorations: DecorationSet }>({});

export const sourceStyleField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    const effect = transaction.effects.find((e) => e.is(sourceStyleEffect));

    if (effect) return effect.value.decorations;

    return decorations.map(transaction.changes);
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});

export function sameSourceStyles(
  left: readonly SourceStyleSpan[],
  right: readonly SourceStyleSpan[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (span, index) =>
        span.from === right[index]?.from &&
        span.to === right[index]?.to &&
        span.color === right[index]?.color &&
        span.weight === right[index]?.weight &&
        span.italic === right[index]?.italic,
    )
  );
}

/**
 * Paint for source ranges whose compiled Typst style differs from the defaults.
 */
export function buildSourceStyleDecorations(spans: readonly SourceStyleSpan[]): DecorationSet {
  const marks: Range<Decoration>[] = [];

  for (const span of spans) {
    if (span.from >= span.to) continue;

    const style: string[] = [];
    if (span.color) style.push(`color: ${span.color}`);
    if (span.weight !== undefined) style.push(`font-weight: ${span.weight}`);
    if (span.italic) style.push("font-style: italic");
    if (style.length === 0) continue;

    marks.push(
      Decoration.mark({ attributes: { style: style.join("; ") } }).range(span.from, span.to),
    );
  }

  return Decoration.set(marks, true);
}
