import type { Diagnostic } from "@codemirror/lint";
import type { ChangeDesc, EditorState, Range as StateRange } from "@codemirror/state";
import type { FileId, SvgRangedFrame, TypstState } from "@typbase/engine";

import { Decoration } from "@codemirror/view";
import { EditorView, WidgetType } from "@codemirror/view";
import { parsePageHref } from "@typbase/typing";
import { LRUCache } from "lru-cache";

import type { HtmlItemFrame, HtmlTextSegment, RenderedFrame } from "./types";

import { caretGlideEffect } from "./caret";
import { hasReferencesInRange } from "./references";
import { hasRenameInRange } from "./rename";
import { sanitizeTypstHtml } from "./sanitize";
import { isHtmlFrame, isSvgFrame } from "./types";

/** SVG frame containers, per editor view. A view owns its widgets and clicks. */
const viewContainerCaches = new WeakMap<EditorView, LRUCache<string, HTMLElement>>();

function containerCacheFor(view: EditorView): LRUCache<string, HTMLElement> {
  let cache = viewContainerCaches.get(view);

  if (!cache) {
    cache = new LRUCache({ max: 32 });
    viewContainerCaches.set(view, cache);
  }

  return cache;
}

const FRAME_MARKUP_MAX_BYTES = 16 * 1024 * 1024;
const FRAME_MARKUP_MAX_ENTRIES = 2048;
const markupBytes = (markup: string) => Math.max(1, markup.length * 2);

/**
 * Frame markup by content hash. A compile sends these hashes to the engine, so
 * frames that did not change come back empty instead of repeating their SVG.
 */
const frameSvgCache = new LRUCache<number, string>({
  max: FRAME_MARKUP_MAX_ENTRIES,
  maxSize: FRAME_MARKUP_MAX_BYTES,
  sizeCalculation: markupBytes,
});

/** Sanitized HTML by item hash. */
const frameHtmlCache = new LRUCache<number, string>({
  max: FRAME_MARKUP_MAX_ENTRIES,
  maxSize: FRAME_MARKUP_MAX_BYTES,
  sizeCalculation: markupBytes,
});

/**
 * Measured HTML item heights by `hash:width`. HTML reflows with the pane, so
 * the width is part of the key.
 */
const frameHeightCache = new LRUCache<string, number>({ max: 1024 });

const SVG_NS = "http://www.w3.org/2000/svg";

let sharedDefs: SVGDefsElement | undefined;
let sharedDefsMarkup = "";

/** Hashes of frames the client can supply to a compile. */
export function knownFrameHashes(): number[] {
  return [...frameSvgCache.keys()];
}

/** Hashes of HTML items the client can supply to a compile. */
export function knownHtmlHashes(): number[] {
  return [...frameHtmlCache.keys()];
}

/**
 * Fills in frames the engine reused. A frame comes back with empty `svg` only
 * when its hash was passed to [`knownFrameHashes`], so every empty frame has an
 * entry here.
 */
export function hydrateFrameSvgs(frames: SvgRangedFrame[]): void {
  // Fill reused frames first. Caching a new frame can evict an entry the same
  // compile reused, so every lookup happens before any insert.
  for (const frame of frames) {
    if (!frame.render.svg) {
      frame.render.svg = frameSvgCache.get(frame.render.hash) ?? "";
    }
  }

  for (const frame of frames) {
    if (frame.render.svg) frameSvgCache.set(frame.render.hash, frame.render.svg);
  }
}

/** Fills in HTML items the engine reused. */
export function hydrateHtmlFrames(frames: HtmlItemFrame[]): void {
  for (const frame of frames) {
    if (!frame.render.html) {
      frame.render.html = frameHtmlCache.get(frame.render.hash) ?? "";
      continue;
    }

    frame.render.html = sanitizeTypstHtml(frame.render.html);
    frameHtmlCache.set(frame.render.hash, frame.render.html);
  }
}

/** Sanitized markup for one frame, reusing the compile cache when possible. */
export function htmlForFrame(frame: HtmlItemFrame): string {
  const cached = frameHtmlCache.get(frame.render.hash);
  if (cached !== undefined) return cached;

  const html = sanitizeTypstHtml(frame.render.html);
  frameHtmlCache.set(frame.render.hash, html);

  return html;
}

/**
 * Places the glyph and gradient definitions a frame set references.
 */
export function installSharedDefs(defs: string | null | undefined): void {
  // A compile that needed no definitions leaves whatever is already there. Ids
  // are content hashes, so a stale block still answers a reference correctly.
  if (!defs) return;

  if (sharedDefs?.isConnected && defs === sharedDefsMarkup) return;

  if (!sharedDefs || !sharedDefs.isConnected) {
    // An `<svg>` wrapper sized to nothing, with a real `<defs>` inside, so the
    // installed markup is the same shape the exporter writes into a frame.
    const host = document.createElementNS(SVG_NS, "svg");
    host.setAttribute("width", "0");
    host.setAttribute("height", "0");
    host.setAttribute("aria-hidden", "true");
    host.style.position = "absolute";

    sharedDefs = document.createElementNS(SVG_NS, "defs");
    host.append(sharedDefs);
    document.body.append(host);
  }

  // The engine hands over the *contents* of its defs blocks, so the elements go
  // in directly. A `<symbol>` never paints, so an unstyled host is enough and
  // nothing here can affect layout.
  sharedDefs.innerHTML = "";
  sharedDefs.innerHTML = defs;
  sharedDefsMarkup = defs;
}

/**
 * Opens an external link for the host. Browsers get a new tab. The app passes
 * its `openExternal`, which hands the URL to the system browser in Tauri
 * (a webview has no tab strip, so `window.open` is dropped there).
 *
 * The opener owns any confirmation. Browsers have their own tab strip, but a
 * host that wants to ask first (the app's modal) does so before opening.
 */
export type ExternalLinkOpener = (url: string) => void;

const openInNewTab: ExternalLinkOpener = (url) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

/**
 * The compiled size of an SVG frame, from the markup's viewBox. The viewBox
 * is the page width the engine laid out at (pt), and the app renders one
 * Typst point per CSS pixel, so the numbers map to px directly.
 *
 * `frame.render.width` is the chunk's bounding-box width, which does not
 * change with the pane for fixed-size blocks (images, boxes). The viewBox
 * width is the correct resize key and the size to pin: a render laid out
 * for a wider pane must keep its size, not be stretched by CSS while a
 * resize is in flight.
 */
export function frameSize(frame: SvgRangedFrame): { width: number; height: number } {
  const match = frame.render.svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);

  return {
    width: match ? Number(match[1]) : frame.render.width,
    height: match ? Number(match[2]) : frame.render.height,
  };
}

/**
 * The compiled size of a fallback `html.frame`, from the SVG viewBox.
 */
export function htmlFrameSize(frame: HtmlItemFrame): { width: number; height: number } | null {
  if (frame.render.kind !== "frame") return null;

  const match = frame.render.html.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);

  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

/** Height of a rendered frame, measured for HTML and read from the box for SVG. */
export function frameHeight(frame: RenderedFrame, width = 0, path = ""): number {
  if (isSvgFrame(frame)) return frameSize(frame).height;

  const hash = String(frame.render.hash);
  const exact = frameHeightCache.get(`${hash}:${Math.round(width)}`);
  if (exact !== undefined) return exact;

  const measured = frameHeightCache.get(hash);
  if (measured !== undefined) return measured;

  if (path) {
    const byRange = rangeHeightCache.get(path)?.get(frame.range.start);
    if (byRange !== undefined) return byRange;
  }

  const size = htmlFrameSize(frame);
  if (size) return size.height;

  return 0;
}

export function rememberFrameHeight(
  hash: number,
  width: number,
  height: number,
  path?: string,
  from?: number,
): void {
  if (!Number.isFinite(height) || height <= 0) return;
  frameHeightCache.set(`${hash}:${Math.round(width)}`, height);
  frameHeightCache.set(String(hash), height);

  if (path && from !== undefined) {
    let ranges = rangeHeightCache.get(path);
    if (!ranges) {
      ranges = new Map();
      rangeHeightCache.set(path, ranges);
    }
    ranges.set(from, height);
  }
}

/** Shift range heights through a document change so they follow their blocks. */
export function shiftFrameHeights(path: string, changes: ChangeDesc): void {
  const ranges = rangeHeightCache.get(path);
  if (!ranges?.size) return;

  const shifted = new Map<number, number>();
  for (const [from, height] of ranges) {
    shifted.set(changes.mapPos(from, -1), height);
  }
  rangeHeightCache.set(path, shifted);
}

/** Drop heights for blocks that no longer exist in the new frame set. */
export function pruneFrameHeights(path: string, starts: readonly number[]): void {
  const ranges = rangeHeightCache.get(path);
  if (!ranges?.size) return;

  const live = new Set(starts);
  for (const from of ranges.keys()) {
    if (!live.has(from)) ranges.delete(from);
  }

  if (!ranges.size) rangeHeightCache.delete(path);
}

const rangeHeightCache = new LRUCache<string, Map<number, number>>({ max: 16 });

/** Drops module-level rendered markup caches when the workspace changes. */
export function clearFrameCaches(): void {
  frameSvgCache.clear();
  frameHtmlCache.clear();
  frameHeightCache.clear();
  rangeHeightCache.clear();
}

/**
 * Pins a container's SVG to the compiled frame size (via CSS variables). The
 * container keeps max-width: 100% so it never exceeds the line. An explicit
 * container width would make CodeMirror's flex layout grow the content width
 * forever (resize -> wider widget -> wider content). The pinned SVG overflows
 * the clamped container while the pane is narrower than the compiled width.
 * The scroller clips it, so the render stays its size instead of scaling.
 */
export function syncFrameContainer(container: HTMLElement, frame: SvgRangedFrame): void {
  const size = frameSize(frame);
  const sizeKey = `${Math.round(size.width)}x${Math.round(size.height)}`;

  container.dataset.frameFrom = String(frame.range.start);
  container.dataset.frameTo = String(frame.range.end);

  if (container.dataset.renderSize === sizeKey) return;

  container.dataset.renderSize = sizeKey;
  container.style.setProperty("--render-w", size.width + "px");
  container.style.setProperty("--render-h", size.height + "px");
  container.style.height = size.height + "px";
  container.setHTMLUnsafe(frame.render.svg);
}

/** Marks the exact text a CodeMirror diagnostic covers. */
function paintHtmlLints(
  container: HTMLElement,
  frame: HtmlItemFrame,
  lints: readonly Diagnostic[],
): void {
  if (!lints.length) return;

  for (const element of container.querySelectorAll<HTMLElement>("[data-tb-seg]")) {
    const id = Number(element.getAttribute("data-tb-seg"));
    const segment = frame.render.segments.find((candidate) => candidate.segment === id);
    if (!segment) continue;

    const hits = lints.filter(
      (lint) => lint.to > segment.range.start && lint.from < segment.range.end,
    );
    if (!hits.length) continue;

    if (!segment.exact) {
      // A math or generated node has no character-for-character mapping back
      // to source, so the whole node is the smallest honest target.
      const severity = worstSeverity(hits);
      const message = hits[0]?.message ?? "";
      element.classList.add("typst-html-lint", `typst-html-lint--${severity}`);
      element.dataset.lintMessage = message;
      element.setAttribute("aria-label", message);
      continue;
    }

    const text = element.textContent ?? "";
    const length = segment.range.end - segment.range.start;

    if (length === 0 || text.length !== length || element.childElementCount > 0) {
      const severity = worstSeverity(hits);
      const message = hits[0]?.message ?? "";
      element.classList.add("typst-html-lint", `typst-html-lint--${severity}`);
      element.dataset.lintMessage = message;
      element.setAttribute("aria-label", message);
      continue;
    }

    const intervals = hits
      .map((lint) => ({
        from: Math.max(0, lint.from - segment.range.start),
        to: Math.min(length, lint.to - segment.range.start),
        severity: lint.severity,
        message: lint.message,
      }))
      .filter((interval) => interval.to > interval.from)
      .sort((left, right) => left.from - right.from || right.to - left.to);

    if (!intervals.length) continue;

    const merged: typeof intervals = [];
    for (const interval of intervals) {
      const last = merged.at(-1);
      if (last && interval.from <= last.to) {
        last.to = Math.max(last.to, interval.to);
        if (severityRank(interval.severity) > severityRank(last.severity)) {
          last.severity = interval.severity;
          last.message = interval.message;
        }
        continue;
      }
      merged.push({ ...interval });
    }

    if (merged.length === 1 && merged[0]!.from === 0 && merged[0]!.to === length) {
      element.classList.add("typst-html-lint", `typst-html-lint--${merged[0]!.severity}`);
      element.dataset.lintMessage = merged[0]!.message;
      element.setAttribute("aria-label", merged[0]!.message);
      continue;
    }

    const fragment = document.createDocumentFragment();
    let cursor = 0;

    for (const interval of merged) {
      if (interval.from > cursor) {
        fragment.append(text.slice(cursor, interval.from));
      }

      const mark = document.createElement("span");
      mark.className = `typst-html-lint typst-html-lint--${interval.severity}`;
      mark.dataset.lintMessage = interval.message;
      mark.setAttribute("aria-label", interval.message);
      mark.textContent = text.slice(interval.from, interval.to);
      fragment.append(mark);
      cursor = interval.to;
    }

    if (cursor < text.length) fragment.append(text.slice(cursor));
    element.replaceChildren(fragment);
  }
}

function severityRank(severity: Diagnostic["severity"]): number {
  if (severity === "error") return 3;
  if (severity === "warning") return 2;
  return 1;
}

function worstSeverity(hits: readonly Diagnostic[]): string {
  const severity = hits.reduce(
    (worst, lint) => (severityRank(lint.severity) > severityRank(worst) ? lint.severity : worst),
    "info" as Diagnostic["severity"],
  );

  return severity === "hint" ? "info" : severity;
}

/**
 * Pins a fallback frame to the size it compiled at.
 */
function syncHtmlFrameSize(container: HTMLElement, frame: HtmlItemFrame): void {
  const size = htmlFrameSize(frame);
  if (!size) return;

  container.style.setProperty("--render-w", `${size.width}px`);
  container.style.setProperty("--render-h", `${size.height}px`);
}

/** Inserts one HTML item and records its source range on the container. */
export function syncHtmlContainer(container: HTMLElement, frame: HtmlItemFrame): void {
  container.dataset.frameFrom = String(frame.range.start);
  container.dataset.frameTo = String(frame.range.end);

  const key = String(frame.render.hash);
  if (container.dataset.htmlHash === key) {
    syncHtmlFrameSize(container, frame);
    return;
  }

  container.dataset.htmlHash = key;
  container.classList.toggle("typst-html--frame", frame.render.kind === "frame");
  container.innerHTML = htmlForFrame(frame);
  syncHtmlFrameSize(container, frame);
}

/** Fresh frame container for widgets that manage their own DOM (notebook outputs). */
export function createFrameContainer(frame: SvgRangedFrame): HTMLElement {
  const container = document.createElement("div");

  container.dataset.hash = frame.render.hash.toString();
  container.classList.add("typst-render");
  syncFrameContainer(container, frame);

  return container;
}

/** A shared observer so one HTML item changing height remeasures the editor. */
const resizeObserver =
  typeof ResizeObserver === "undefined"
    ? undefined
    : new ResizeObserver((entries) => {
        const views = new Set<EditorView>();
        for (const entry of entries) {
          const view = observedViews.get(entry.target);
          if (!view) continue;

          const width = entry.target.clientWidth;
          if (width > 0) {
            const hash = Number((entry.target as HTMLElement).dataset.hash);
            if (Number.isFinite(hash)) {
              const container = entry.target as HTMLElement;
              const from = Number(container.dataset.frameFrom);
              rememberFrameHeight(
                hash,
                width,
                container.getBoundingClientRect().height,
                container.dataset.typstPath,
                Number.isFinite(from) ? from : undefined,
              );
            }
          }
          views.add(view);
        }
        for (const view of views) view.requestMeasure();
      });

const observedViews = new WeakMap<Element, EditorView>();

function observeHtmlContainer(container: HTMLElement, view: EditorView): void {
  observedViews.set(container, view);
  resizeObserver?.observe(container);
}

function unobserveHtmlContainer(container: HTMLElement): void {
  observedViews.delete(container);
  resizeObserver?.unobserve(container);
}

/**
 * Source position for a click on the non-text part of an HTML item. Pick the
 * nearest visual line, then its right edge when the click is past the text and
 * its left edge when it is before it. This keeps a click in the empty space
 * after a block at the end of the source line instead of the start.
 */
function htmlBackgroundPosition(
  container: HTMLElement,
  segments: Map<number, HtmlTextSegment>,
  x: number,
  y: number,
): number | null {
  const boxes = [...container.querySelectorAll<HTMLElement>("[data-tb-seg]")]
    .map((element) => {
      const segment = segments.get(Number(element.getAttribute("data-tb-seg")));
      const rect = element.getBoundingClientRect();
      return segment && rect.width > 0 && rect.height > 0 ? { segment, rect } : null;
    })
    .filter((box): box is { segment: HtmlTextSegment; rect: DOMRect } => box !== null);

  if (!boxes.length) return null;

  const verticalDistance = (rect: DOMRect) =>
    y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
  const closest = Math.min(...boxes.map(({ rect }) => verticalDistance(rect)));
  const row = boxes.filter(({ rect }) => verticalDistance(rect) <= closest + 1);
  const left = Math.min(...row.map(({ rect }) => rect.left));
  const right = Math.max(...row.map(({ rect }) => rect.right));

  if (x > right) return Math.max(...row.map(({ segment }) => segment.range.end));
  if (x < left) return Math.min(...row.map(({ segment }) => segment.range.start));

  let best = row[0]!;
  for (const box of row) {
    if (Math.abs(x - box.rect.left) < Math.abs(x - best.rect.left)) best = box;
  }

  return x <= best.rect.left + best.rect.width / 2
    ? best.segment.range.start
    : best.segment.range.end;
}

export interface FrameInteractionState {
  frame: RenderedFrame;
  fileId: FileId;
  typstState: TypstState;
  openExternal?: ExternalLinkOpener;
  onNavigate?: (pageId: string, anchor?: string) => void;
  onNavigatePlugin?: (instanceId: string) => void;
  onAnchor?: (anchor: string) => void;
}

const containerInteractions = new WeakMap<HTMLElement, FrameInteractionState>();

function htmlSegments(frame: HtmlItemFrame): Map<number, HtmlTextSegment> {
  const segments = new Map<number, HtmlTextSegment>();
  for (const segment of frame.render.segments) {
    segments.set(segment.segment, segment);
  }

  return segments;
}

const DRAG_HIGHLIGHT_NAME = "typst-frame-drag";
const DRAG_MARK_CLASS = "typst-html-drag-mark";
const DRAG_THRESHOLD_PX = 3;
const dragHighlightRegistry =
  typeof CSS === "undefined"
    ? null
    : ((CSS as unknown as { highlights?: Map<string, unknown> }).highlights ?? null);
const DragHighlightCtor =
  typeof Highlight === "undefined"
    ? null
    : (Highlight as unknown as new (...ranges: Range[]) => unknown);

function hasNestedDragSegment(element: HTMLElement, from: number, to: number): boolean {
  for (const child of element.querySelectorAll<HTMLElement>("[data-tb-seg]")) {
    const childFrom = Number(child.dataset.tbFrom);
    const childTo = Number(child.dataset.tbTo);
    if (!Number.isFinite(childFrom) || !Number.isFinite(childTo)) continue;
    if (childTo > from && childFrom < to) return true;
  }

  return false;
}

function dragSegmentRange(
  element: HTMLElement,
  segmentFrom: number,
  segmentTo: number,
  from: number,
  to: number,
): Range | null {
  const node = element.firstChild;
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;

  const text = node.textContent ?? "";
  const start = Math.max(0, from - segmentFrom);
  const end = Math.min(segmentTo - segmentFrom, text.length, to - segmentFrom);
  if (end <= start) return null;

  const range = element.ownerDocument.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  return range;
}

function createFrameDragHighlighter(): {
  paint: (view: EditorView, anchor: number, head: number) => void;
  clear: () => void;
} {
  const marked = new Set<HTMLElement>();

  const clear = () => {
    dragHighlightRegistry?.delete(DRAG_HIGHLIGHT_NAME);
    for (const element of marked) element.classList.remove(DRAG_MARK_CLASS);
    marked.clear();
  };

  const paint = (view: EditorView, anchor: number, head: number) => {
    clear();

    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);
    if (to <= from) return;

    const ranges: Range[] = [];
    for (const container of view.dom.querySelectorAll<HTMLElement>(".typst-render.typst-html")) {
      for (const element of container.querySelectorAll<HTMLElement>("[data-tb-seg]")) {
        const segmentFrom = Number(element.dataset.tbFrom);
        const segmentTo = Number(element.dataset.tbTo);
        if (
          !Number.isFinite(segmentFrom) ||
          !Number.isFinite(segmentTo) ||
          segmentTo <= from ||
          segmentFrom >= to
        ) {
          continue;
        }

        const exact = element.dataset.tbExact === "true";
        if (!exact && hasNestedDragSegment(element, from, to)) continue;

        const range = exact ? dragSegmentRange(element, segmentFrom, segmentTo, from, to) : null;
        if (range && DragHighlightCtor && dragHighlightRegistry) {
          ranges.push(range);
          continue;
        }

        element.classList.add(DRAG_MARK_CLASS);
        marked.add(element);
      }
    }

    if (ranges.length && DragHighlightCtor && dragHighlightRegistry) {
      dragHighlightRegistry.set(DRAG_HIGHLIGHT_NAME, new DragHighlightCtor(...ranges));
    }
  };

  return { paint, clear };
}

function sourcePositionAtPoint(view: EditorView, x: number, y: number): number {
  const doc = view.dom.ownerDocument;
  const hit = doc.elementFromPoint(x, y);
  const frameEl = hit?.closest?.(".typst-render") as HTMLElement | null;
  if (frameEl && view.dom.contains(frameEl)) {
    const interaction = containerInteractions.get(frameEl);
    if (interaction) return framePositionAt(frameEl, interaction, x, y, hit);
  }

  const contentRect = view.contentDOM.getBoundingClientRect();
  const scrollerRect = view.scrollDOM.getBoundingClientRect();
  const clampedX = Math.min(Math.max(x, contentRect.left + 1), contentRect.right - 1);
  const clampedY = Math.min(Math.max(y, scrollerRect.top + 1), scrollerRect.bottom - 1);
  return view.posAtCoords({ x: clampedX, y: clampedY }, false);
}

/** Pointer handling shared by inline widgets and notebook outputs. */
export function attachFrameInteractions(
  container: HTMLElement,
  view: EditorView,
  state: FrameInteractionState,
): void {
  const selectRange = (anchor: number, head: number) => {
    view.focus();
    view.dispatch({
      selection: { anchor, head },
      effects: caretGlideEffect.of(null),
    });
  };

  const handleLinkClick = (event: MouseEvent): boolean => {
    const target = event.target as Element | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor || event.altKey) return false;

    event.preventDefault();
    const openExternal = state.openExternal ?? openInNewTab;
    const href = anchor.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      const fragment = href.slice(1);
      if (fragment) state.onAnchor?.(fragment);
      return true;
    }
    const page = parsePageHref(href);
    if (page) {
      state.onNavigate?.(page.pageId, page.anchor);
      return true;
    }
    if (href.startsWith("typbase://plugin/")) {
      const instanceId = href.slice("typbase://plugin/".length);
      if (instanceId) state.onNavigatePlugin?.(instanceId);
      return true;
    }
    if (href.startsWith("typbase://")) return true;

    openExternal(href);
    return true;
  };

  let suppressClick = false;
  let cancelGesture: (() => void) | null = null;

  const positionAt = (x: number, y: number, target: Element | null): number =>
    framePositionAt(container, state, x, y, target);

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    suppressClick = false;

    const target = event.target as Element | null;
    const anchor = target?.closest?.("a[href]");
    if (anchor && !event.altKey) return;

    event.preventDefault();
    cancelGesture?.();

    const startX = event.clientX;
    const startY = event.clientY;
    const anchorPosition = positionAt(startX, startY, target);
    const pointerId = event.pointerId;
    const highlighter = createFrameDragHighlighter();
    let moved = false;
    let cleaned = false;

    const detach = () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      window.removeEventListener("blur", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      try {
        if (container.hasPointerCapture?.(pointerId)) container.releasePointerCapture(pointerId);
      } catch {
        // The container can be removed by a compile while the pointer is down.
      }
      if (cancelGesture === cancel) cancelGesture = null;
    };

    const cancel = () => {
      if (cleaned) return;
      cleaned = true;
      detach();
      highlighter.clear();
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (cleaned || moveEvent.pointerId !== pointerId) return;
      if (!moved) {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
        moved = true;
      }

      moveEvent.preventDefault();
      const head = sourcePositionAtPoint(view, moveEvent.clientX, moveEvent.clientY);
      highlighter.paint(view, anchorPosition, head);
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      if (cleaned || upEvent.pointerId !== pointerId) return;
      cleaned = true;
      detach();
      highlighter.clear();
      suppressClick = true;

      if (!moved) {
        selectRange(anchorPosition, anchorPosition);
        return;
      }

      const head = sourcePositionAtPoint(view, upEvent.clientX, upEvent.clientY);
      selectRange(anchorPosition, head);
    };

    const onPointerCancel = (cancelEvent: Event) => {
      if (
        cancelEvent.type === "pointercancel" &&
        (cancelEvent as PointerEvent).pointerId !== pointerId
      ) {
        return;
      }
      suppressClick = true;
      cancel();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      suppressClick = true;
      cancel();
    };

    cancelGesture = cancel;
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    window.addEventListener("blur", onPointerCancel);
    window.addEventListener("keydown", onKeyDown, true);
    try {
      container.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic pointer events have no active pointer to capture.
    }
  };

  const onClick = (event: MouseEvent) => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      return;
    }
    if (handleLinkClick(event)) return;

    event.preventDefault();

    const target = event.target as Element | null;
    const position = positionAt(event.clientX, event.clientY, target);
    selectRange(position, position);
  };

  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("click", onClick);
}

function framePositionAt(
  container: HTMLElement,
  state: FrameInteractionState,
  x: number,
  y: number,
  target: Element | null,
): number {
  const { frame } = state;

  if (isHtmlFrame(frame)) {
    const segments = htmlSegments(frame);
    let segmentEl = target?.closest?.("[data-tb-seg]") as HTMLElement | null;
    if (!segmentEl || !container.contains(segmentEl)) {
      const hit = container.ownerDocument.elementFromPoint(x, y);
      const candidate = hit?.closest?.("[data-tb-seg]") as HTMLElement | null;
      segmentEl = candidate && container.contains(candidate) ? candidate : null;
    }

    const segment = segmentEl
      ? segments.get(Number(segmentEl.getAttribute("data-tb-seg")))
      : undefined;

    if (segment && segmentEl) {
      const caret = caretOffsetWithin(segmentEl, x, y);
      if (caret !== null) {
        return segment.exact
          ? Math.min(segment.range.start + caret, segment.range.end)
          : segment.range.start;
      }
      return segment.range.start;
    }

    return htmlBackgroundPosition(container, segments, x, y) ?? frame.range.end;
  }

  const { top, left } = container.getBoundingClientRect();

  // App pt == screen px, so the click lands in document points as is.
  const fx = x - left;
  const fy = y - top + frame.render.yOffset;

  const jump = (() => {
    try {
      return state.typstState.jumpPaged(state.fileId, fx, fy);
    } catch (error) {
      console.error("[typst] jump panicked:", error);

      return undefined;
    }
  })();

  return jump ? jump.position : frame.range.end;
}

/**
 * UTF-16 offset from the start of `element` to the caret at a point.
 *
 * `caretPositionFromPoint` is the standard API. Browsers without it get a text
 * hit test: walk the element's text nodes, measure one character at a time,
 * and take the nearest position. The fallback only runs on click, never during
 * a compile or scroll.
 */
export function caretOffsetWithin(element: HTMLElement, x: number, y: number): number | null {
  const doc = element.ownerDocument;
  let node: Node | null = null;
  let offset = 0;

  const caret = doc.caretPositionFromPoint?.(x, y);
  if (caret) {
    node = caret.offsetNode;
    offset = caret.offset;
  } else {
    const hit = nearestTextPosition(element, x, y);
    if (!hit) return null;
    node = hit.node;
    offset = hit.offset;
  }

  if (!node || !element.contains(node)) return null;

  const range = doc.createRange();
  range.setStart(element, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

function nearestTextPosition(
  element: HTMLElement,
  x: number,
  y: number,
): { node: Text; offset: number } | null {
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let best: { node: Text; offset: number; distance: number } | null = null;

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const text = current.textContent ?? "";
    if (!text.trim()) continue;

    const node = current as Text;
    for (let index = 0; index < text.length; index++) {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
      const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
      const distance = dx * dx + dy * dy;
      const offset = x < rect.left + rect.width / 2 ? index : index + 1;

      if (!best || distance < best.distance) {
        best = { node, offset, distance };
      }

      if (distance === 0) return { node, offset };
    }
  }

  return best ? { node: best.node, offset: best.offset } : null;
}

let tooltipPointerDown = false;
if (typeof document !== "undefined") {
  const releaseTooltipPointer = () => {
    tooltipPointerDown = false;
  };

  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      tooltipPointerDown = target instanceof Element && target.closest(".cm-tooltip") !== null;
    },
    true,
  );
  document.addEventListener("pointerup", releaseTooltipPointer, true);
  document.addEventListener("pointercancel", releaseTooltipPointer, true);
  window.addEventListener("blur", releaseTooltipPointer);
}

export function tooltipInteractionActive(): boolean {
  if (tooltipPointerDown) return true;

  if (typeof document === "undefined") return false;

  const active = document.activeElement;
  const selection = document.getSelection();
  const anchor = selection?.anchorNode;
  const focus = selection?.focusNode;

  for (const tooltip of document.querySelectorAll<HTMLElement>(".cm-tooltip")) {
    if (
      tooltip.matches(":hover") ||
      (active !== null && tooltip.contains(active)) ||
      (anchor !== null && anchor !== undefined && tooltip.contains(anchor)) ||
      (focus !== null && focus !== undefined && tooltip.contains(focus))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * True when the selection does not touch `start..end`, so the frame can render
 * as a widget instead of showing source. Shared by the inline WYSIWYG pass and
 * the notebook markup cells.
 */
export function frameIsInactive(
  view: EditorView,
  state: EditorState,
  start: number,
  end: number,
  ignoreFocus = false,
): boolean {
  if (hasReferencesInRange(state, start, end) || hasRenameInRange(state, start, end)) return false;
  if (!view.hasFocus && !ignoreFocus) return true;

  return state.selection.ranges.every(
    (range) =>
      (range.from < start || range.from > end) &&
      (range.to < start || range.to > end) &&
      (start < range.from || start > range.to) &&
      (end < range.from || end > range.to),
  );
}

/**
 * Line decorations that stand in for a frame while the cursor is inside it:
 * the source stays visible with the frame's height reserved, so the pane does
 * not jump between render and source. Matches the inline WYSIWYG behavior.
 *
 * `lineHeights` has measured source heights from the remeasure pass. `null`
 * means the caller is the first pass and no source line is mounted yet, so
 * don't read layout boxes that still describe the widget.
 */
export function frameActiveDecorations(
  view: EditorView,
  state: EditorState,
  frame: RenderedFrame,
  lineHeights?: Map<number, number> | null,
  contentWidth = 0,
  path = "",
): StateRange<Decoration>[] {
  const decorations: StateRange<Decoration>[] = [];
  let lineHeight = 0;

  const textTop = isSvgFrame(frame)
    ? Number.isFinite(frame.render.textTop)
      ? Math.max(0, frame.render.textTop)
      : 0
    : 0;
  const height = frameHeightOf(frame, contentWidth, path);

  const { number: startLine } = state.doc.lineAt(frame.range.start);
  const { number: endLine } = state.doc.lineAt(frame.range.end);

  for (let currentLine = startLine; currentLine <= endLine; currentLine++) {
    const line = state.doc.line(currentLine);
    let style = "";
    if (currentLine == startLine) {
      style += "border-top-left-radius:0.25rem;border-top-right-radius:0.25rem;";
      if (textTop > 0) style += `box-sizing:border-box;padding-top:${textTop}px;`;
    }

    if (currentLine == endLine) {
      style += `border-bottom-left-radius:0.25rem;border-bottom-right-radius:0.25rem;min-height:${Math.max(0, height - lineHeight)}px`;
    } else {
      lineHeight +=
        lineHeights === null
          ? 0
          : (lineHeights?.get(line.from) ?? view.lineBlockAt(line.from).height);
    }

    decorations.push(
      Decoration.line({
        class: "cm-activeLine",
        attributes: { style },
      }).range(line.from),
    );
  }

  return decorations;
}

function frameHeightOf(frame: RenderedFrame, width: number, path = ""): number {
  if (isSvgFrame(frame)) return frame.render.height;
  return frameHeight(frame, width, path);
}

function sameLintList(left: readonly Diagnostic[], right: readonly Diagnostic[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (lint, index) =>
        lint.from === right[index]?.from &&
        lint.to === right[index]?.to &&
        lint.severity === right[index]?.severity &&
        lint.message === right[index]?.message,
    )
  );
}

function sameRelativeLints(
  left: readonly Diagnostic[],
  leftStart: number,
  right: readonly Diagnostic[],
  rightStart: number,
): boolean {
  return (
    left.length === right.length &&
    left.every((lint, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        lint.from - leftStart === other.from - rightStart &&
        lint.to - leftStart === other.to - rightStart &&
        lint.severity === other.severity &&
        lint.message === other.message
      );
    })
  );
}

function normalizeFrameLints(
  frame: RenderedFrame,
  lints: readonly Diagnostic[],
): readonly Diagnostic[] {
  if (!lints.length) return [];
  const { start, end } = frame.range;

  return lints.filter((lint) => lint.to > start && lint.from < end);
}

function svgContainerKey(path: string, frame: RenderedFrame, locked: boolean): string {
  return `${path}:${frame.render.hash}:${frame.range.start}:${frame.range.end}:${locked ? 1 : 0}`;
}

export class TypstWidget extends WidgetType {
  private container?: HTMLElement;
  private interaction?: FrameInteractionState;
  private readonly lints: readonly Diagnostic[];
  private readonly size: { width: number; height: number };

  public constructor(
    private readonly view: EditorView,
    private readonly frame: RenderedFrame,
    private readonly locked: boolean,
    private readonly fileId: FileId,
    private readonly typstState: TypstState,
    private readonly openExternal?: ExternalLinkOpener,
    private readonly contentWidth = 0,
    private readonly onNavigate?: (pageId: string, anchor?: string) => void,
    private readonly onNavigatePlugin?: (instanceId: string) => void,
    private readonly documentStyle = true,
    lints: readonly Diagnostic[] = [],
    private readonly path = "",
    private readonly onAnchor?: (anchor: string) => void,
  ) {
    super();

    this.lints = normalizeFrameLints(frame, lints);
    this.size = isHtmlFrame(frame)
      ? { width: 0, height: frameHeight(frame, contentWidth, path) }
      : frameSize(frame);
  }

  public override eq(other: TypstWidget) {
    return (
      other.frame.render.hash === this.frame.render.hash &&
      isHtmlFrame(other.frame) === isHtmlFrame(this.frame) &&
      other.frame.range.start === this.frame.range.start &&
      other.frame.range.end === this.frame.range.end &&
      other.documentStyle === this.documentStyle &&
      other.locked === this.locked &&
      other.path === this.path &&
      other.contentWidth === this.contentWidth &&
      (isHtmlFrame(this.frame)
        ? sameLintList(this.lints, other.lints)
        : other.size.width === this.size.width && other.size.height === this.size.height)
    );
  }

  public override updateDOM(dom: HTMLElement, view: EditorView, from: TypstWidget): boolean {
    if (
      !(from instanceof TypstWidget) ||
      from.frame.render.hash !== this.frame.render.hash ||
      isHtmlFrame(from.frame) !== isHtmlFrame(this.frame) ||
      from.documentStyle !== this.documentStyle ||
      from.locked !== this.locked ||
      from.path !== this.path
    ) {
      return false;
    }

    this.container = dom;
    this.interaction = from.interaction ?? containerInteractions.get(dom);
    if (this.interaction) {
      this.interaction.frame = this.frame;
      this.interaction.fileId = this.fileId;
      this.interaction.typstState = this.typstState;
      this.interaction.openExternal = this.openExternal;
      this.interaction.onNavigate = this.onNavigate;
      this.interaction.onNavigatePlugin = this.onNavigatePlugin;
      this.interaction.onAnchor = this.onAnchor;
      containerInteractions.set(dom, this.interaction);
    }

    if (isHtmlFrame(this.frame)) {
      syncHtmlContainer(dom, this.frame);
      if (
        !sameRelativeLints(from.lints, from.frame.range.start, this.lints, this.frame.range.start)
      ) {
        dom.innerHTML = htmlForFrame(this.frame);
        paintHtmlLints(dom, this.frame, this.lints);
        syncHtmlFrameSize(dom, this.frame);
      }

      return true;
    }

    const cache = containerCacheFor(view);
    const oldKey = svgContainerKey(from.path, from.frame, from.locked);
    if (cache.peek(oldKey) === dom) cache.delete(oldKey);
    cache.set(svgContainerKey(this.path, this.frame, this.locked), dom);
    syncFrameContainer(dom, this.frame);

    return true;
  }

  public toDOM() {
    this.container ??= this.buildContainer();
    return this.container;
  }

  public override get estimatedHeight() {
    if (isHtmlFrame(this.frame)) {
      return frameHeight(this.frame, this.contentWidth, this.path) || 0;
    }

    return this.frame.render.height;
  }

  public override destroy(dom: HTMLElement) {
    if (dom.dataset.htmlHash !== undefined) {
      unobserveHtmlContainer(dom);
    }
  }

  private buildContainer(): HTMLElement {
    const { frame, view, path, locked } = this;

    if (isHtmlFrame(frame)) {
      const container = document.createElement("div");
      container.dataset.hash = frame.render.hash.toString();
      container.classList.add("typst-render", "typst-html");
      container.classList.toggle("typst-html--decorated", this.documentStyle);
      container.dataset.frameKind = frame.render.kind;
      if (path) container.dataset.typstPath = path;

      syncHtmlContainer(container, frame);
      paintHtmlLints(container, frame, this.lints);

      if (!locked) {
        this.interaction = {
          frame,
          fileId: this.fileId,
          typstState: this.typstState,
          openExternal: this.openExternal,
          onNavigate: this.onNavigate,
          onNavigatePlugin: this.onNavigatePlugin,
          onAnchor: this.onAnchor,
        };
        containerInteractions.set(container, this.interaction);
        attachFrameInteractions(container, view, this.interaction);
      }

      observeHtmlContainer(container, view);

      return container;
    }

    const cache = containerCacheFor(view);
    const key = svgContainerKey(path, frame, locked);
    const cached = cache.get(key);

    // A connected node belongs to another mounted widget. Reusing it would move
    // the DOM and keep the other frame's click handlers.
    if (cached && !cached.isConnected) {
      syncFrameContainer(cached, frame);
      if (!locked) {
        const state = containerInteractions.get(cached);
        if (state) {
          state.frame = frame;
          state.fileId = this.fileId;
          state.typstState = this.typstState;
          state.openExternal = this.openExternal;
          state.onNavigate = this.onNavigate;
          state.onNavigatePlugin = this.onNavigatePlugin;
          state.onAnchor = this.onAnchor;
          this.interaction = state;
        }
      }
      return cached;
    }

    const container = document.createElement("div");
    container.dataset.hash = frame.render.hash.toString();
    container.classList.add("typst-render");
    if (!locked) {
      this.interaction = {
        frame,
        fileId: this.fileId,
        typstState: this.typstState,
        openExternal: this.openExternal,
        onNavigate: this.onNavigate,
        onNavigatePlugin: this.onNavigatePlugin,
        onAnchor: this.onAnchor,
      };
      containerInteractions.set(container, this.interaction);
      attachFrameInteractions(container, view, this.interaction);
    }

    cache.set(key, container);
    syncFrameContainer(container, frame);

    return container;
  }
}
