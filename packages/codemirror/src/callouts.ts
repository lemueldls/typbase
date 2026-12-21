import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import { pickedCompletion } from "@codemirror/autocomplete";
import { CALLOUT_KINDS, formatCallout, matchCalloutSnippet } from "@typbase/typing";

/** Completion for `> [!kind]` callout markers. */
export function calloutCompletion(
  context: CompletionContext,
  isProse?: (text: string, pos: number) => boolean,
): CompletionResult | null {
  const text = context.state.doc.toString();
  const match = matchCalloutSnippet(text, context.pos);
  if (!match) return null;
  if (isProse && !isProse(text, context.pos)) return null;

  const needle = match.query.toLocaleLowerCase();
  const options: Completion[] = CALLOUT_KINDS.filter(
    (kind) => !needle || kind.includes(needle),
  ).map((kind) => {
    const insert = formatCallout(kind);

    return {
      label: kind,
      detail: "Callout",
      type: "callout",
      apply(view: EditorView, completion: Completion, from: number, to: number) {
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length - 1 },
          annotations: pickedCompletion.of(completion),
          userEvent: "input.complete",
        });
      },
    };
  });

  if (!options.length) return null;

  return { from: match.from, to: match.to, options, filter: false };
}
