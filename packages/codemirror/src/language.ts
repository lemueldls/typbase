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

import { calloutCompletion } from "./callouts";
import { parseBackticks } from "./highlight";
import { wikilinkCompletion } from "./wikilinks";

/** Resolves a blob reference to a URL a completion preview can load. */
export type ImagePreviewResolver = (reference: string) => Promise<string | null> | string | null;

const BLOB_REFERENCE = "/typbase/blob/";

function displayImageName(label: string): string {
  const dot = label.lastIndexOf(".");
  if (dot <= 0) return label;

  const hash = label.slice(0, dot);
  const extension = label.slice(dot);

  return hash.length > 12 ? `${hash.slice(0, 12)}…${extension}` : label;
}

function codeInfo(detail: string, typstState: TypstState): Completion["info"] {
  return () => {
    try {
      const html = typstState.highlightCodeHtml(detail);

      const codeBlock = document.createElement("pre");
      codeBlock.innerHTML = html;

      return codeBlock;
    } catch (error) {
      console.error("[typst] completion highlight panicked:", error);

      return document.createTextNode(detail);
    }
  };
}

function backtickNode(detail: string): HTMLElement {
  const div = document.createElement("div");
  parseBackticks(detail, div);

  return div;
}

function backtickInfo(detail: string): Completion["info"] {
  if (!detail.includes("`")) return detail;

  return () => backtickNode(detail);
}

function imageInfo(
  reference: string,
  detail: string | undefined,
  preview: ImagePreviewResolver,
): Completion["info"] {
  return async () => {
    let src: string | null = null;
    try {
      src = await preview(reference);
    } catch {
      src = null;
    }
    if (!src) return detail ? backtickNode(detail) : null;

    const figure = document.createElement("figure");
    figure.className = "cm-imagePreview";
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.decoding = "async";
    figure.append(img);
    if (detail) {
      const caption = document.createElement("figcaption");
      parseBackticks(detail, caption);
      figure.append(caption);
    }

    return figure;
  };
}

export async function autocomplete(
  context: CompletionContext,
  fileId: FileId,
  typstState: TypstState,
  wikilinks?: WikilinkOptions,
  imagePreview?: ImagePreviewResolver,
): Promise<CompletionResult | null> {
  const isProse = (text: string, pos: number) => isProseAt(text, pos, fileId, typstState);
  const callout = calloutCompletion(context, isProse);
  if (callout) return callout;

  const link = wikilinkCompletion(context, wikilinks, isProse);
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
      const apply = completion.apply;
      const blobReference = apply?.startsWith(BLOB_REFERENCE) === true;
      const blob = imagePreview && blobReference ? apply : undefined;
      const detail = completion.detail;
      const complete: Completion = {
        type,
        apply,
        label: completion.label,
        info:
          blob && imagePreview
            ? imageInfo(blob, detail, imagePreview)
            : detail && type === "constant" && !blobReference
              ? codeInfo(detail, typstState)
              : detail
                ? backtickInfo(detail)
                : undefined,
      };
      if (blob) complete.displayLabel = displayImageName(completion.label);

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
