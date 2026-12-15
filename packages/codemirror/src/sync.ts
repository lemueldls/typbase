import type { FileId, TypstState } from "@typbase/engine";

import { Annotation, type Extension, EditorState } from "@codemirror/state";

import type { RendererKind, TextRef } from "./types";

/** The text already converted for `syncSource` to the compile pass. */
export const syncedSourceText = Annotation.define<string>();

/**
 * Keeps the engine's sources in step with the editor, without rendering.
 */
export const typstSourceSync = (
  fileId: FileId,
  prelude: TextRef,
  typstState: TypstState,
  renderer: RendererKind,
  splitLines: boolean,
): Extension =>
  EditorState.transactionExtender.of((transaction) => {
    if (!transaction.docChanged) return null;

    const text = transaction.newDoc.toString();
    try {
      typstState.syncSource(fileId, text, prelude.value, renderer === "html", splitLines);
    } catch (error) {
      console.error("[typst] source sync panicked:", error);
    }

    return { annotations: syncedSourceText.of(text) };
  });
