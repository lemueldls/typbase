import type { Diagnostic } from "@codemirror/lint";
import type { EditorState, Range } from "@codemirror/state";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import type {
  FileId,
  SourceStyleSpan,
  SvgRangedFrame,
  TypstDiagnostic,
  TypstRequest,
  TypstState,
} from "@typbase/engine";

import { forEachDiagnostic, setDiagnostics, setDiagnosticsEffect } from "@codemirror/lint";
import { RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";

import type { ExternalLinkOpener } from "./frames";
import type { NotebookCell, NotebookOptions } from "./notebook";
import type { HtmlItemFrame, RenderedFrame, RendererKind, RenderedTooltip } from "./types";
import type { TextRef, TypstRequestHandler } from "./types";

import { collectDiagnostics, mergeTypstDiagnostics, rememberDiagnostics } from "./diagnostics";
import { typstRecompileEffect } from "./effects";
import {
  frameActiveDecorations,
  frameIsInactive,
  hydrateFrameSvgs,
  hydrateHtmlFrames,
  installSharedDefs,
  knownFrameHashes,
  knownHtmlHashes,
  pruneFrameHeights,
  shiftFrameHeights,
  TypstWidget,
  tooltipInteractionActive,
} from "./frames";
import { cellIndexAt, notebookRefreshEffect } from "./notebook";
import { decorateNotebook, notebookRailMenuOpen } from "./notebook-widgets";
import { referenceRangesField } from "./references";
import { renameRangeField } from "./rename";
import { buildSourceStyleDecorations, sameSourceStyles, sourceStyleEffect } from "./source-style";
import { syncedSourceText } from "./sync";

interface CompiledDocument {
  frames: RenderedFrame[];
  tooltips: RenderedTooltip[];
  /** Caret the tooltips were compiled for, so a cache hit cannot hide a moved caret. */
  focus: number | null;
  /** Every equation in the note, not only the one the caret was in. */
  equationRanges: [number, number][];
  sourceStyles: SourceStyleSpan[];
  diagnostics: TypstDiagnostic[];
  renderer: RendererKind;
}

type CompileCacheEntry = {
  key: string;
  value: CompiledDocument;
};

/** Compile cache keys include the wasm revision so new fonts re-render. */
function compileCacheKey(
  path: string,
  typstState: TypstState,
  renderer: RendererKind,
  splitLines: boolean,
  revision?: () => string | number | undefined,
): string {
  return `${path}:${renderer}:${splitLines}:${typstState.revision()}:${revision?.() ?? ""}`;
}

const SCROLLBAR_ALLOWANCE = 12;

function hasLintEffect(update: ViewUpdate): boolean {
  return update.transactions.some((transaction) =>
    transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)),
  );
}

interface TooltipLookup {
  available: boolean;
  tooltips: RenderedTooltip[];
}

function lookupEquationTooltip(
  typstState: TypstState,
  fileId: FileId,
  renderer: RendererKind,
  caret: number,
): TooltipLookup {
  const state = typstState as unknown as {
    htmlTooltipAt?: (id: FileId, caret: number) => TooltipLookup;
    pagedTooltipAt?: (id: FileId, caret: number) => TooltipLookup;
  };
  const result =
    renderer === "html"
      ? state.htmlTooltipAt?.(fileId, caret)
      : state.pagedTooltipAt?.(fileId, caret);

  return result ?? { available: false, tooltips: [] };
}

function sameLints(left: readonly Diagnostic[], right: readonly Diagnostic[]): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every(
        (lint, index) =>
          lint.from === right[index]?.from &&
          lint.to === right[index]?.to &&
          lint.severity === right[index]?.severity &&
          lint.message === right[index]?.message &&
          lint.markClass === right[index]?.markClass,
      ))
  );
}

function sameActiveFrames(
  left: readonly RenderedFrame[],
  right: readonly RenderedFrame[],
): boolean {
  return left.length === right.length && left.every((frame, index) => frame === right[index]);
}

function editorRenderWidth(scrollDOM: HTMLElement, contentDOM: HTMLElement): number {
  const pane = scrollDOM.getBoundingClientRect();
  const gutters = scrollDOM.querySelector<HTMLElement>(".cm-gutters");
  const contentStyle = getComputedStyle(contentDOM);
  const scrollStyle = getComputedStyle(scrollDOM);

  return Math.max(
    0,
    pane.width -
      (gutters?.getBoundingClientRect().width ?? 0) -
      parseFloat(contentStyle.paddingLeft) -
      parseFloat(contentStyle.paddingRight) -
      parseFloat(scrollStyle.paddingLeft) -
      parseFloat(scrollStyle.paddingRight) -
      SCROLLBAR_ALLOWANCE,
  );
}

export interface EquationOverlays {
  /** Rendered overlays, at most one when the render was given a caret. */
  tooltips: RenderedTooltip[];
  /**
   * Every equation range in the note, not only the one the caret was in. The
   * popup compares the cursor against these to know when it has entered math
   * whose overlay the last render skipped.
   */
  ranges: [number, number][];
  /** Caret the overlays were compiled for. Null when the compile had none. */
  focus: number | null;
}

export const tooltipsStateEffect = StateEffect.define<EquationOverlays>();

export const tooltipsStateField = StateField.define<EquationOverlays>({
  create() {
    return { tooltips: [], ranges: [], focus: null };
  },
  update(overlays, transaction) {
    const effect = transaction.effects.find((e) => e.is(tooltipsStateEffect));

    return effect ? effect.value : overlays;
  },
});

interface BuildDecorationsArgs {
  state: EditorState;
  view: EditorView;
  frames: RenderedFrame[];
  locked: boolean;
  fileId: FileId;
  path: string;
  typstState: TypstState;
  contentWidth: number;
  documentStyle: boolean;
  lints: readonly Diagnostic[];
  openExternal?: ExternalLinkOpener;
  onNavigate?: (pageId: string, anchor?: string) => void;
  onNavigatePlugin?: (instanceId: string) => void;
  onAnchor?: (anchor: string) => void;
  /** Measured source heights for all active frames, keyed by line start. */
  lineHeights?: Map<number, number>;
  /** State before this update, to tell active frames that were already source. */
  previousState?: EditorState;
  focusChanged?: boolean;
  /** Widgets unchanged since the last build, keyed by frame identity. */
  reuseInactive?: ReadonlyMap<RenderedFrame, Range<Decoration>>;
}

/**
 * Builds the decoration set for a compile result: rendered blocks become
 * replace widgets, the block the cursor is in shows its source and stretches
 * its last line to the render's height. Returns the frames that show source,
 * for the remeasure pass.
 */
function buildDecorations({
  state,
  view,
  frames,
  locked,
  fileId,
  path,
  typstState,
  contentWidth,
  documentStyle,
  lints,
  openExternal,
  onNavigate,
  onNavigatePlugin,
  onAnchor,
  lineHeights,
  previousState,
  focusChanged = false,
  reuseInactive,
}: BuildDecorationsArgs): {
  decorations: DecorationSet;
  active: RenderedFrame[];
  /** Inactive frame decorations, reused by the remeasure pass. */
  stable: Range<Decoration>[];
  inactive: Map<RenderedFrame, Range<Decoration>>;
  lints: readonly Diagnostic[];
  contentWidth: number;
} {
  const decorations: Range<Decoration>[] = [];
  const stable: Range<Decoration>[] = [];
  const inactive = new Map<RenderedFrame, Range<Decoration>>();
  const active: RenderedFrame[] = [];
  const tooltipActive = tooltipInteractionActive();

  let lastEnd = -1;

  for (const frame of frames) {
    const { start, end } = frame.range;

    if (!frame.render) continue;

    if (frameIsInactive(view, state, start, end, tooltipActive)) {
      const startLine = state.doc.lineAt(start);
      const endLine = state.doc.lineAt(end);
      const from = startLine.from;
      const to = endLine.to;
      const leading = state.doc.sliceString(from, start);
      const trailing = state.doc.sliceString(end, to);
      const block =
        startLine.number !== endLine.number || (leading.trim() === "" && trailing.trim() === "");

      if (from < lastEnd) continue;

      const reused = reuseInactive?.get(frame);
      const decoration =
        reused ??
        (() => {
          const widget = new TypstWidget(
            view,
            frame,
            locked,
            fileId,
            typstState,
            openExternal,
            contentWidth,
            onNavigate,
            onNavigatePlugin,
            documentStyle,
            lints,
            path,
            onAnchor,
          );

          return block
            ? Decoration.replace({ widget, typstFrame: true, block: true }).range(from, to)
            : Decoration.replace({ widget, typstFrame: true }).range(start, end);
        })();

      decorations.push(decoration);
      stable.push(decoration);
      inactive.set(frame, decoration);
      lastEnd = block ? to : end;

      continue;
    }

    active.push(frame);

    const heights =
      lineHeights !== undefined
        ? lineHeights
        : previousState &&
            !focusChanged &&
            !frameIsInactive(view, previousState, start, end, tooltipActive)
          ? undefined
          : null;

    decorations.push(...frameActiveDecorations(view, state, frame, heights, contentWidth, path));
  }

  return {
    decorations: Decoration.set(decorations, true),
    active,
    stable,
    inactive,
    lints,
    contentWidth,
  };
}

/**
 * Source line heights for the blocks whose widgets were just removed. Runs
 * inside the view's measure pass, after the source lines are in the DOM, so
 * the heights are the text's and not the widget's.
 */
function measureLineHeights(view: EditorView, frames: RenderedFrame[]): Map<number, number> {
  const heights = new Map<number, number>();
  const { state } = view;

  for (const frame of frames) {
    const { number: startLine } = state.doc.lineAt(frame.range.start);
    const { number: endLine } = state.doc.lineAt(frame.range.end);

    for (let currentLine = startLine; currentLine <= endLine; currentLine++) {
      const line = state.doc.line(currentLine);

      if (!heights.has(line.from)) {
        heights.set(line.from, view.lineBlockAt(line.from).height);
      }
    }
  }

  return heights;
}

interface DecorateResult {
  decorations: DecorationSet;
  tooltips: RenderedTooltip[];
  equationRanges: [number, number][];
  sourceStyles: SourceStyleSpan[];
  tooltipFocus: number | null;
  frames: RenderedFrame[];
  active: RenderedFrame[];
  /** Inactive frame decorations, reused by the remeasure pass. */
  stable: Range<Decoration>[];
  /** Inactive widget decorations by frame, reused on active-frame switches. */
  inactive?: ReadonlyMap<RenderedFrame, Range<Decoration>>;
  /** True once the active frames have their measured source heights. */
  measured?: boolean;
  lints: readonly Diagnostic[];
  contentWidth: number;
}

interface DecorationCache {
  compile?: CompileCacheEntry;
  result?: DecorateResult;
  doc?: EditorState["doc"];
  locked?: boolean;
  path?: string;
  fileId?: FileId;
  typstState?: TypstState;
  documentStyle?: boolean;
}

interface DecorateArgs {
  fileId: FileId;
  spaceId: string;
  path: string;
  prelude: string;
  locked: boolean;
  update: ViewUpdate;
  updateInWidget: boolean;
  widthChanged: boolean;
  forced: boolean;
  typstState: TypstState;
  renderer?: RendererKind;
  splitLines?: boolean;
  revision?: () => string | number | undefined;
  onRequests?: TypstRequestHandler;
  onPanic?: (fileId: FileId) => void;
  onCompile?: () => void;
  /** Opens a link clicked inside a rendered frame. See ExternalLinkOpener. */
  onExternalLink?: ExternalLinkOpener;
  /** Opens a `typbase://page/<id>` link. */
  onNavigate?: (pageId: string, anchor?: string) => void;
  /** Opens a `typbase://plugin/<id>` link. */
  onNavigatePlugin?: (instanceId: string) => void;
  /** Reveals a same-document `#anchor` link. */
  onAnchor?: (anchor: string) => void;
  /** Apply the app's document chrome (headings, code blocks, quotes). */
  documentStyle?: boolean;
  notebook?: NotebookOptions;
  renderFrames?: boolean;
  cache: DecorationCache;
  docText?: string;
  docChanged?: boolean;
  focusChanged?: boolean;
  lintChanged?: boolean;
  geometryChanged?: boolean;
  measuredWidth?: number;
}

interface HtmlCompile {
  frames: HtmlItemFrame[];
  tooltips: RenderedTooltip[];
  styles: string | null;
  equation_ranges: [number, number][];
  source_styles: SourceStyleSpan[];
  diagnostics: TypstDiagnostic[];
  requests: TypstRequest[];
  paged_fallback: string | null;
}

function decorate({
  fileId,
  spaceId,
  path,
  prelude,
  locked,
  update,
  updateInWidget: _updateInWidget,
  widthChanged,
  forced,
  typstState,
  renderer = "svg",
  splitLines = false,
  revision,
  onRequests,
  onPanic,
  onCompile,
  onExternalLink,
  onNavigate,
  onNavigatePlugin,
  onAnchor,
  documentStyle = true,
  notebook,
  renderFrames = true,
  cache,
  docText,
  docChanged = update.docChanged,
  focusChanged = update.focusChanged,
  lintChanged = hasLintEffect(update),
  geometryChanged = update.geometryChanged,
  measuredWidth,
}: DecorateArgs): DecorateResult {
  const cacheKey = compileCacheKey(path, typstState, renderer, splitLines, revision);
  const contentWidth =
    measuredWidth !== undefined
      ? measuredWidth
      : widthChanged || !cache.result || geometryChanged
        ? editorRenderWidth(update.view.scrollDOM, update.view.contentDOM)
        : cache.result.contentWidth;
  const lints =
    !docChanged && !lintChanged && cache.result
      ? cache.result.lints
      : collectDiagnostics(update.state);

  let frames: RenderedFrame[];
  let tooltips: RenderedTooltip[];
  let equationRanges: [number, number][];
  let sourceStyles: SourceStyleSpan[];
  let diagnostics: TypstDiagnostic[];
  let tooltipFocus: number | null;
  let usedRenderer: RendererKind = renderer;

  const cachedCompile = cache.compile?.key === cacheKey ? cache.compile.value : undefined;
  const caret = update.state.selection.main.from;
  let lookedUpTooltips: RenderedTooltip[] | undefined;
  let compileForTooltip = false;

  if (!forced && !docChanged && !widthChanged && cachedCompile) {
    const tooltipCoversCaret = cachedCompile.tooltips.some(
      ({ range }) => caret >= range.start && caret <= range.end,
    );
    const inEquation = cachedCompile.equationRanges.some(
      ([start, end]) => caret >= start && caret <= end,
    );

    if (!tooltipCoversCaret && inEquation) {
      const lookup = lookupEquationTooltip(typstState, fileId, cachedCompile.renderer, caret);
      if (lookup.available) {
        if (lookup.tooltips.length > 0 || cachedCompile.tooltips.length > 0) {
          cachedCompile.tooltips = lookup.tooltips;
          cachedCompile.focus = caret;
          lookedUpTooltips = lookup.tooltips;
        }
      } else {
        compileForTooltip = true;
      }
    }
  }

  const mustCompile = forced || docChanged || widthChanged || !cachedCompile || compileForTooltip;
  const text = docText ?? (mustCompile || notebook ? update.state.doc.toString() : "");

  if (mustCompile) {
    const focus = update.state.selection.main.from;

    let paged: ReturnType<TypstState["compilePaged"]> | null = null;
    let html: HtmlCompile | null = null;
    try {
      if (renderer === "html" && !notebook) {
        const state = typstState as unknown as {
          compileHtmlItems: (
            id: FileId,
            text: string,
            prelude: string,
            caret: number | null | undefined,
            includeTooltips: boolean | undefined,
            known: number[] | null | undefined,
            splitLines: boolean | undefined,
          ) => HtmlCompile;
        };

        html = state.compileHtmlItems(
          fileId,
          text,
          prelude,
          focus,
          undefined,
          knownHtmlHashes(),
          splitLines,
        );
        if (html.paged_fallback) {
          paged = typstState.compilePaged(
            fileId,
            text,
            prelude,
            focus,
            undefined,
            knownFrameHashes(),
          );
          usedRenderer = "svg";
        }
      } else {
        paged = typstState.compilePaged(
          fileId,
          text,
          prelude,
          focus,
          undefined,
          knownFrameHashes(),
        );
      }
    } catch (error) {
      // A wasm panic aborts the instance: the host recreates it and remounts
      // the editor through onPanic. Until then, render nothing rather than
      // letting the trap break CodeMirror's update loop.
      console.error("[typst] compile panicked:", error);
      onPanic?.(fileId);
      cache.compile = undefined;
      cache.result = undefined;

      return {
        decorations: Decoration.none,
        tooltips: [],
        equationRanges: [],
        sourceStyles: [],
        tooltipFocus: null,
        frames: [],
        active: [],
        stable: [],
        lints,
        contentWidth,
      };
    }

    const compileDiagnostics = paged?.diagnostics ?? html?.diagnostics ?? [];
    dispatchDiagnostics(compileDiagnostics, update.state, update.view);
    rememberDiagnostics(
      update.view,
      path,
      text,
      prelude,
      typstState.revision(),
      compileDiagnostics,
    );
    onCompile?.();

    const requests = paged?.requests ?? html?.requests ?? [];
    if (requests.length > 0 && onRequests) {
      void Promise.resolve(onRequests(requests, spaceId)).then((wasUpdated) => {
        if (!wasUpdated) return;

        // The cached result was compiled before the request was resolved.
        // Force a recompile instead of trusting it. Dispatch the effect alone:
        // a no-op document change maps the selection into the replaced range
        // and drops the cursor at the start of the note.
        update.view.dispatch({ effects: typstRecompileEffect.of(null) });
      });
    }

    if (paged) {
      installSharedDefs(paged.defs);
      hydrateFrameSvgs(paged.frames);
      frames = paged.frames;
      tooltips = paged.tooltips;
      equationRanges = paged.equation_ranges;
      sourceStyles = paged.source_styles;
    } else if (html) {
      hydrateHtmlFrames(html.frames);
      installTypstHtmlStyles(html.styles);
      frames = html.frames;
      tooltips = html.tooltips;
      equationRanges = html.equation_ranges;
      sourceStyles = html.source_styles;
    } else {
      frames = [];
      tooltips = [];
      equationRanges = [];
      sourceStyles = [];
    }

    diagnostics = compileDiagnostics;
    tooltipFocus = focus;
    cache.compile = {
      key: cacheKey,
      value: {
        frames,
        tooltips,
        focus,
        equationRanges,
        sourceStyles,
        diagnostics,
        renderer: usedRenderer,
      },
    };
  } else {
    const cached = cachedCompile!;
    ({ frames, tooltips, equationRanges, sourceStyles, diagnostics, focus: tooltipFocus } = cached);
    usedRenderer = cached.renderer;
  }

  if (mustCompile) {
    pruneFrameHeights(
      path,
      frames.map((frame) => frame.range.start),
    );
  }

  const { view, state } = update;

  if (notebook) {
    let cells: NotebookCell[];
    try {
      cells = notebook.cells(text);
    } catch (error) {
      console.error("[typst] cell extraction panicked:", error);
      onPanic?.(fileId);

      return {
        decorations: Decoration.none,
        tooltips: [],
        equationRanges: [],
        sourceStyles: [],
        tooltipFocus: null,
        frames: [],
        active: [],
        stable: [],
        lints,
        contentWidth,
      };
    }

    const notebookFrames = frames as SvgRangedFrame[];
    notebook.onCells?.(cells);
    notebook.onCompile?.({ text, frames: notebookFrames, diagnostics });

    const activeIndex = cells.length ? cellIndexAt(cells, state.selection.main.head) : null;
    notebook.onActiveCell?.(activeIndex);

    return {
      decorations: Decoration.set(
        decorateNotebook({
          view,
          state,
          cells,
          frames: notebookFrames,
          diagnostics,
          fileId,
          typstState,
          locked,
          readOnly: notebook.readOnly?.() ?? false,
          renderFrames,
          activeIndex,
          onExternalLink,
          onCommand: (command, index) => notebook.onCommand?.(command, index),
          options: notebook,
        }),
        true,
      ),
      tooltips,
      equationRanges,
      sourceStyles,
      tooltipFocus,
      frames,
      // Notebook cells do their own source-height handling, so there is no
      // around-the-widget remeasure to schedule.
      active: [],
      stable: [],
      lints,
      contentWidth,
    };
  }

  const sameContext =
    cache.result !== undefined &&
    cache.result.frames === frames &&
    cache.doc === state.doc &&
    sameLints(cache.result.lints, lints) &&
    cache.result.contentWidth === contentWidth &&
    cache.locked === locked &&
    cache.path === path &&
    cache.fileId === fileId &&
    cache.typstState === typstState &&
    cache.documentStyle === documentStyle;

  if (sameContext && cache.result) {
    const tooltipActive = tooltipInteractionActive();
    const active: RenderedFrame[] = [];
    for (const frame of frames) {
      if (
        frame.render &&
        !frameIsInactive(view, state, frame.range.start, frame.range.end, tooltipActive)
      ) {
        active.push(frame);
      }
    }

    if (sameActiveFrames(cache.result.active, active)) {
      if (lookedUpTooltips === undefined) return cache.result;

      const updated: DecorateResult = {
        ...cache.result,
        tooltips,
        tooltipFocus,
      };
      cache.result = updated;
      return updated;
    }
  }

  const built = buildDecorations({
    state,
    view,
    frames,
    locked,
    fileId,
    path,
    typstState,
    contentWidth,
    documentStyle,
    lints,
    openExternal: onExternalLink,
    onNavigate,
    onNavigatePlugin,
    onAnchor,
    previousState: update.startState,
    focusChanged,
    reuseInactive: sameContext ? cache.result?.inactive : undefined,
  });

  const result: DecorateResult = {
    decorations: built.decorations,
    tooltips,
    equationRanges,
    sourceStyles,
    tooltipFocus,
    frames,
    active: built.active,
    stable: built.stable,
    inactive: built.inactive,
    measured: built.active.length === 0,
    lints,
    contentWidth,
  };
  cache.result = result;
  cache.doc = state.doc;
  cache.locked = locked;
  cache.path = path;
  cache.fileId = fileId;
  cache.typstState = typstState;
  cache.documentStyle = documentStyle;

  return result;
}

/** A block whose source is replaced by a rendered frame. */
export interface ReplacedFrame {
  from: number;
  to: number;
  /** True when the frame replaces whole source lines, not part of one line. */
  block: boolean;
}

/**
 * The frames currently shown as widgets, in document order. A replace
 * decoration only exists while the frame is inactive, so this is also the set
 * of ranges where the source text has no DOM to measure against.
 */
export function replacedFrames(state: EditorState): ReplacedFrame[] {
  const decorations = state.field(typstStateField, false);
  if (!decorations) return [];

  const frames: ReplacedFrame[] = [];
  decorations.between(0, state.doc.length, (from, to, value) => {
    if (value.spec?.typstFrame === true) {
      frames.push({ from, to, block: value.spec?.block === true });
    }
  });

  return frames;
}

/** The replaced frame containing `pos`, if any. */
export function replacedFrameAt(state: EditorState, pos: number): ReplacedFrame | null {
  const decorations = state.field(typstStateField, false);
  if (!decorations) return null;

  let found: ReplacedFrame | null = null;
  decorations.between(0, state.doc.length, (from, to, value) => {
    if (!found && value.spec?.typstFrame === true && pos >= from && pos <= to) {
      found = { from, to, block: value.spec?.block === true };
    }
  });

  return found;
}

const typstStateEffect = StateEffect.define<{ decorations: DecorationSet }>({});

export const typstStateField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    const effect = transaction.effects.find((e) => e.is(typstStateEffect));

    if (effect) return effect.value.decorations;

    return decorations.map(transaction.changes);
  },
  provide: (field) => [EditorView.decorations.from(field)],
});

export interface TypstViewPluginOptions {
  /** Which renderer to use. HTML uses flow items and positioned math. */
  renderer?: RendererKind;
  /** Keep one rendered block per source line instead of folding paragraphs. */
  splitLines?: boolean;
  onRequests?: TypstRequestHandler;
  /** Extra component of the compile cache key: app data revisions. */
  revision?: () => string | number | undefined;
  /** See TypstPluginOptions#onPanic. */
  onPanic?: (fileId: FileId) => void;
  /**
   * Called after a compile pass succeeds. The host resets its health and
   * heap watchdog on it.
   */
  onCompile?: () => void;
  /** See TypstPluginOptions#onExternalLink. */
  onExternalLink?: ExternalLinkOpener;
  /** See TypstPluginOptions#onNavigate. */
  onNavigate?: (pageId: string, anchor?: string) => void;
  /** See TypstPluginOptions#onNavigatePlugin. */
  onNavigatePlugin?: (instanceId: string) => void;
  /** See TypstPluginOptions#onAnchor. */
  onAnchor?: (anchor: string) => void;
  /** See TypstPluginOptions#documentStyle. */
  documentStyle?: boolean;
  /** Cell rendering, run effects, and cell commands for notebook mode. */
  notebook?: NotebookOptions;
  renderFrames?: boolean;
  /** Takes over source paint from the view plugin. */
  onSourceStyles?: (styles: readonly SourceStyleSpan[], doc: string) => void;
}

export const typstViewPlugin = (
  fileId: FileId,
  spaceId: string,
  path: string,
  text: TextRef,
  prelude: TextRef,
  locked: boolean,
  typstState: TypstState,
  options: TypstViewPluginOptions = {},
) =>
  ViewPlugin.define((_view) => {
    // A freshly created view's first update never has doc/selection/focus
    // changes, and resize() reports false when the pane width already matches
    // the stored one. That happens whenever the view is rebuilt for a mode
    // switch (write -> source -> write): without this flag the render never
    // runs until the user clicks or types.
    let firstUpdate = true;
    let resizeTimer: number | undefined;
    let resizePending = false;
    let pointerDown = false;
    const renderFrames = options.renderFrames ?? true;
    const cache: DecorationCache = {};
    let lastContentWidth: number | undefined;
    let lastDispatched: DecorateResult | undefined;
    let lastSourceStyles: readonly SourceStyleSpan[] | undefined;
    let sourceStyleDecorations = buildSourceStyleDecorations([]);
    let lastTooltips: RenderedTooltip[] | undefined;
    let lastEquationRanges: [number, number][] | undefined;
    let lastTooltipFocus: number | null | undefined;

    let pendingUpdate: ViewUpdate | undefined;
    let pendingDocText: string | undefined;
    let pendingScheduled = false;
    let pendingWidthChanged = false;
    let pendingForced = false;
    let pendingDocChanged = false;
    let pendingFocusChanged = false;
    let pendingLintChanged = false;
    let pendingGeometryChanged = false;

    const takePending = () => {
      const pending = {
        update: pendingUpdate,
        docText: pendingDocText,
        widthChanged: pendingWidthChanged,
        forced: pendingForced,
        docChanged: pendingDocChanged,
        focusChanged: pendingFocusChanged,
        lintChanged: pendingLintChanged,
        geometryChanged: pendingGeometryChanged,
      };
      pendingUpdate = undefined;
      pendingDocText = undefined;
      pendingWidthChanged = false;
      pendingForced = false;
      pendingDocChanged = false;
      pendingFocusChanged = false;
      pendingLintChanged = false;
      pendingGeometryChanged = false;

      return pending;
    };

    /**
     * Reflows once the pane width has settled. A drag keeps the compiled frame
     * sizes until the pointer is released, so the rendered blocks do not resize
     * under the pointer while a splitter is being dragged.
     */
    const flushResize = () => {
      clearTimeout(resizeTimer);
      if (!resizePending) return;
      resizePending = false;

      // The last pointer move can land before the resize observer reports the
      // settled width, so measure once more before the compile.
      try {
        const width = editorRenderWidth(_view.scrollDOM, _view.contentDOM);
        lastContentWidth = width;
        typstState.resize(fileId, width, locked ? _view.scrollDOM.clientHeight : undefined);
      } catch (error) {
        console.error("[typst] resize panicked:", error);
        options.onPanic?.(fileId);

        return;
      }

      _view.dispatch({ effects: typstRecompileEffect.of(null) });
    };

    const onPointerDown = () => {
      pointerDown = true;
    };

    const onPointerUp = () => {
      pointerDown = false;
      flushResize();
    };

    if (typeof window !== "undefined") {
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerUp, true);
      window.addEventListener("blur", onPointerUp);
    }

    // Dedupes remeasure requests for this view. The latest one wins.
    const remeasureKey = {};

    /**
     * A pass that shows a block's source runs while the block's widget is still
     * mounted, so the view reports the widget's height for those lines and the
     * min-height that should keep the render's height comes out as zero. Once
     * the source lines are in the DOM and measured, replace only the active
     * line decorations with the measured heights. Inactive widgets are reused
     * from the first pass. The measure pass runs before paint, so the rebuild
     * is not visible.
     */
    const remeasureActive = (update: ViewUpdate, result: DecorateResult) => {
      if (result.active.length === 0) return;

      const { view, state } = update;
      const focused = view.hasFocus;
      const stale = () =>
        view.state.doc !== state.doc ||
        !view.state.selection.eq(state.selection) ||
        view.hasFocus !== focused;

      view.requestMeasure({
        key: remeasureKey,
        read: (readView) => (stale() ? null : measureLineHeights(readView, result.active)),
        write: (heights) => {
          if (!heights) return;

          queueMicrotask(() => {
            // Another update changed the inputs. That pass schedules its own
            // remeasure.
            if (stale()) return;

            const current = view.state.field(typstStateField, false);
            if (!current || !RangeSet.eq([current], [result.decorations])) return;

            const contentWidth = editorRenderWidth(view.scrollDOM, view.contentDOM);
            lastContentWidth = contentWidth;
            const lints = collectDiagnostics(view.state);

            let decorations: DecorationSet;

            if (contentWidth !== result.contentWidth || !sameLints(result.lints, lints)) {
              const built = buildDecorations({
                state: view.state,
                view,
                frames: result.frames,
                locked,
                fileId,
                path,
                typstState,
                contentWidth,
                documentStyle: options.documentStyle ?? true,
                lints,
                openExternal: options.onExternalLink,
                onNavigate: options.onNavigate,
                onNavigatePlugin: options.onNavigatePlugin,
                onAnchor: options.onAnchor,
                lineHeights: heights,
              });
              decorations = built.decorations;
              result.stable = built.stable;
              result.inactive = built.inactive;
              result.lints = lints;
              result.contentWidth = contentWidth;
            } else {
              // Inactive widgets and their line blocks are unchanged. Only the
              // active frames gain measured line heights.
              const active = result.active.flatMap((frame) =>
                frameActiveDecorations(view, view.state, frame, heights, contentWidth, path),
              );
              decorations = Decoration.set([...result.stable, ...active], true);
            }

            const latest = view.state.field(typstStateField, false);
            if (latest && RangeSet.eq([latest], [decorations])) {
              result.measured = true;

              return;
            }

            result.decorations = decorations;
            result.measured = true;
            view.dispatch({
              effects: typstStateEffect.of({ decorations }),
            });
          });
        },
      });
    };

    return {
      update(update: ViewUpdate) {
        let widthChanged = false;
        const effects = update.transactions.flatMap((transaction) => transaction.effects);
        const refresh = effects.some((effect) => effect.is(notebookRefreshEffect));
        const forced =
          firstUpdate ||
          update.transactions.some((transaction) =>
            transaction.effects.some((effect) => effect.is(typstRecompileEffect)),
          );
        firstUpdate = false;
        if (update.docChanged) shiftFrameHeights(path, update.changes);

        if (update.geometryChanged) {
          const { scrollDOM, contentDOM } = update.view;
          const width = editorRenderWidth(scrollDOM, contentDOM);
          lastContentWidth = width;

          try {
            widthChanged = typstState.resize(
              fileId,
              width,
              locked ? scrollDOM.clientHeight : undefined,
            );
          } catch (error) {
            // A dead instance throws here before the host remounts the pane.
            // Report it like a compile trap and skip the rest of the pass.
            console.error("[typst] resize panicked:", error);
            options.onPanic?.(fileId);

            return;
          }
        }

        if (widthChanged) {
          // Reflow once the pane width settles instead of on every resize
          // tick: recompiling per pointermove swaps the widget size mid-drag
          // and blocks the main thread. Until the recompile lands, widgets
          // keep their compiled size (see TypstWidget), so the render stays
          // consistent while the pane moves. While a pointer is down there is
          // no timer at all: a pause in a drag must not reflow the page.
          resizePending = true;
          clearTimeout(resizeTimer);
          if (!pointerDown) {
            resizeTimer = window.setTimeout(flushResize, 150);
          }
        }

        const focusChanged = update.focusChanged && !(options.notebook && notebookRailMenuOpen());
        const lintChanged = hasLintEffect(update);
        const referencesChanged =
          update.startState.field(referenceRangesField, false) !==
          update.state.field(referenceRangesField, false);
        const renameChanged =
          update.startState.field(renameRangeField, false) !==
          update.state.field(renameRangeField, false);
        let docText: string | undefined;
        if (update.docChanged) {
          for (let index = update.transactions.length - 1; index >= 0; index--) {
            const transaction = update.transactions[index]!;
            if (!transaction.docChanged) continue;
            docText = transaction.annotation(syncedSourceText) ?? undefined;
            break;
          }
          if (docText === undefined) docText = update.state.doc.toString();
          text.value = docText;
        }

        if (!(
          update.docChanged ||
          update.selectionSet ||
          focusChanged ||
          lintChanged ||
          referencesChanged ||
          renameChanged ||
          forced ||
          refresh
        )) {
          return;
        }

        pendingUpdate = update;
        if (docText !== undefined) pendingDocText = docText;
        pendingWidthChanged ||= widthChanged;
        pendingForced ||= forced;
        pendingDocChanged ||= update.docChanged;
        pendingFocusChanged ||= focusChanged;
        pendingLintChanged ||= lintChanged;
        pendingGeometryChanged ||= update.geometryChanged;

        if (pendingScheduled) return;
        pendingScheduled = true;

        queueMicrotask(() => {
          pendingScheduled = false;
          const pending = takePending();
          const latest = pending.update;
          if (!latest) return;

          let result: DecorateResult;
          try {
            result = decorate({
              fileId,
              spaceId,
              path,
              prelude: prelude.value,
              locked,
              update: latest,
              updateInWidget: false,
              widthChanged: pending.widthChanged,
              forced: pending.forced,
              docChanged: pending.docChanged,
              focusChanged: pending.focusChanged,
              lintChanged: pending.lintChanged,
              geometryChanged: pending.geometryChanged,
              measuredWidth: lastContentWidth,
              typstState,
              renderer: options.renderer,
              splitLines: options.splitLines,
              revision: options.revision,
              onRequests: options.onRequests,
              onPanic: options.onPanic,
              onCompile: options.onCompile,
              onExternalLink: options.onExternalLink,
              onNavigate: options.onNavigate,
              onNavigatePlugin: options.onNavigatePlugin,
              onAnchor: options.onAnchor,
              documentStyle: options.documentStyle,
              notebook: options.notebook,
              renderFrames,
              cache,
              docText: pending.docText,
            });
          } catch (error) {
            console.error("[typst] decorate panicked:", error);
            options.onPanic?.(fileId);

            return;
          }

          if (!result) return;

          if (result !== lastDispatched) {
            const stateEffects: StateEffect<unknown>[] = [
              typstStateEffect.of({ decorations: result.decorations }),
            ];
            if (!lastSourceStyles || !sameSourceStyles(result.sourceStyles, lastSourceStyles)) {
              const hadStyles = lastSourceStyles !== undefined;
              const hasStyles = result.sourceStyles.length > 0;
              lastSourceStyles = result.sourceStyles;
              if (options.onSourceStyles) {
                options.onSourceStyles(result.sourceStyles, latest.state.doc.toString());
              } else if (hadStyles || hasStyles) {
                sourceStyleDecorations = buildSourceStyleDecorations(result.sourceStyles);
                stateEffects.push(sourceStyleEffect.of(sourceStyleDecorations));
              }
            }
            if (
              result.tooltips !== lastTooltips ||
              result.equationRanges !== lastEquationRanges ||
              result.tooltipFocus !== lastTooltipFocus
            ) {
              stateEffects.push(
                tooltipsStateEffect.of({
                  tooltips: result.tooltips,
                  ranges: result.equationRanges,
                  focus: result.tooltipFocus,
                }),
              );
              lastTooltips = result.tooltips;
              lastEquationRanges = result.equationRanges;
              lastTooltipFocus = result.tooltipFocus;
            }
            latest.view.dispatch({ effects: stateEffects });
            lastDispatched = result;
          }

          if (!result.measured) remeasureActive(latest, result);
        });
      },
      destroy() {
        clearTimeout(resizeTimer);
        if (typeof window !== "undefined") {
          window.removeEventListener("pointerdown", onPointerDown, true);
          window.removeEventListener("pointerup", onPointerUp, true);
          window.removeEventListener("pointercancel", onPointerUp, true);
          window.removeEventListener("blur", onPointerUp);
        }
      },
    };
  });

let installedHtmlStyles = "";

export function installTypstHtmlStyles(styles: string | null | undefined): void {
  if (!styles || styles === installedHtmlStyles) return;
  installedHtmlStyles = styles;

  let style = document.querySelector<HTMLStyleElement>("style[data-typst-html]");
  if (!style) {
    style = document.createElement("style");
    style.dataset.typstHtml = "";
    document.head.append(style);
  }
  style.textContent = styles;
}

function dispatchDiagnostics(
  typstDiagnostics: TypstDiagnostic[],
  state: EditorState,
  view: EditorView,
) {
  const next = mergeTypstDiagnostics(state, typstDiagnostics);
  const current: Diagnostic[] = [];
  forEachDiagnostic(state, (diagnostic, from, to) => current.push({ ...diagnostic, from, to }));

  if (sameLints(current, next)) return;

  view.dispatch(setDiagnostics(state, next));
}
