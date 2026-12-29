<script setup lang="ts">
/**
 * Standalone CodeMirror editor for the plugin studio. Typst files get the
 * engine-free scanner from @typbase/codemirror, so editing works even when
 * the wasm engine is down. Cmd/Ctrl+S emits `save`. The page handles writes.
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { typstStaticHighlighting } from "@typbase/codemirror";

import { cssLanguage, jsonLanguage, studioHighlightStyle } from "~/lib/studioLanguages";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** Highlighting for the open plugin file. */
    language?: "typst" | "json" | "css" | "text";
    readonly?: boolean;
  }>(),
  { language: "typst", readonly: false },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "save"): void;
}>();

const host = useTemplateRef<HTMLDivElement>("host");
let view: EditorView | undefined;
let applying = false;

const languageCompartment = new Compartment();
const readonlyCompartment = new Compartment();

function languageExtension(language: "typst" | "json" | "css" | "text"): Extension {
  if (language === "typst") return typstStaticHighlighting;
  if (language === "json") return jsonLanguage;
  if (language === "css") return cssLanguage;

  return [];
}

function readonlyExtension(readonly: boolean): Extension {
  return [EditorView.editable.of(!readonly), EditorState.readOnly.of(readonly)];
}

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--text-sm)",
    color: "var(--color-text)",
    backgroundColor: "var(--color-surface)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "var(--leading-normal)",
  },
  ".cm-content": {
    padding: "var(--space-2) 0",
    caretColor: "var(--color-accent)",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--color-accent)",
  },
  ".cm-gutters": {
    color: "var(--color-text-secondary)",
    backgroundColor: "var(--color-surface-2)",
    border: "none",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 6%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
  },
  ".cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 26%, transparent)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 30%, transparent)",
  },
});

onMounted(() => {
  if (!host.value) return;

  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        EditorView.lineWrapping,
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              emit("save");
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        syntaxHighlighting(studioHighlightStyle),
        languageCompartment.of(languageExtension(props.language)),
        readonlyCompartment.of(readonlyExtension(props.readonly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applying) {
            emit("update:modelValue", update.state.doc.toString());
          }
        }),
        editorTheme,
      ],
    }),
  });
});

watch(
  () => props.language,
  (language) => {
    view?.dispatch({ effects: languageCompartment.reconfigure(languageExtension(language)) });
  },
);

watch(
  () => props.readonly,
  (readonly) => {
    view?.dispatch({ effects: readonlyCompartment.reconfigure(readonlyExtension(readonly)) });
  },
);

watch(
  () => props.modelValue,
  (value) => {
    if (!view || view.state.doc.toString() === value) return;

    applying = true;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    applying = false;
  },
);

/** Scrolls a 1-based line into view and puts the cursor there. */
function revealLine(line: number): void {
  if (!view) return;

  const clamped = Math.max(1, Math.min(line, view.state.doc.lines));
  const info = view.state.doc.line(clamped);
  view.dispatch({
    selection: { anchor: info.from },
    effects: EditorView.scrollIntoView(info.from, { y: "center" }),
  });
  view.focus();
}

defineExpose({ revealLine });

onBeforeUnmount(() => {
  view?.destroy();
  view = undefined;
});
</script>

<template>
  <div ref="host" class="studio-editor" />
</template>

<style>
.studio-editor {
  overflow: hidden;

  block-size: 100%;
  min-block-size: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.studio-editor .cm-editor {
  block-size: 100%;
}

.studio-editor .cm-scroller {
  overflow: auto;
}
</style>
