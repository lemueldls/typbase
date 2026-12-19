import type { EditorView } from "@codemirror/view";
import type { FileId, TypstState } from "@typbase/engine";

import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippet,
  startCompletion,
} from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";

import type { WikilinkOptions } from "./wikilinks";

import { wikilinkCompletion } from "./wikilinks";

export async function autocomplete(
  context: CompletionContext,
  fileId: FileId,
  typstState: TypstState,
  wikilinks?: WikilinkOptions,
): Promise<CompletionResult | null> {
  const link = wikilinkCompletion(context, wikilinks, (text, pos) =>
    isProseAt(text, pos, fileId, typstState),
  );
  if (link) return link;

  const { pos, explicit } = context;
  let result: ReturnType<TypstState["autocomplete"]>;
  try {
    result = typstState.autocomplete(fileId, pos, explicit);
  } catch (error) {
    console.error("[typst] autocomplete panicked:", error);

    return null;
  }

  if (!result) return null;

  const { offset, completions } = result;

  return {
    from: offset,
    options: completions.map((completion) => {
      const type = typeof completion.type === "object" ? "symbol" : completion.type;
      const complete: Completion = {
        type,
        apply: completion.apply,
        label: completion.label,
        info: completion.detail,
      };

      if (completion.apply?.includes("$")) {
        const tt =
            completion.apply.match(/\$\{\w*\}/)?.at(0) == "${}" &&
            (completion.type !== "syntax" || completion.label != "linebreak"),
          applySnippet = snippet(completion.apply);

        complete.apply = (
          applyView: EditorView,
          applyCompletion: Completion,
          from: number,
          to: number,
        ) => {
          applySnippet(applyView, applyCompletion, from, to);
          if (tt) startCompletion(applyView);
        };
      }

      return complete;
    }),
  };
}

export const typstLanguageData = EditorState.languageData.of(() => [
  {
    closeBrackets: {
      brackets: ["(", "[", "{", '"', "`", "$"],
      before: ')]}"`$,;',
    },
    commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
    wordChars: "-_",
    indentOnInput: /^\s*[[\]{}()$]$/,
  },
]);

const NON_PROSE_TAGS = new Set([
  "typ-comment",
  "typ-raw",
  "typ-equation",
  "typ-math-var",
  "typ-math-delim",
  "typ-math-op",
  "typ-math-group",
  "typ-str",
]);

function isProseAt(text: string, pos: number, fileId: FileId, typstState: TypstState): boolean {
  const before = text.slice(0, pos);
  const fences = (before.match(/^```/gm) ?? []).length;
  if (fences % 2 === 1) return false;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if ((line.match(/`/g) ?? []).length % 2 === 1) return false;

  try {
    if (
      typstState.extractEquations(fileId, text).some((span) => pos >= span.from && pos <= span.to)
    ) {
      return false;
    }
    if (
      typstState.extractCodeSpans(fileId, text).some((span) => pos >= span.from && pos <= span.to)
    ) {
      return false;
    }
    if (
      typstState
        .highlight(fileId, text)
        .some(
          (token) =>
            pos > token.range.start && pos <= token.range.end && NON_PROSE_TAGS.has(token.tag),
        )
    ) {
      return false;
    }
  } catch {
    // Fall back to the raw fence checks when the engine state is unavailable.
  }

  return true;
}
