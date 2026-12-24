import type { Diagnostic } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { FileId, SourceStyleSpan, TypstDiagnostic, TypstState } from "@typbase/engine";

import { forEachDiagnostic, linter } from "@codemirror/lint";

import type { TextRef, TypstRequestHandler } from "./types";

import { typstRecompileEffect } from "./effects";
import { parseBackticks } from "./highlight";
import { applySourceStyles } from "./source-style";

interface CachedDiagnostics {
  path: string;
  text: string;
  prelude: string;
  revision: number;
  diagnostics: TypstDiagnostic[];
}

/**
 * Latest Typst diagnostics per editor view. The WYSIWYG plugin caches the
 * diagnostics of every compile here, so the linter source can reuse them
 * instead of compiling the same text a second time.
 */
const diagnosticsCache = new WeakMap<EditorView, CachedDiagnostics>();

export const TYPST_LINT_MARK = "cm-typst-lint";

export function rememberDiagnostics(
  view: EditorView,
  path: string,
  text: string,
  prelude: string,
  revision: number,
  diagnostics: TypstDiagnostic[],
): void {
  diagnosticsCache.set(view, { path, text, prelude, revision, diagnostics });
}

function cachedDiagnostics(
  view: EditorView,
  path: string,
  text: string,
  prelude: string,
  revision: number,
): TypstDiagnostic[] | undefined {
  const entry = diagnosticsCache.get(view);

  return entry &&
    entry.path === path &&
    entry.text === text &&
    entry.prelude === prelude &&
    entry.revision === revision
    ? entry.diagnostics
    : undefined;
}

/** Converts engine diagnostics into CodeMirror lint diagnostics. */
export function toLintDiagnostics(typstDiagnostics: TypstDiagnostic[]): Diagnostic[] {
  return typstDiagnostics.map((diagnostic) => ({
    from: diagnostic.range.start,
    to: diagnostic.range.end,
    severity: diagnostic.severity,
    message: diagnostic.message,
    markClass: TYPST_LINT_MARK,
    renderMessage() {
      const fragment = document.createDocumentFragment();
      const paragraph = document.createElement("p");
      parseBackticks(diagnostic.message, paragraph);
      fragment.append(paragraph);

      if (diagnostic.hints.length) {
        const list = document.createElement("ul");
        list.className = "typst-hints";

        for (const hint of diagnostic.hints) {
          const item = document.createElement("li");
          parseBackticks(hint, item);
          list.append(item);
        }

        fragment.append(list);
      }

      return fragment;
    },
  }));
}

/**
 * Current diagnostics with ranges mapped through document changes.
 * `forEachDiagnostic` keeps original positions on the Diagnostic objects.
 */
export function collectDiagnostics(state: EditorState): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  forEachDiagnostic(state, (diagnostic, from, to) => {
    diagnostics.push({ ...diagnostic, from, to });
  });

  return diagnostics;
}

export function mergeTypstDiagnostics(
  state: EditorState,
  typstDiagnostics: TypstDiagnostic[],
): Diagnostic[] {
  const foreign = collectDiagnostics(state).filter(
    (diagnostic) => diagnostic.markClass !== TYPST_LINT_MARK,
  );

  return [...foreign, ...toLintDiagnostics(typstDiagnostics)];
}

export interface TypstLinterOptions {
  onRequests?: TypstRequestHandler;
  onPanic?: (fileId: FileId) => void;
  /** Called after a diagnostics compile succeeds. */
  onCompile?: () => void;
  /** Takes over source paint from a diagnostics compile. */
  onSourceStyles?: (styles: readonly SourceStyleSpan[], doc: string) => void;
}

/**
 * Typst diagnostics as a CodeMirror linter source.
 */
export const typstLinter = (
  fileId: FileId,
  spaceId: string,
  path: string,
  prelude: TextRef,
  typstState: TypstState,
  options: TypstLinterOptions = {},
) =>
  linter(
    async (view) => {
      const doc = view.state.doc;
      const text = doc.toString();
      const preludeText = prelude.value;
      const revision = typstState.revision();
      const cached = cachedDiagnostics(view, path, text, preludeText, revision);
      if (cached) return toLintDiagnostics(cached);

      let result: ReturnType<TypstState["diagnosePaged"]>;
      try {
        result = typstState.diagnosePaged(fileId, text, preludeText);
      } catch (error) {
        console.error("[typst] diagnostics compile panicked:", error);
        options.onPanic?.(fileId);

        return [];
      }

      // A compile can reveal new files per pass: a pages query completes one
      // query file per page-link call. Keep resolving until the file set is
      // complete, matching the renderer's request/recompile loop.
      const seenRequests = new Set<string>();
      while (result.requests.length > 0 && options.onRequests) {
        const signature = result.requests
          .map((request) => JSON.stringify(request))
          .sort()
          .join("\n");
        if (seenRequests.has(signature)) break;
        seenRequests.add(signature);

        const updated = await options.onRequests(result.requests, spaceId);
        if (!updated) break;
        result = typstState.diagnosePaged(fileId, text, preludeText);
      }

      rememberDiagnostics(view, path, text, preludeText, revision, result.diagnostics);
      options.onCompile?.();
      if (view.state.doc === doc) {
        if (options.onSourceStyles) options.onSourceStyles(result.source_styles, text);
        else applySourceStyles(view, result.source_styles);
      }

      return toLintDiagnostics(result.diagnostics);
    },
    {
      delay: 400,
      needsRefresh: (update) =>
        update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(typstRecompileEffect)),
        ),
    },
  );
