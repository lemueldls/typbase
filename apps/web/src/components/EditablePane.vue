<script setup lang="ts">
import type { NotebookOptions } from "@typbase/codemirror";
import type { TypstRequest } from "@typbase/engine";
import type {
  FileId,
  SourceStyleSpan,
  TypstDefinition,
  TypstDocs,
  TypstRename,
  TypstRenameKind,
  TypstState,
} from "@typbase/engine";
import type { PageTextChange, PageTextDelta } from "@typbase/storage";
import type { EditorSettings, IgnoredSpellcheckLint, SpellcheckMode } from "@typbase/typing";

import {
  autocompletion,
  closeBrackets,
  closeCompletion,
  completeAnyWord,
} from "@codemirror/autocomplete";
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches } from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorState,
  type EditorStateConfig,
  type Extension,
} from "@codemirror/state";
import {
  closeHoverTooltips,
  EditorView,
  Decoration,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightSpecialChars,
  keymap,
  placeholder,
  rectangularSelection,
  tooltips,
  type DecorationSet,
} from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import {
  type TextRef,
  type WikilinkOptions,
  activateTypstRename,
  applySourceStyles,
  applyTypstRename,
  autocomplete,
  calloutCompletion,
  clearTypstReferences,
  clearTypstRename,
  dismissTypstTooltip,
  type ReferenceRange,
  caretGlideEffect,
  type ImagePreviewResolver,
  sameSourceStyles,
  typstDocLinks,
  typstEditingExtensions,
  typstHoverTooltip,
  typstKeymap,
  typstLanguageData,
  typstLintGutter,
  typstLinter,
  typstPlugin,
  typstReferences,
  typstRename,
  isValidTypstRenameName,
  sourceColorField,
  sourceEmphasisField,
  typstRecompileEffect,
  typstStaticHighlighting,
  typstSyntaxHighlighting,
  typstSourceSync,
  typstTheme,
  wikilinkCompletion,
} from "@typbase/codemirror";
import { parsePageHref } from "@typbase/typing";

import type { CursorPopupAnchor } from "~/lib/cursorPopup";
import type { FindRect } from "~/lib/pageFind";
import type { PresenceViewer } from "~/lib/presence";

import { typstEditorTheme } from "~/lib/cmTheme";
import { cursorPopupAnchor } from "~/lib/cursorPopup";
import { editorDisplayCompartment, editorDisplayExtension } from "~/lib/editorDisplay";
import {
  clearEditorUndoHandler,
  editorRedo,
  editorUndo,
  setEditorUndoHandler,
} from "~/lib/editorUndo";
import { hasNestedFindSegment } from "~/lib/findMarks";
import {
  spellcheckCompartment,
  spellcheckExtension,
  type SpellcheckOptions,
} from "~/lib/spellcheck";
import { testApi } from "~/lib/testApi";
import { vimEditorExtension } from "~/lib/vim";

const props = defineProps<{
  fileId?: FileId;
  spaceId: string;
  path: string;
  text: TextRef;
  prelude: TextRef;
  /**
   * Render the frames, or show plain source. Write mode renders inline previews
   * and source and split do not, for a document and for a notebook alike.
   */
  wysiwyg: boolean;
  /** Inline renderer: paged SVG or HTML flow items. Defaults to SVG. */
  renderer?: "svg" | "html";
  /** Keep one rendered block per source line instead of folding paragraphs. */
  splitLines?: boolean;
  /** Apply the workspace's document chrome to HTML previews. */
  documentStyle?: boolean;
  /** Notebook cell rendering. */
  notebook?: NotebookOptions;
  /**
   * Engine failed: install only engine-free extensions so the user keeps
   * editing (and saving) while previews, diagnostics, hover, and completions
   * are gone.
   */
  degraded?: boolean;
  /** Spellcheck provider, reconfigured in place when it changes. */
  spellcheck?: SpellcheckMode;
  /** Line numbers and scroll-past-end, reconfigured in place when they change. */
  editor?: EditorSettings;
  /** Read-only for a workspace shared without write access. */
  readOnly?: boolean;
  /** Harper's user dictionary. The native checker keeps its own. */
  spellcheckWords?: string[];
  /**
   * Opaque workspace ids that appear inside `typbase` calls. Harper treats
   * them as spelling mistakes unless its lints on these exact spans are
   * dropped.
   */
  spellcheckIgnoreIds?: string[];
  /** Lints silenced with "Ignore". */
  spellcheckIgnoredLints?: IgnoredSpellcheckLint[];
  /** Adds a word to the workspace dictionary (the lint tooltip action). */
  onAddSpellcheckWord?: (word: string) => void;
  /** Silences one lint in the workspace (the lint tooltip action). */
  onIgnoreSpellcheckLint?: (lint: IgnoredSpellcheckLint) => void;
  typstState?: TypstState;
  onRequests?: (requests: TypstRequest[], spaceId: string) => Promise<boolean> | boolean;
  revision?: () => string | number | undefined;
  /** Extra CodeMirror extensions (presence cursors, AI menus, search scroll). */
  extensions?: Extension[];
  /** Undo/redo the page text through the workspace doc. */
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  /** Other peers viewing this page; their off-viewport cursors get edge cues. */
  presencePeers?: readonly PresenceViewer[];
  /** `[[page]]` link and `![[page]]` embed completion plus optional page creation. */
  wikilinks?: WikilinkOptions;
  /** Resolves image completion blob references to preview URLs. */
  imagePreview?: ImagePreviewResolver;
  /** Fired when the plugin's compile trapped. The parent rebuilds the wasm state. */
  onPanic?: () => void;
  /** Fired after a compile succeeds, so the parent resets engine health. */
  onCompile?: () => void;
  /** Fired after a paged compile, so page search can refresh its text index. */
  onPagedCompile?: () => void;
  /** Raw source ranges for the current page-find results. */
  findSourceRanges?: Array<{ from: number; to: number; active: boolean }>;
  /** Exact page-find rectangles for rendered frames, in frame points. */
  findFrameMarks?: Array<{
    frameIndex: number;
    range: { from: number; to: number };
    rects: FindRect[];
    active: boolean;
  }>;
  /** Fired when Mod+click or F12 resolves a definition. */
  onDefinition?: (target: TypstDefinition) => void;
  /** Fired when a Typbase link inside a rendered widget is clicked. */
  onNavigate?: (pageId: string, anchor?: string) => void;
  /** Reveals a same-document `#anchor` link clicked in a widget. */
  onAnchor?: (anchor: string) => void;
  /** Fired when a plugin link inside a rendered widget is clicked. */
  onNavigatePlugin?: (instanceId: string) => void;
  /** Dropped media: an OS file to store, or a known blob from another pane. */
  onAssetDrop?: (
    payload: { file?: File; hash?: string; mime?: string },
    position: number,
  ) => void | Promise<void>;
  /**
   * Local document changes, in the coordinates of the document before the
   * transaction. The parent writes them to the page doc as text splices.
   */
  onTextChange?: (changes: PageTextChange[]) => void;
}>();

/** Marks a transaction that mirrors a peer's edit, not a local one. */
const remoteTextChange = Annotation.define<boolean>();
const remoteTextAnnotations = [remoteTextChange.of(true)];

const ASSET_MIME = "application/x-typbase-asset";

const container = useTemplateRef("container");
const view = shallowRef<EditorView>();
const { t } = useI18n();
const openExternalLink = useExternalLink();
const symbolDocs = ref<TypstDocs | null>(null);
const symbolDocsOpen = ref(false);
const referenceRanges = ref<readonly ReferenceRange[]>([]);
const referenceAnchorPos = ref<number | null>(null);
const referenceAnchor = ref<CursorPopupAnchor | null>(null);
const renameTarget = ref<TypstRename | null>(null);
const renameOpen = ref(false);
const renameError = ref("");
const renameAnchorPos = ref<number | null>(null);
const renameAnchor = ref<CursorPopupAnchor | null>(null);
const dragActive = ref(false);
const dropTop = ref(0);

interface PresenceEdgeCue {
  peer: string;
  name: string;
  color: string;
  avatar: string | null;
  direction: "above" | "below";
  position: number;
}

const presenceEdgeCues = ref<PresenceEdgeCue[]>([]);
const aboveEdgeCues = computed(() =>
  presenceEdgeCues.value.filter((cue) => cue.direction === "above"),
);
const belowEdgeCues = computed(() =>
  presenceEdgeCues.value.filter((cue) => cue.direction === "below"),
);
let presenceEdgeFrame: number | undefined;
let presenceScrollTarget: HTMLElement | undefined;

function updatePresenceEdgeCues(): void {
  const editor = view.value;
  const peers = props.presencePeers ?? [];
  if (!editor || !peers.length || editor.scrollDOM.clientHeight <= 0) {
    presenceEdgeCues.value = [];
    return;
  }

  const scroller = editor.scrollDOM;
  const viewTop = scroller.scrollTop;
  const viewBottom = viewTop + scroller.clientHeight;
  const docLength = editor.state.doc.length;
  const cues: PresenceEdgeCue[] = [];

  for (const peer of peers) {
    const cursor = peer.cursor;
    if (!cursor) continue;
    const position = Math.max(0, Math.min(docLength, cursor.to));
    const block = editor.lineBlockAt(position);
    let direction: "above" | "below" | null = null;
    if (block.bottom < viewTop + 8) direction = "above";
    else if (block.top > viewBottom - 8) direction = "below";
    if (!direction) continue;

    cues.push({
      peer: peer.peer,
      name: peer.name,
      color: peer.color,
      avatar: peer.avatar,
      direction,
      position,
    });
  }

  presenceEdgeCues.value = cues;
}

function schedulePresenceEdgeCues(): void {
  if (presenceEdgeFrame !== undefined) return;
  presenceEdgeFrame = requestAnimationFrame(() => {
    presenceEdgeFrame = undefined;
    updatePresenceEdgeCues();
  });
}

function clearPresenceEdgeCues(): void {
  if (presenceEdgeFrame !== undefined) cancelAnimationFrame(presenceEdgeFrame);
  presenceEdgeFrame = undefined;
  presenceEdgeCues.value = [];
}

function onEditorScroll(): void {
  schedulePresenceEdgeCues();
  schedulePopupAnchors();
}

function detachPresenceScroll(): void {
  presenceScrollTarget?.removeEventListener("scroll", onEditorScroll);
  presenceScrollTarget = undefined;
}

function attachPresenceScroll(editor: EditorView): void {
  detachPresenceScroll();
  presenceScrollTarget = editor.scrollDOM;
  presenceScrollTarget.addEventListener("scroll", onEditorScroll, {
    passive: true,
  });
}

function jumpToPresence(position: number): void {
  const editor = view.value;
  if (!editor) return;
  editor.dispatch({ effects: EditorView.scrollIntoView(position, { y: "center" }) });
}

watch(
  () => props.presencePeers,
  () => schedulePresenceEdgeCues(),
  { deep: false },
);

function openSymbolDocs(docs: TypstDocs): void {
  closeRename(false);
  const editor = view.value;
  if (editor) clearTypstReferences(editor);
  symbolDocs.value = docs;
  symbolDocsOpen.value = true;
}

function dismissEditorPopups(editor: EditorView): void {
  closeCompletion(editor);
  dismissTypstTooltip(editor);
  editor.dispatch({ effects: closeHoverTooltips });
}

function reportReferences(ranges: readonly ReferenceRange[]): void {
  referenceRanges.value = ranges;
  if (ranges.length === 0) {
    referenceAnchorPos.value = null;
    referenceAnchor.value = null;
    return;
  }
  const editor = view.value;
  if (!editor) return;
  closeRename(false);
  referenceAnchorPos.value = editor.state.selection.main.from;
  schedulePopupAnchors();
  queueMicrotask(() => {
    const current = view.value;
    if (current && referenceRanges.value.length > 0) dismissEditorPopups(current);
  });
}

function dismissReferencesOutside(event: Event): void {
  const pane = container.value;
  if (!pane || referenceRanges.value.length === 0) return;
  const target = event.target;
  if (target instanceof Node && pane.contains(target)) return;
  dismissReferences();
}

function popupAnchorAt(pos: number): CursorPopupAnchor | null {
  const editor = view.value;
  const pane = container.value;
  if (!editor || !pane) return null;

  return cursorPopupAnchor(editor, pane, pos);
}

let popupAnchorFrame: number | undefined;

function refreshPopupAnchors(): void {
  if (referenceAnchorPos.value !== null) {
    referenceAnchor.value = popupAnchorAt(referenceAnchorPos.value) ?? referenceAnchor.value;
  }
  if (renameAnchorPos.value !== null) {
    renameAnchor.value = popupAnchorAt(renameAnchorPos.value) ?? renameAnchor.value;
  }
}

function schedulePopupAnchors(): void {
  if (referenceAnchorPos.value === null && renameAnchorPos.value === null) return;
  if (popupAnchorFrame !== undefined) return;
  popupAnchorFrame = requestAnimationFrame(() => {
    popupAnchorFrame = undefined;
    refreshPopupAnchors();
  });
}

function cancelPopupAnchorFrame(): void {
  if (popupAnchorFrame !== undefined) cancelAnimationFrame(popupAnchorFrame);
  popupAnchorFrame = undefined;
}

function referenceLine(source: string, offset: number): { line: number; text: string } {
  const target = Math.max(0, Math.min(source.length, offset));
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < target; index += 1) {
    if (source[index] !== "\n") continue;
    line += 1;
    lineStart = index + 1;
  }
  const lineEnd = source.indexOf("\n", lineStart);

  return {
    line,
    text: source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd).trim(),
  };
}

const referenceItems = computed(() =>
  referenceRanges.value.map((range) => {
    const line = referenceLine(props.text.value, range.from);

    return { ...range, ...line };
  }),
);

function revealReference(range: ReferenceRange): void {
  const editor = view.value;
  if (!editor) return;
  const length = editor.state.doc.length;
  const from = Math.max(0, Math.min(length, range.from));
  const to = Math.max(0, Math.min(length, range.to));

  editor.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  editor.focus();
}

function dismissReferences(): void {
  const editor = view.value;
  if (editor) clearTypstReferences(editor);
}

function validateRenameName(kind: TypstRenameKind, name: string): boolean {
  const state = props.typstState;
  return state ? isValidTypstRenameName(state, kind, name) : false;
}

function closeRename(focus = true): void {
  const editor = view.value;
  const wasOpen = renameOpen.value;
  renameOpen.value = false;
  renameTarget.value = null;
  renameError.value = "";
  renameAnchorPos.value = null;
  renameAnchor.value = null;
  if (!editor) return;
  if (!focus || !wasOpen) {
    clearTypstRename(editor);

    return;
  }
  void nextTick(() => {
    if (view.value !== editor) return;
    editor.focus();
    clearTypstRename(editor);
  });
}

function cancelRename(): void {
  closeRename();
}

function startRename(rename: TypstRename): void {
  const editor = view.value;
  if (!editor || props.readOnly || props.degraded) return;
  const pos = Math.max(0, Math.min(editor.state.doc.length, editor.state.selection.main.head));
  const anchor = popupAnchorAt(pos);
  if (!anchor) return;
  dismissEditorPopups(editor);
  clearTypstReferences(editor);
  activateTypstRename(editor, rename, pos);
  symbolDocsOpen.value = false;
  renameTarget.value = rename;
  renameError.value = "";
  renameAnchorPos.value = pos;
  renameAnchor.value = anchor;
  renameOpen.value = true;
}

function confirmRename(name: string): void {
  const editor = view.value;
  const target = renameTarget.value;
  const state = props.typstState;
  if (!editor || !target || !state) return;
  if (!applyTypstRename(editor, state, target, name)) {
    renameError.value = t("pageView.renameSymbolStale");
    return;
  }
  closeRename();
}

function renderDocsExample(code: string): string | null {
  const state = props.typstState;
  const fileId = props.fileId;
  if (!state || !fileId) return null;

  try {
    return state.renderExampleHtml(fileId, code) ?? null;
  } catch (error) {
    console.error("[typst] example render panicked:", error);

    return null;
  }
}

/** Vim's mode line, mirrored from the plugin's facade. `null` when vim is off. */
const vimMode = ref<string | null>(null);
const vimKeys = ref("");
const cursorLine = ref(1);
const cursorColumn = ref(1);
let mirroredText: string | undefined;

interface SourceStyleSnapshot {
  doc: string;
  revision: string;
  prelude: string;
  spans: readonly SourceStyleSpan[];
}

let primarySourceStyles: SourceStyleSnapshot | undefined;
let fallbackSourceStyles: SourceStyleSnapshot | undefined;
let appliedSourceStyles: SourceStyleSnapshot | undefined;

function sourceStyleRevision(): string {
  return `${props.revision?.() ?? ""}:${props.typstState?.revision() ?? ""}`;
}

function matchesSourceDoc(snapshot: SourceStyleSnapshot | undefined, doc: string) {
  return (
    snapshot !== undefined &&
    snapshot.doc === doc &&
    snapshot.revision === sourceStyleRevision() &&
    snapshot.prelude === props.prelude.value
  );
}

function applyCurrentSourceStyles(): void {
  const editor = view.value;
  if (!editor) return;

  const doc = editor.state.doc.toString();
  const chosen =
    (matchesSourceDoc(primarySourceStyles, doc) ? primarySourceStyles : undefined) ??
    (matchesSourceDoc(fallbackSourceStyles, doc) ? fallbackSourceStyles : undefined);
  if (!chosen) return;

  if (
    appliedSourceStyles &&
    appliedSourceStyles.doc === chosen.doc &&
    appliedSourceStyles.revision === chosen.revision &&
    appliedSourceStyles.prelude === chosen.prelude &&
    sameSourceStyles(appliedSourceStyles.spans, chosen.spans)
  ) {
    return;
  }
  if (editor.state.field(sourceColorField, false) === undefined) return;

  applySourceStyles(editor, chosen.spans);
  appliedSourceStyles = chosen;
}

/**
 * Keeps compiled source paint across mode rebuilds. The active render wins
 * over diagnostics, which only fill in when no render has compiled the source.
 */
function reportSourceStyles(
  spans: readonly SourceStyleSpan[],
  doc: string,
  source: "primary" | "fallback" = "primary",
): void {
  if (doc !== props.text.value) return;

  const snapshot = {
    doc,
    revision: sourceStyleRevision(),
    prelude: props.prelude.value,
    spans,
  };
  if (source === "primary") primarySourceStyles = snapshot;
  else fallbackSourceStyles = snapshot;
  applyCurrentSourceStyles();
}

interface VimInputState {
  prefixRepeat?: string[];
  motionRepeat?: string[];
  operator?: string | null;
  operatorShortcut?: string;
  motion?: string | null;
  keyBuffer?: string[];
  registerName?: string;
  selectedCharacter?: string;
}

interface VimState {
  mode?: string;
  status?: string;
  inputState?: VimInputState;
}

interface VimFacade {
  state: { vim?: VimState; dialog?: Element | null };
  on(type: "vim-mode-change", handler: (event: { mode?: string }) => void): void;
  on(type: "vim-command-done", handler: () => void): void;
  on(type: "vim-keypress", handler: (key: string) => void): void;
  off(type: "vim-mode-change", handler: (event: { mode?: string }) => void): void;
  off(type: "vim-command-done", handler: () => void): void;
  off(type: "vim-keypress", handler: (key: string) => void): void;
}

interface VimEventHandlers {
  mode: () => void;
  command: () => void;
  key: (key: string) => void;
}

let vimFacade: VimFacade | undefined;
let vimEvents: VimEventHandlers | undefined;

function detachVim(): void {
  if (vimFacade && vimEvents) {
    vimFacade.off("vim-mode-change", vimEvents.mode);
    vimFacade.off("vim-command-done", vimEvents.command);
    vimFacade.off("vim-keypress", vimEvents.key);
  }

  vimFacade = undefined;
  vimEvents = undefined;
}

function vimHasPendingKeys(state: VimState | undefined, promptOpen: boolean): boolean {
  if (promptOpen) return true;
  const input = state?.inputState;
  if (!input) return false;

  return Boolean(
    input.operator ||
    input.motion ||
    input.operatorShortcut ||
    input.registerName ||
    input.selectedCharacter ||
    input.keyBuffer?.length ||
    input.prefixRepeat?.length ||
    input.motionRepeat?.length,
  );
}

/**
 * Mirrors the vim mode and pending keys into the status bar. Reattached after
 * a reconfigure or a view rebuild because the facade belongs to one view.
 */
function attachVim(): void {
  detachVim();
  vimKeys.value = "";

  if (!props.editor?.vim) {
    vimMode.value = null;

    return;
  }

  const editor = view.value;
  const cm = editor ? (getCM(editor) as VimFacade | null) : null;
  if (!editor || !cm) {
    vimMode.value = null;

    return;
  }

  vimFacade = cm;
  const mode = () => {
    const nextMode = cm.state.vim?.mode ?? "normal";
    vimMode.value = nextMode;
    vimKeys.value = "";
    if (nextMode !== "insert" && nextMode !== "replace") closeCompletion(editor);
  };
  const promptOpen = () => Boolean(cm.state.dialog?.querySelector("input"));
  const command = () => {
    // A command can clear input state before an action sets a pending register
    // or mark. Reconcile after the current key handler finishes.
    queueMicrotask(() => {
      if (vimFacade !== cm) return;
      if (!vimHasPendingKeys(cm.state.vim, promptOpen())) vimKeys.value = "";
    });
  };
  const key = (pressed: string) => {
    if (vimFacade !== cm) return;
    const state = cm.state.vim;
    if (!state) {
      vimKeys.value = "";

      return;
    }

    // codemirror-vim shrinks the block cursor while status is set. Keep the
    // cursor full size and show the pending keys in the status bar instead.
    state.status = "";
    if (!vimHasPendingKeys(state, promptOpen())) {
      vimKeys.value = "";

      return;
    }
    vimKeys.value += pressed;
  };
  vimEvents = { mode, command, key };
  cm.on("vim-mode-change", mode);
  cm.on("vim-command-done", command);
  cm.on("vim-keypress", key);

  vimMode.value = cm.state.vim?.mode ?? "normal";
}

function updateCursorPosition(state: EditorState): void {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  cursorLine.value = line.number;
  cursorColumn.value = head - line.from + 1;
}

function isAssetDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;

  return types.includes("Files") || types.includes(ASSET_MIME);
}

// The indicator follows the line under the pointer, and drops insert there.
function onDragOver(event: DragEvent) {
  if (!props.onAssetDrop || !isAssetDrag(event)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";

  const editor = view.value;
  const element = container.value;
  if (!editor || !element) return;

  const pos = editor.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return;
  const rect = element.getBoundingClientRect();
  const coords = editor.coordsAtPos(pos);
  dropTop.value = (coords?.top ?? rect.top) - rect.top;
  dragActive.value = true;
}

function onDragLeave(event: DragEvent) {
  const rect = container.value?.getBoundingClientRect();
  if (!rect) return;
  if (
    event.clientX <= rect.left ||
    event.clientX >= rect.right ||
    event.clientY <= rect.top ||
    event.clientY >= rect.bottom
  ) {
    dragActive.value = false;
  }
}

function onDrop(event: DragEvent) {
  if (!props.onAssetDrop || !isAssetDrag(event)) return;
  event.preventDefault();
  event.stopPropagation();
  dragActive.value = false;

  const editor = view.value;
  if (!editor) return;

  const position =
    editor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? editor.state.selection.main.head;
  const asset = event.dataTransfer?.getData(ASSET_MIME);
  if (asset) {
    try {
      void props.onAssetDrop(JSON.parse(asset) as { hash: string; mime: string }, position);
    } catch {
      // Ignore foreign payloads under our MIME.
    }
    return;
  }

  const file = event.dataTransfer?.files?.[0];
  if (file) void props.onAssetDrop({ file }, position);
}

function rendererExtension(fileId: FileId, typstState: TypstState): Extension {
  return typstPlugin(
    fileId,
    props.spaceId,
    props.path,
    props.text,
    props.prelude,
    false,
    typstState,
    {
      renderer: props.renderer ?? "svg",
      splitLines: props.splitLines ?? true,
      documentStyle: props.documentStyle ?? true,
      onRequests: props.onRequests,
      revision: props.revision,
      onPanic: props.onPanic,
      onCompile: () => {
        props.onCompile?.();
        props.onPagedCompile?.();
      },
      onExternalLink: openExternalLink,
      onSymbolDocs: openSymbolDocs,
      onDefinition: props.onDefinition,
      onReferences: reportReferences,
      onRename: startRename,
      onNavigate: props.onNavigate,
      onNavigatePlugin: props.onNavigatePlugin,
      onAnchor: props.onAnchor,
      notebook: props.notebook,
      renderFrames: props.wysiwyg,
      onSourceStyles: (styles, doc) => reportSourceStyles(styles, doc, "primary"),
      wikilinks: props.wikilinks,
      imagePreview: props.imagePreview,
    },
  );
}

const rendererCompartment = new Compartment();
const rendererSignature = computed(
  () =>
    `${props.renderer ?? "svg"}:${Boolean(props.splitLines ?? true)}:${Boolean(
      props.documentStyle ?? true,
    )}`,
);

const createView = () => {
  const previous = view.value;
  const config = createStateConfig();
  config.doc = props.text.value;

  if (previous) {
    // A mode or engine-health rebuild keeps the text. Keep the cursor with it
    // instead of dropping to the start of the note.
    const length = props.text.value.length;
    config.selection = {
      anchor: Math.min(previous.state.selection.main.anchor, length),
      head: Math.min(previous.state.selection.main.head, length),
    };
    clearEditorUndoHandler(previous);
    previous.destroy();
  }

  const next = new EditorView({
    parent: container.value!,
    state: EditorState.create(config),
  });
  view.value = next;
  setEditorUndoHandler(next, {
    undo: () => props.onUndo?.() ?? false,
    redo: () => props.onRedo?.() ?? false,
  });
  appliedSourceStyles = undefined;
  applyCurrentSourceStyles();

  testApi.view = next;
  testApi.fileId = props.fileId ?? null;
  attachPresenceScroll(next);
  schedulePresenceEdgeCues();
  updateCursorPosition(next.state);
  attachVim();
};

// typbase.page-link and plugin embeds render as typbase:// anchors inside
// the widget SVG. The widget does not claim anchor clicks, so route them.
function onWidgetClick(event: MouseEvent) {
  const target = event.target as Element | null;
  const anchor = target?.closest?.(
    'a[href^="typbase://"], a[href^="#"]',
  ) as HTMLAnchorElement | null;
  if (!anchor) return;

  const href = anchor.getAttribute("href") ?? "";
  if (href.startsWith("#")) {
    event.preventDefault();
    const fragment = href.slice(1);
    if (fragment) props.onAnchor?.(fragment);
    return;
  }
  const page = parsePageHref(href);
  if (page) {
    event.preventDefault();
    props.onNavigate?.(page.pageId, page.anchor);
    return;
  }
  if (href.startsWith("typbase://plugin/")) {
    event.preventDefault();
    const instanceId = href.slice("typbase://plugin/".length);
    if (instanceId) props.onNavigatePlugin?.(instanceId);
  }
}

let findObserver: MutationObserver | undefined;

onMounted(() => {
  createView();
  scheduleFrameMarks();
  window.addEventListener("resize", schedulePopupAnchors);
  findObserver = new MutationObserver(scheduleEditorFindPaint);
  findObserver.observe(container.value!, { childList: true, subtree: true });
  const element = container.value;
  element?.addEventListener("click", onWidgetClick);
  element?.addEventListener("dragover", onDragOver, true);
  element?.addEventListener("dragleave", onDragLeave, true);
  element?.addEventListener("drop", onDrop, true);
  document.addEventListener("pointerdown", dismissReferencesOutside, true);
  document.addEventListener("focusin", dismissReferencesOutside, true);
});

onBeforeUnmount(() => {
  if (frameMarkHandle !== undefined) cancelAnimationFrame(frameMarkHandle);
  window.removeEventListener("resize", schedulePopupAnchors);
  cancelPopupAnchorFrame();
  closeRename(false);
  referenceAnchorPos.value = null;
  referenceAnchor.value = null;
  findObserver?.disconnect();
  if (editorFindFrame !== undefined) cancelAnimationFrame(editorFindFrame);
  editorHighlightRegistry?.delete(EDITOR_FIND_HIGHLIGHT);
  editorHighlightRegistry?.delete(EDITOR_FIND_ACTIVE_HIGHLIGHT);
  const element = container.value;
  element?.removeEventListener("click", onWidgetClick);
  element?.removeEventListener("dragover", onDragOver, true);
  element?.removeEventListener("dragleave", onDragLeave, true);
  element?.removeEventListener("drop", onDrop, true);
  document.removeEventListener("pointerdown", dismissReferencesOutside, true);
  document.removeEventListener("focusin", dismissReferencesOutside, true);
  detachVim();
  detachPresenceScroll();
  clearPresenceEdgeCues();
  if (view.value) clearEditorUndoHandler(view.value);
  view.value?.destroy();
  testApi.view = null;
  testApi.fileId = null;
});

// Write, notebook, and source mode need different extension sets.
watch(
  () => `${props.wysiwyg}:${Boolean(props.notebook)}:${Boolean(props.degraded)}`,
  () => {
    detachPresenceScroll();
    clearPresenceEdgeCues();
    cancelPopupAnchorFrame();
    closeRename(false);
    referenceAnchorPos.value = null;
    referenceAnchor.value = null;
    createView();
  },
);

// Full-text catch-up for a writer that replaces the whole document, or for a
// delta that could not be applied.
watch(
  () => props.text.value,
  (value) => {
    const editor = view.value;
    if (!editor || value === mirroredText || editor.state.doc.toString() === value) return;

    const anchor = Math.min(editor.state.selection.main.anchor, value.length);
    const head = Math.min(editor.state.selection.main.head, value.length);
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
      selection: { anchor, head },
      annotations: remoteTextAnnotations,
    });
  },
);

/** The options a reconfigure captures. Props are read at call time. */
function spellcheckOptions(): SpellcheckOptions {
  return {
    words: props.spellcheckWords,
    ignoredLints: props.spellcheckIgnoredLints,
    ignoreIds: props.spellcheckIgnoreIds,
    onAddWord: props.onAddSpellcheckWord,
    onIgnoreLint: props.onIgnoreSpellcheckLint,
  };
}

// The spellcheck provider and its dictionary are swapped in place. The Harper
// source only loads its worker once something selects it. `getSettings()`
// hands out fresh arrays, so compare a signature instead of identities.
const spellcheckSignature = computed(() =>
  JSON.stringify([
    props.spellcheck ?? "off",
    props.spellcheckWords ?? [],
    props.spellcheckIgnoreIds ?? [],
    (props.spellcheckIgnoredLints ?? []).map((entry) => entry.hash),
  ]),
);

watch(spellcheckSignature, () => {
  view.value?.dispatch({
    effects: spellcheckCompartment.reconfigure(
      spellcheckExtension(props.spellcheck, spellcheckOptions()),
    ),
  });
});

// Display flags are swapped in place too. The mode watcher above rebuilds the
// view and picks the current props up from `createStateConfig`.
/** Vim is a preference, so it swaps in place without dropping the doc. */
function vimExtension(): Extension {
  return props.editor?.vim ? vimEditorExtension() : [];
}

const vimCompartment = new Compartment();
const readOnlyCompartment = new Compartment();

const readOnlyExtensions = (readOnly: boolean | undefined) => [
  EditorView.editable.of(!readOnly),
  EditorState.readOnly.of(!!readOnly),
];
/**
 * Last vim setting applied, so a display-only change does not recreate the
 * vim plugin and reset its mode.
 */
let vimEnabled = Boolean(props.editor?.vim);

/**
 * A capped, centered writing column instead of the full pane. The class
 * sets the CSS. The engine reads the resulting width from the scroller.
 */
const measureColumn = computed(() => props.editor?.contentWidth !== "full");

const editorDisplaySignature = computed(() =>
  JSON.stringify([
    props.editor?.softWrap !== false,
    Boolean(props.editor?.lineNumbers),
    Boolean(props.editor?.scrollPastEnd),
    Boolean(props.editor?.vim),
  ]),
);

watch(editorDisplaySignature, () => {
  const effects = [editorDisplayCompartment.reconfigure(editorDisplayExtension(props.editor))];
  const enabled = Boolean(props.editor?.vim);
  if (enabled !== vimEnabled) {
    vimEnabled = enabled;
    effects.push(vimCompartment.reconfigure(vimExtension()));
  }

  view.value?.dispatch({ effects });
  attachVim();
});

watch(rendererSignature, () => {
  const editor = view.value;
  if (!editor || !(props.wysiwyg || props.notebook) || !props.fileId || !props.typstState) return;

  editor.dispatch({
    effects: rendererCompartment.reconfigure(rendererExtension(props.fileId, props.typstState)),
  });
});

/** Page-find marks in the source. Reconfigured without touching the document. */
const findCompartment = new Compartment();

function findDecorations(): DecorationSet {
  const ranges = (props.findSourceRanges ?? [])
    .filter((range) => range.to > range.from)
    .map((range) =>
      Decoration.mark({
        class: range.active ? "cm-searchMatch cm-searchMatch-selected" : "cm-searchMatch",
      }).range(range.from, range.to),
    );

  return Decoration.set(ranges, true);
}

watch(
  () => props.findSourceRanges,
  () => {
    view.value?.dispatch({
      effects: findCompartment.reconfigure(EditorView.decorations.of(findDecorations())),
    });
  },
  { deep: true },
);

const EDITOR_FIND_HIGHLIGHT = "typst-find-editor";
const EDITOR_FIND_ACTIVE_HIGHLIGHT = "typst-find-editor-active";
const editorHighlightRegistry =
  typeof CSS === "undefined"
    ? null
    : ((CSS as unknown as { highlights?: Map<string, unknown> }).highlights ?? null);
const EditorHighlightCtor =
  typeof Highlight === "undefined"
    ? null
    : (Highlight as unknown as new (...ranges: Range[]) => unknown);

function textPosition(element: HTMLElement, offset: number): { node: Text; offset: number } | null {
  if (offset <= 0) {
    const first = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
    return first ? { node: first as Text, offset: 0 } : null;
  }

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let cursor = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset <= cursor + length) {
      return { node: node as Text, offset: offset - cursor };
    }
    cursor += length;
  }

  return null;
}

function paintEditorFind(): void {
  editorHighlightRegistry?.delete(EDITOR_FIND_HIGHLIGHT);
  editorHighlightRegistry?.delete(EDITOR_FIND_ACTIVE_HIGHLIGHT);

  const ranges = props.findSourceRanges ?? [];
  const root = container.value;
  if (!root) return;

  for (const element of root.querySelectorAll<HTMLElement>(
    ".typst-html-find-mark, .typst-html-find-mark--active",
  )) {
    element.classList.remove("typst-html-find-mark", "typst-html-find-mark--active");
  }

  if (!ranges.length) return;

  const normal: Range[] = [];
  const active: Range[] = [];

  for (const element of root.querySelectorAll<HTMLElement>(
    ".typst-render.typst-html [data-tb-from]",
  )) {
    const from = Number(element.dataset.tbFrom);
    const to = Number(element.dataset.tbTo);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;

    for (const range of ranges) {
      if (range.to <= from || range.from >= to) continue;

      const exact = element.dataset.tbExact === "true";
      if (!exact && hasNestedFindSegment(element, range.from, range.to)) continue;

      const start = exact ? textPosition(element, Math.max(0, range.from - from)) : null;
      const end = exact ? textPosition(element, Math.min(to - from, range.to - from)) : null;
      if (start && end) {
        const dom = document.createRange();
        dom.setStart(start.node, start.offset);
        dom.setEnd(end.node, end.offset);
        (range.active ? active : normal).push(dom);
        continue;
      }

      element.classList.add("typst-html-find-mark");
      if (range.active) element.classList.add("typst-html-find-mark--active");
    }
  }

  if (editorHighlightRegistry && EditorHighlightCtor) {
    if (normal.length) {
      editorHighlightRegistry.set(EDITOR_FIND_HIGHLIGHT, new EditorHighlightCtor(...normal));
    }
    if (active.length) {
      editorHighlightRegistry.set(EDITOR_FIND_ACTIVE_HIGHLIGHT, new EditorHighlightCtor(...active));
    }
  }
}

let editorFindFrame: number | undefined;
function scheduleEditorFindPaint(): void {
  if (!props.findSourceRanges?.length) {
    paintEditorFind();
    return;
  }
  if (editorFindFrame !== undefined) cancelAnimationFrame(editorFindFrame);
  editorFindFrame = requestAnimationFrame(() => {
    editorFindFrame = undefined;
    paintEditorFind();
  });
}

watch(() => props.findSourceRanges, scheduleEditorFindPaint, { deep: true });

const FIND_MARKS_CLASS = "typst-find-marks";
let frameMarkHandle: number | undefined;
let frameMarksAttached = false;

/**
 * Draws exact page-find rectangles over mounted rendered frames. Frame widgets
 * are recreated on compile, so the layers are reconciled from the props again
 * after every relevant update.
 */
function applyFrameMarks(): void {
  const editor = view.value;
  if (!editor) return;

  const marks = props.findFrameMarks ?? [];
  if (marks.length === 0 && !frameMarksAttached) return;

  frameMarksAttached = marks.length > 0;

  const byRange = new Map<string, Array<{ rects: FindRect[]; active: boolean }>>();

  for (const mark of marks) {
    const key = `${mark.range.from}:${mark.range.to}`;
    const list = byRange.get(key) ?? [];
    list.push({ rects: mark.rects, active: mark.active });
    byRange.set(key, list);
  }

  for (const frameEl of editor.dom.querySelectorAll<HTMLElement>(".typst-render")) {
    const from = Number(frameEl.dataset.frameFrom);
    const to = Number(frameEl.dataset.frameTo);
    const frameMarks =
      Number.isFinite(from) && Number.isFinite(to) ? byRange.get(`${from}:${to}`) : undefined;

    const existing = Array.from(frameEl.children).find((child) =>
      child.classList.contains(FIND_MARKS_CLASS),
    );
    existing?.remove();

    if (!frameMarks?.length) continue;

    const layer = document.createElement("div");
    layer.className = FIND_MARKS_CLASS;

    for (const mark of frameMarks) {
      for (const rect of mark.rects) {
        const element = document.createElement("span");
        element.className = mark.active
          ? "typst-find-mark typst-find-mark--active"
          : "typst-find-mark";
        element.style.left = `${rect.x}px`;
        element.style.top = `${rect.y}px`;
        element.style.width = `${Math.max(0, rect.width)}px`;
        element.style.height = `${Math.max(0, rect.height)}px`;
        layer.append(element);
      }
    }

    if (layer.childElementCount > 0) frameEl.append(layer);
  }
}

function scheduleFrameMarks(): void {
  if (!props.findFrameMarks?.length && !frameMarksAttached) return;
  if (frameMarkHandle !== undefined) return;

  frameMarkHandle = requestAnimationFrame(() => {
    frameMarkHandle = undefined;
    applyFrameMarks();
  });
}

watch(() => props.findFrameMarks, scheduleFrameMarks, { deep: true });
watch(
  () => props.readOnly,
  (readOnly) => {
    view.value?.dispatch({
      effects: readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)),
    });
  },
);

function createStateConfig(): EditorStateConfig {
  const extensions: Extension[] = [];
  const fileId = props.fileId;
  const typstState = props.typstState;

  extensions.push(typstTheme, typstEditorTheme, highlightSelectionMatches());
  if (!props.wysiwyg || props.degraded) {
    extensions.push(EditorView.editorAttributes.of({ class: "cm-typst-source" }));
  }

  if (props.degraded || !fileId || !typstState) {
    // Engine-free editing: keep text sync, keymap, language data, and
    // spellcheck. Drop everything that calls into the wasm state. The static
    // highlighter keeps the source readable while previews are gone.
    extensions.push(
      EditorView.updateListener.of((update) => {
        if (update.docChanged) props.text.value = update.state.doc.toString();
      }),
      typstStaticHighlighting,
      typstKeymap,
      typstLanguageData,
      typstEditingExtensions,
      autocompletion({
        defaultKeymap: false,
        override: [
          (context) =>
            calloutCompletion(context) ??
            wikilinkCompletion(context, props.wikilinks) ??
            completeAnyWord(context),
        ],
      }),
    );
  } else if (props.wysiwyg || props.notebook) {
    extensions.push(rendererCompartment.of(rendererExtension(fileId, typstState)));
  } else {
    extensions.push(
      EditorView.updateListener.of((update) => {
        if (update.docChanged) props.text.value = update.state.doc.toString();
      }),
      sourceEmphasisField,
      sourceColorField,
      typstSyntaxHighlighting(fileId, typstState),
      typstHoverTooltip(fileId, typstState),
      typstDocLinks(fileId, typstState, openSymbolDocs, props.onDefinition),
      typstReferences(fileId, typstState, props.onDefinition, reportReferences),
      typstRename(fileId, typstState, startRename),
      typstSourceSync(fileId, props.prelude, typstState, "svg", false),
      typstKeymap,
      typstLanguageData,
      typstEditingExtensions,
      autocompletion({
        defaultKeymap: false,
        override: [
          (context) =>
            autocomplete(context, fileId, typstState, props.wikilinks, props.imagePreview),
        ],
      }),
    );
  }

  extensions.push(
    ...(props.degraded || !fileId || !typstState
      ? []
      : [
          typstLinter(fileId, props.spaceId, props.path, props.prelude, typstState, {
            onRequests: props.onRequests,
            onPanic: props.onPanic,
            onCompile: props.onCompile,
            onSourceStyles: (styles, doc) => reportSourceStyles(styles, doc, "fallback"),
          }),
        ]),
    // Local edits go to the page doc as operations, not as a whole document
    // replace. Remote transactions are skipped: their delta already came from
    // the doc, and writing it back would duplicate it.
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      mirroredText = props.text.value;
      if (!props.onTextChange) return;

      for (const transaction of update.transactions) {
        if (transaction.annotation(remoteTextChange)) continue;

        const changes: PageTextChange[] = [];
        transaction.changes.iterChanges((from, to, _fromNew, _toNew, inserted) => {
          changes.push({ from, to, insert: inserted.toString() });
        });
        if (changes.length > 0) props.onTextChange(changes);
      }
    }),
    spellcheckCompartment.of(spellcheckExtension(props.spellcheck, spellcheckOptions())),
    editorDisplayCompartment.of(editorDisplayExtension(props.editor)),
    findCompartment.of(EditorView.decorations.of(findDecorations())),
    EditorView.exceptionSink.of((error) => {
      console.error(error);
    }),
    readOnlyCompartment.of(readOnlyExtensions(props.readOnly)),
    highlightSpecialChars(),
    lintGutter(),
    typstLintGutter,
    keymap.of([
      { key: "Mod-z", run: editorUndo, preventDefault: true },
      { key: "Mod-y", mac: "Mod-Shift-z", run: editorRedo, preventDefault: true },
      { key: "Mod-Shift-z", run: editorRedo, preventDefault: true },
      { key: "Mod-u", run: editorUndo, preventDefault: true },
      { key: "Alt-u", mac: "Mod-Shift-u", run: editorRedo, preventDefault: true },
    ]),
    EditorView.domEventHandlers({
      beforeinput(event, editorView) {
        if (event.inputType === "historyUndo") {
          event.preventDefault();

          return editorUndo(editorView);
        }
        if (event.inputType === "historyRedo") {
          event.preventDefault();

          return editorRedo(editorView);
        }

        return false;
      },
    }),
    vimCompartment.of(vimExtension()),
    drawSelection(),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) updateCursorPosition(update.state);
      if (update.docChanged || update.focusChanged || update.viewportChanged) {
        scheduleFrameMarks();
      }
      if (update.docChanged || update.geometryChanged || update.viewportChanged) {
        schedulePresenceEdgeCues();
      }
      if (
        update.selectionSet ||
        update.docChanged ||
        update.geometryChanged ||
        update.viewportChanged
      ) {
        schedulePopupAnchors();
      }
    }),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    bracketMatching(),
    closeBrackets(),
    rectangularSelection(),
    crosshairCursor(),
    placeholder("Start typing..."),
    tooltips({ parent: document.body }),
  );

  if (props.extensions) extensions.push(...props.extensions);

  return { extensions };
}

/** Forces a recompile even though the doc did not change (data/fonts did). */
function recompile() {
  // The document text size can have changed with the same doc text. Measure
  // before recompiling so widget heights and line boxes match the new font.
  view.value?.requestMeasure();
  view.value?.dispatch({ effects: typstRecompileEffect.of(null) });
}

/**
 * Selects a source range (search hits, embedded references). `focus` false
 * leaves the caret where it is, so the find bar keeps focus while the page
 * scrolls behind it.
 */
function revealRange(from: number, to: number, focus = true) {
  const editor = view.value;
  if (!editor) return;

  editor.dispatch({
    selection: { anchor: from, head: to },
    effects: [caretGlideEffect.of(null), EditorView.scrollIntoView(from, { y: "center" })],
  });
  if (focus) editor.focus();
}

/** Inserts generated Typst at the given position and returns the new cursor. */
function insertAt(position: number, text: string) {
  return replaceRange(position, position, text);
}

/** Replaces a range, like typing over a selection, and returns the new cursor. */
function replaceRange(from: number, to: number, text: string) {
  const editor = view.value;
  if (!editor) return -1;

  const doc = editor.state.doc;
  const start = Math.max(0, Math.min(from, doc.length));
  const end = Math.max(start, Math.min(to, doc.length));
  const changes = { from: start, to: end, insert: text };
  editor.dispatch({
    changes,
    selection: { anchor: start + text.length },
    effects: EditorView.scrollIntoView(start + text.length, { y: "center" }),
  });

  return start + text.length;
}

/**
 * Mirrors a Loro text delta into the editor without writing it back to the
 * page doc. Remote edits, local writers, and Loro undo/redo arrive this way.
 * Positions are UTF-16, matching both Loro and CodeMirror.
 */
function applyTextDelta(delta: readonly PageTextDelta[]): void {
  const editor = view.value;
  if (!editor) return;

  let pos = 0;
  for (const op of delta) {
    if (typeof op.retain === "number") {
      pos += op.retain;
      continue;
    }
    if (typeof op.insert === "string") {
      if (op.insert) {
        editor.dispatch({
          changes: { from: pos, insert: op.insert },
          annotations: remoteTextAnnotations,
        });
      }
      // The next original character sits after the inserted text.
      pos += op.insert.length;
      continue;
    }
    if (typeof op.delete === "number" && op.delete > 0) {
      editor.dispatch({
        changes: { from: pos, to: pos + op.delete },
        annotations: remoteTextAnnotations,
      });
    }
  }
}

defineExpose({
  view,
  recompile,
  revealRange,
  insertAt,
  replaceRange,
  applyTextDelta,
  reportSourceStyles,
});
</script>

<template>
  <section
    ref="container"
    class="editable-pane"
    :class="{ 'editable-pane--dragging': dragActive, 'editable-pane--measure': measureColumn }"
  >
    <div
      v-if="aboveEdgeCues.length"
      class="editable-pane__presence-edges editable-pane__presence-edges--above"
    >
      <UiTooltip
        v-for="cue in aboveEdgeCues"
        :key="`${cue.peer}:above`"
        :text="$t('presence.jumpTo', { name: cue.name })"
      >
        <button
          type="button"
          class="presence-edge-cue"
          :style="{ '--peer-color': cue.color }"
          @click="jumpToPresence(cue.position)"
        >
          <MsIcon name="arrow_upward" :size="14" />
          <PresenceAvatar :name="cue.name" :color="cue.color" :avatar="cue.avatar" size="xs" />
          <span class="presence-edge-cue__name">{{ cue.name }}</span>
        </button>
      </UiTooltip>
    </div>
    <div
      v-if="belowEdgeCues.length"
      class="editable-pane__presence-edges editable-pane__presence-edges--below"
    >
      <button
        v-for="cue in belowEdgeCues"
        :key="`${cue.peer}:below`"
        type="button"
        class="presence-edge-cue"
        :style="{ '--peer-color': cue.color }"
        :title="$t('presence.jumpTo', { name: cue.name })"
        :aria-label="$t('presence.jumpTo', { name: cue.name })"
        @click="jumpToPresence(cue.position)"
      >
        <PresenceAvatar :name="cue.name" :color="cue.color" :avatar="cue.avatar" size="xs" />
        <span class="presence-edge-cue__name">{{ cue.name }}</span>
        <MsIcon name="arrow_downward" :size="14" />
      </button>
    </div>
    <div v-if="dragActive" class="editable-pane__drop" aria-hidden="true">
      <span class="editable-pane__drop-line" :style="{ top: `${dropTop}px` }">
        <span class="editable-pane__drop-label">
          <MsIcon name="add_photo_alternate" :size="16" />
          {{ $t("pageView.dropMedia") }}
        </span>
      </span>
    </div>

    <UiCursorPopup
      v-if="referenceAnchor && referenceRanges.length > 0"
      :anchor="referenceAnchor"
      width="22rem"
      :estimate="200"
    >
      <div
        class="references-menu"
        role="region"
        :aria-label="$t('pageView.references', { count: referenceRanges.length })"
      >
        <div class="references-menu__header">
          <span class="references-menu__title">
            {{ $t("pageView.references", { count: referenceRanges.length }) }}
          </span>
          <button
            type="button"
            class="references-menu__close"
            :aria-label="$t('pageView.clearReferences')"
            :title="$t('pageView.clearReferences')"
            @click="dismissReferences"
          >
            <MsIcon name="close" :size="14" />
          </button>
        </div>
        <ul class="references-menu__list">
          <li v-for="(item, index) in referenceItems" :key="`${item.from}:${item.to}:${index}`">
            <button type="button" class="references-menu__item" @click="revealReference(item)">
              <span class="references-menu__line">{{ item.line }}</span>
              <code class="references-menu__text">{{ item.text || " " }}</code>
            </button>
          </li>
        </ul>
      </div>
    </UiCursorPopup>

    <div v-if="vimMode" class="editable-pane__status" role="status" aria-live="polite">
      <span class="editable-pane__vim-mode">{{ vimMode.toUpperCase() }}</span>
      <span v-if="vimKeys" class="editable-pane__vim-keys">{{ vimKeys }}</span>
      <span class="editable-pane__vim-position">
        {{ $t("pageView.lineColumn", { line: cursorLine, column: cursorColumn }) }}
      </span>
    </div>

    <SymbolDocsDialog
      v-model:open="symbolDocsOpen"
      :docs="symbolDocs"
      :render-example="renderDocsExample"
    />

    <UiCursorPopup
      v-if="renameOpen && renameTarget && renameAnchor"
      :anchor="renameAnchor"
      width="12rem"
      :estimate="52"
    >
      <RenameSymbolPopup
        :rename="renameTarget"
        :validate="validateRenameName"
        :error="renameError"
        @confirm="confirmRename"
        @cancel="cancelRename"
      />
    </UiCursorPopup>
  </section>
</template>

<style>
.editable-pane {
  position: relative;

  display: block flex;
  flex-direction: column;

  block-size: 100%;
  min-block-size: 0;
}

.editable-pane__presence-edges {
  pointer-events: none;

  position: absolute;
  z-index: 6;
  inset-inline-start: 50%;
  transform: translateX(-50%);

  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  align-items: center;

  max-inline-size: calc(100% - var(--space-4));
}

.editable-pane__presence-edges--above {
  inset-block-start: var(--space-2);
}

.editable-pane__presence-edges--below {
  inset-block-end: var(--space-2);
}

.presence-edge-cue {
  pointer-events: auto;
  cursor: pointer;

  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  max-inline-size: 100%;
  block-size: var(--control-sm);
  padding-block: 0;
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);

  /* border-left: 3px solid var(--peer-color); */
  border-radius: var(--radius-full);

  font: inherit;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast);
}

.presence-edge-cue:hover,
.presence-edge-cue:focus-visible {
  border-color: var(--peer-color);
  background: var(--color-surface-2);
}

.presence-edge-cue .ms-icon {
  flex: none;
  color: var(--color-text-secondary);
}

.presence-edge-cue__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editable-pane .cm-editor {
  flex: 1;
  order: 0;
  block-size: auto;
  min-block-size: 0;
}

/* The scroller keeps the full pane, so the wheel scrolls anywhere in it, and
   insets its contents to one centered column. The gutter shares the inset, so
   line numbers stay attached to the text. The engine subtracts this padding
   when it reads the render width. */
.editable-pane--measure {
  --editor-measure-inset: max(0px, calc((100% - var(--doc-measure)) / 2));
}

.editable-pane--measure .cm-editor .cm-scroller {
  padding-inline: var(--editor-measure-inset);
}

/* Keep the drop hint on the column instead of running past it. */
.editable-pane--measure .editable-pane__drop-line {
  inset-inline: calc(var(--space-2-5) + var(--editor-measure-inset));
}

/* The mode line is a sibling of CodeMirror, which is appended to this section.
   Ordering it after the editor keeps it at the bottom whatever the mount order. */
.editable-pane__status {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
  order: 1;

  block-size: var(--control-sm);
  padding-block: 0;
  padding-inline: var(--space-3);
  border-block-start: 1px solid var(--color-border);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.editable-pane__vim-mode {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--color-accent);
  letter-spacing: 0.04em;
}

.editable-pane__vim-keys {
  font-family: var(--font-mono);
  color: var(--color-warning);
}

.editable-pane__vim-position {
  margin-inline-start: auto;
  font-family: var(--font-mono);
}

.references-menu {
  overflow: hidden;
  display: block flex;
  flex-direction: column;

  min-block-size: 0;
  max-block-size: min(16rem, 50dvb);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.references-menu__header {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block: var(--space-1);
  padding-inline: var(--space-2) var(--space-1);
  border-block-end: 1px solid var(--color-border);

  color: var(--color-text-secondary);
}

.references-menu__title {
  font-weight: 600;
}

.references-menu__close {
  cursor: pointer;

  display: inline grid;
  place-items: center;

  inline-size: 1.5rem;
  block-size: 1.5rem;
  padding: 0;
  border: none;
  border-radius: var(--radius-xs);

  color: inherit;

  background: transparent;
}

.references-menu__close:hover,
.references-menu__close:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.references-menu__list {
  overflow-block: auto;
  flex: 1 1 auto;

  min-block-size: 0;
  margin: 0;
  padding: 0;

  list-style: none;
}

.references-menu__item {
  cursor: pointer;

  display: block grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);

  inline-size: 100%;
  padding-block: var(--space-1);
  padding-inline: var(--space-2);
  border: none;

  font: inherit;
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.references-menu__item:hover,
.references-menu__item:focus-visible {
  background: var(--color-accent-soft);
}

.references-menu__line {
  user-select: none;
  min-inline-size: 2.5em;
  color: var(--color-text-secondary);
  text-align: end;
}

.references-menu__text {
  overflow: hidden;

  font: inherit;
  color: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editable-pane--dragging .cm-editor {
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--color-accent) 50%, transparent);
}

.editable-pane__drop {
  pointer-events: none;

  position: absolute;
  z-index: 5;
  inset: 0;

  background: color-mix(in srgb, var(--color-accent) 4%, transparent);

  animation: editable-pane-drop-in var(--motion-fast);
}

/* Insertion line: rides the pointer's line and shows the hint chip, so the
   text marks where the media lands instead of floating at the pane top. */
.editable-pane__drop-line {
  position: absolute;
  inset-inline: var(--space-2-5) var(--space-2-5);

  block-size: 2px;
  border-radius: var(--radius-full);

  background: var(--color-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-accent) 12%, transparent);
}

.editable-pane__drop-line::before,
.editable-pane__drop-line::after {
  content: "";

  position: absolute;
  inset-block-start: 50%;
  transform: translateY(-50%);

  inline-size: 0.5rem;
  block-size: 0.5rem;
  border-radius: var(--radius-full);

  background: var(--color-accent);
}

.editable-pane__drop-line::before {
  inset-inline-start: calc(var(--space-1) * -1);
}

.editable-pane__drop-line::after {
  inset-inline-end: calc(var(--space-1) * -1);
}

.editable-pane__drop-label {
  position: absolute;
  inset-block-end: var(--space-2);
  inset-inline-start: 50%;
  transform: translateX(-50%);

  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  padding-block: var(--space-1);
  padding-inline: var(--space-2-5);
  border: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent);
  border-radius: var(--radius-full);

  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-accent);
  white-space: nowrap;

  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

@keyframes editable-pane-drop-in {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

/* Vim chrome. The editor itself is themed by @typbase/codemirror; these
   classes come from @replit/codemirror-vim, which the app adds itself. */

.cm-editor .cm-fat-cursor {
  color: var(--color-on-accent) !important;
  background: var(--color-accent);
}

/* Replace mode draws a partial underline cursor. */
.cm-editor .cm-fat-cursor[style*="transparent"] {
  color: transparent !important;
}

body .cm-editor:not(.cm-focused) .cm-fat-cursor {
  background: none;
  outline: 1px solid var(--color-accent);
}

.cm-editor .cm-vim-yanked {
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-accent) 24%, transparent);
}

.cm-editor .cm-line.cm-vim-yanked-line {
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-accent) 14%, transparent);
}

/* The mode line Under the editor while vim bindings are on. */
.cm-editor .cm-vim-panel {
  display: block flex;
  align-items: center;

  min-block-size: var(--control-sm);
  padding-block: 0;
  padding-inline: var(--space-3);
  border-block-start: 1px solid var(--color-border);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.cm-editor .cm-vim-panel span:first-child {
  font-weight: 600;
  color: var(--color-accent);
}

.cm-editor .cm-vim-panel .cm-vim-message {
  color: var(--color-text-secondary);
  white-space: pre;
}

.cm-editor .cm-vim-panel input {
  flex: 1;
  min-inline-size: 0;
  font-family: var(--font-mono);
  color: var(--color-text);
}

/* Page-find rectangles over rendered frames. The container is the package's
   `.typst-render`, so the layer tracks its pinned size. */
.typst-find-marks {
  pointer-events: none;

  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;

  overflow: hidden;

  inline-size: var(--render-w);
  block-size: var(--render-h);
}

.typst-find-mark {
  position: absolute;
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-accent) 24%, transparent);
}

.typst-find-mark--active {
  background: color-mix(in srgb, var(--color-accent) 46%, transparent);
  box-shadow: 0 0 0 1px var(--color-accent);
}

.typbase-remote-cursor {
  border-block-end: 2px solid var(--cursor-color);
  background-color: color-mix(in srgb, var(--cursor-color) 25%, transparent);
}

.typbase-remote-cursor-rect {
  pointer-events: none;

  position: absolute;

  box-sizing: border-box;
  border-block-end: 2px solid var(--cursor-color);
  border-radius: 2px;

  background-color: color-mix(in srgb, var(--cursor-color) 25%, transparent);
}

.typbase-remote-presence-layer {
  pointer-events: none;

  position: absolute;
  z-index: 2;
  inset: 0;

  overflow: visible;
}

/* Zero-size anchor: presence must not change the line box or caret height. */
.typbase-remote-cursor-anchor {
  pointer-events: none;

  position: relative;

  display: inline flow-root;

  inline-size: 0;
  block-size: 0;

  vertical-align: baseline;
}

.typbase-remote-cursor-point {
  pointer-events: none;
  position: absolute;
  inline-size: 0;
}

.typbase-remote-cursor-anchor > .typbase-remote-cursor-point {
  inset-block-end: -0.28em;
  inset-inline-start: 0;
  block-size: 1.35em;
}

.typbase-remote-cursor-caret {
  pointer-events: none;

  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;

  inline-size: 2px;
  border-radius: 1px;

  background-color: var(--cursor-color);
}

.typbase-remote-cursor-flag {
  pointer-events: none;

  position: absolute;
  inset-block-end: 100%;
  inset-inline-start: 0;
  transform: translateX(-2px);

  padding-block: 0;
  padding-inline: var(--space-1);
  border-radius: var(--radius-xs) var(--radius-xs) var(--radius-xs) 0;

  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  line-height: var(--leading-tight);
  color: #fff;
  white-space: nowrap;

  background: var(--cursor-color);
}

:dir(rtl) .typbase-remote-cursor-flag {
  transform: translateX(2px);
}
</style>
