import type { IndentContext } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import type {
  FileId,
  SourceStyleSpan,
  TypstDefinition,
  TypstDocs,
  TypstRename,
  TypstState,
} from "@typbase/engine";

import { autocompletion } from "@codemirror/autocomplete";
import { indentService } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

import type { ImagePreviewResolver } from "./language";
import type { NotebookOptions } from "./notebook";
import type { TextRef } from "./types";
import type { TypstRequestHandler } from "./types";
import type { WikilinkOptions } from "./wikilinks";

import { caretGlide } from "./caret";
import { typstDocLinks } from "./docs-links";
import { typstSyntaxHighlighting } from "./highlight";
import { typstHoverTooltip } from "./hover";
import { typstKeymap } from "./keymap";
import { autocomplete, typstLanguageData } from "./language";
import { notebookKeymap, notebookOptionsFacet } from "./notebook";
import { type ReferenceRange, typstReferences } from "./references";
import { typstRename } from "./rename";
import { sourceColorField, sourceEmphasisField } from "./source-style";
import { typstSourceSync } from "./sync";
import { tooltipStateField, tooltipViewPlugin } from "./tooltip";
import { typstStateField, typstViewPlugin, tooltipsStateField } from "./widgets";

const bracketPairs: Record<string, string> = { "(": ")", "[": "]", "{": "}", $: "$" };

/**
 * Typing a space with the caret between `(` and `)`, `[` and `]`, `{` and `}`,
 * or two `$` pads the empty pair: two spaces go in before the closer and the
 * caret lands between them, so typing `x` gives `( x )`. Returning true stops
 * CodeMirror's default insertion, which would otherwise add a third space.
 *
 * The insertion point comes from the state selection, not from the DOM change.
 * After an auto-closed bracket the DOM selection can still sit at the end of
 * the pair while `drawSelection` already paints the caret between them, so the
 * DOM position would put the space after the closer.
 */
const addSpaceBeforeClosingBracket = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== " " || from !== to) return false;

  const { state } = view;
  const { main } = state.selection;
  if (!main.empty) return false;

  const pos = main.head;
  const before = state.doc.sliceString(pos - 1, pos);
  const after = state.doc.sliceString(pos, pos + 1);

  if (!bracketPairs[before] || after !== bracketPairs[before]) return false;

  view.dispatch({
    changes: { from: pos, to: pos, insert: "  " },
    selection: { anchor: pos + 1 },
  });

  return true;
});

export const typstEditingExtensions: Extension = [
  caretGlide,
  addSpaceBeforeClosingBracket,
  indentService.of((ctx: IndentContext, pos: number): number => {
    if (pos === 0) return 0;

    const line = ctx.lineAt(pos);
    if (line.from === pos && ctx.state.doc.lineAt(pos).from < pos && line.text.startsWith("#")) {
      return 0;
    }

    const last = Math.max(0, pos - 1);
    const prev = ctx.lineAt(last).text;
    if (prev.endsWith("$") && prev !== "$") return 0;

    const indent = /[{[($]\s*$/.test(prev);

    return ctx.lineIndent(last) + (indent ? ctx.unit : 0);
  }),
];

export interface TypstPluginOptions {
  /** Called when Typst needs a source, file, or package that is not loaded. */
  onRequests?: TypstRequestHandler;
  /** Which renderer to use. HTML uses flow items and positioned math. */
  renderer?: "svg" | "html";
  /** Keep one rendered block per source line instead of folding paragraphs. */
  splitLines?: boolean;
  /** The revision of the document. */
  revision?: () => string | number | undefined;
  /** Called when a compile into the wasm instance threw. */
  onPanic?: (fileId: FileId) => void;
  /** Called after a compile pass succeeds. */
  onCompile?: () => void;
  /** Opens a link clicked inside a rendered frame. */
  onExternalLink?: (url: string) => void;
  /** Opens standard library docs for a Mod+clicked built-in. */
  onSymbolDocs?: (docs: TypstDocs) => void;
  /** Opens a definition target from Mod+click or F12. */
  onDefinition?: (target: TypstDefinition) => void;
  /** Reports the current reference highlight ranges. */
  onReferences?: (ranges: readonly ReferenceRange[]) => void;
  /** Opens the rename prompt for the symbol under F2. */
  onRename?: (rename: TypstRename) => void;
  /** Opens a `typbase://page/<id>` link clicked inside a frame. */
  onNavigate?: (pageId: string, anchor?: string) => void;
  /** Opens a `typbase://plugin/<id>` link clicked inside a frame. */
  onNavigatePlugin?: (instanceId: string) => void;
  /** Reveals a same-document `#anchor` link clicked inside a frame. */
  onAnchor?: (anchor: string) => void;
  /** Apply the app's document chrome. Defaults to true. */
  documentStyle?: boolean;
  /** Cell rendering and cell commands. */
  notebook?: NotebookOptions;
  /** Draw the frames, or show plain source. */
  renderFrames?: boolean;
  /** Takes over source paint from the view plugin. */
  onSourceStyles?: (styles: readonly SourceStyleSpan[], doc: string) => void;
  /** `[[page]]` link and `![[page]]` embed completion plus optional page creation. */
  wikilinks?: WikilinkOptions;
  /** Resolves image completion references to preview URLs. */
  imagePreview?: ImagePreviewResolver;
}

export const typstPlugin = (
  fileId: FileId,
  spaceId: string,
  path: string,
  text: TextRef,
  prelude: TextRef,
  locked: boolean,
  typstState: TypstState,
  options: TypstPluginOptions = {},
): Extension => {
  // Notebooks always use the paged renderer, whatever the editor default is.
  const sourceSyncRenderer = options.renderer === "html" && !options.notebook ? "html" : "svg";
  const extensions: Extension[] = [
    typstStateField,
    sourceEmphasisField,
    sourceColorField,
    tooltipsStateField,
    typstViewPlugin(fileId, spaceId, path, text, prelude, locked, typstState, options),
    tooltipViewPlugin(),
    tooltipStateField,

    autocompletion({
      override: [
        (context) =>
          autocomplete(context, fileId, typstState, options.wikilinks, options.imagePreview),
      ],
    }),

    typstKeymap,
    typstLanguageData,
    typstSourceSync(
      fileId,
      prelude,
      typstState,
      sourceSyncRenderer,
      sourceSyncRenderer === "html" ? (options.splitLines ?? false) : false,
    ),
    typstSyntaxHighlighting(fileId, typstState),
    typstHoverTooltip(fileId, typstState),
    typstDocLinks(fileId, typstState, options.onSymbolDocs, options.onDefinition),
    typstReferences(fileId, typstState, options.onDefinition, options.onReferences),
    typstRename(fileId, typstState, options.onRename),

    typstEditingExtensions,
  ];

  if (options.notebook) {
    // High precedence: Alt-Arrow moves cells and Escape reaches command mode
    // instead of the line-editing bindings in typstKeymap.
    extensions.push(notebookOptionsFacet.of(options.notebook), notebookKeymap);
  }

  return extensions;
};
