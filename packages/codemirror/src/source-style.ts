import type { Range } from "@codemirror/state";
import type { SourceStyleSpan } from "@typbase/engine";

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export interface SourceStyleDecorations {
  colors: DecorationSet;
  emphasis: DecorationSet;
}

export const sourceStyleEffect = StateEffect.define<SourceStyleDecorations>({});

/**
 * Weight and slant from the compiled paint. Kept inner to syntax marks so a
 * resolved heading weight beats the size class.
 */
export const sourceEmphasisField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    const effect = transaction.effects.find((e) => e.is(sourceStyleEffect));

    if (effect) return effect.value.emphasis;

    return decorations.map(transaction.changes);
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});

/**
 * Resolved text color as the outer wrapper. Syntax token colors sit inside it
 * and keep their own paint; uncolored tokens inherit the resolved color.
 */
export const sourceColorField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    const effect = transaction.effects.find((e) => e.is(sourceStyleEffect));

    if (effect) return effect.value.colors;

    return decorations.map(transaction.changes);
  },
  provide(field) {
    return EditorView.outerDecorations.from(field);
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
 * Paint for source ranges whose compiled Typst style differs from the editor
 * defaults.
 */
export function buildSourceStyleDecorations(
  spans: readonly SourceStyleSpan[],
): SourceStyleDecorations {
  const colors: Range<Decoration>[] = [];
  const emphasis: Range<Decoration>[] = [];

  for (const span of spans) {
    if (span.from >= span.to) continue;

    if (span.color) {
      const style = `color:${span.color};--typst-source-color:${span.color}`;
      colors.push(Decoration.mark({ attributes: { style } }).range(span.from, span.to));
    }

    const style: string[] = [];
    if (span.weight !== undefined) style.push(`font-weight: ${span.weight}`);
    if (span.italic) style.push("font-style: italic");
    if (style.length > 0) {
      emphasis.push(
        Decoration.mark({ attributes: { style: style.join("; ") } }).range(span.from, span.to),
      );
    }
  }

  return {
    colors: Decoration.set(colors, true),
    emphasis: Decoration.set(emphasis, true),
  };
}

/** Applies resolved source paint to a view's source style fields. */
export function applySourceStyles(view: EditorView, spans: readonly SourceStyleSpan[]): void {
  view.dispatch({
    effects: sourceStyleEffect.of(buildSourceStyleDecorations(spans)),
  });
}
