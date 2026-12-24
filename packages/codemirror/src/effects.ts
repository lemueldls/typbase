import { StateEffect } from "@codemirror/state";

/** Forces a recompile even when the document did not change. */
export const typstRecompileEffect = StateEffect.define({});
