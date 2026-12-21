import type { EditorState, Extension, Range } from "@codemirror/state";
import type { ReplacedFrame } from "@typbase/codemirror";
import type { FrameText } from "@typbase/engine";

import { StateEffect } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { replacedFrames } from "@typbase/codemirror";

import { hasNestedFindSegment } from "./findMarks";
import { mergeRects, prepareFrameText, type PreparedPage } from "./pageFind";

export interface PresencePeer {
  persona: { name: string; color: string };
  cursor: { docId: string; from: number; to: number } | null;
}

export interface PresenceCursorsOptions {
  /** Rendered text index for SVG frames, when the renderer has no DOM segments. */
  getFrameText?: () => FrameText | null;
}

interface PresenceLabel {
  name: string;
  color: string;
  peer: string;
}

interface OverlayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OverlayCaret {
  x: number;
  y: number;
  height: number;
}

interface FramePeerPresence {
  label: PresenceLabel;
  selection: OverlayRect[];
  caret?: OverlayCaret;
}

interface HtmlSegmentBox {
  element: HTMLElement;
  from: number;
  to: number;
  exact: boolean;
}

interface FramePeerCursor {
  peer: string;
  persona: PresencePeer["persona"];
  from: number;
  to: number;
}

export const presenceRefreshEffect = StateEffect.define<void>();

export function refreshPresence(view: EditorView): void {
  view.dispatch({ effects: presenceRefreshEffect.of(undefined) });
}

export function presenceCursors(
  docId: string,
  getPeers: () => Map<string, PresencePeer>,
  options: PresenceCursorsOptions = {},
): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none;
      private readonly overlay: FramePresenceOverlay;

      constructor(view: EditorView) {
        this.decorations = buildPresenceDecorations(view.state, docId, getPeers());
        this.overlay = new FramePresenceOverlay(view, docId, getPeers, options);
        this.overlay.schedule();
      }

      update(update: ViewUpdate) {
        // The typst pass replaces inactive blocks with widgets after a
        // selection or focus change, so the anchors must rebuild with it.
        this.decorations = buildPresenceDecorations(update.state, docId, getPeers());
        this.overlay.schedule();
      }

      destroy() {
        this.overlay.destroy();
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
    },
  );
}

export function buildPresenceDecorations(
  state: EditorState,
  docId: string,
  peers: Map<string, PresencePeer>,
  frames: readonly ReplacedFrame[] = replacedFrames(state),
): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  const sourceCursors = new Map<number, PresenceLabel[]>();
  const orderedFrames = frames.slice().sort((left, right) => left.from - right.from);

  const addSourceCursor = (pos: number, label: PresenceLabel) => {
    const labels = sourceCursors.get(pos) ?? [];
    labels.push(label);
    sourceCursors.set(pos, labels);
  };

  for (const [peer, data] of peers) {
    if (!data.cursor || data.cursor.docId !== docId) continue;
    const { from, to } = data.cursor;
    if (from < 0 || to > state.doc.length || from > to) continue;

    const color = data.persona.color;
    const label = { name: data.persona.name, color, peer };

    if (from === to) {
      // A peer inside a rendered block is drawn by the frame overlay, not by
      // a source widget that the replace decoration would hide.
      if (frameAt(orderedFrames, from)) continue;
      addSourceCursor(from, label);
      continue;
    }

    let sourcePosition = from;
    for (const frame of orderedFrames) {
      if (frame.to <= from) continue;
      if (frame.from >= to) break;

      const overlapStart = Math.max(from, frame.from);
      if (overlapStart > sourcePosition) {
        addSelectionMark(decorations, sourcePosition, overlapStart, peer, label);
      }
      sourcePosition = Math.max(sourcePosition, Math.min(to, frame.to));
    }

    if (sourcePosition < to) {
      addSelectionMark(decorations, sourcePosition, to, peer, label);
    }

    if (!frameAt(orderedFrames, to)) addSourceCursor(to, label);
  }

  for (const [pos, labels] of sourceCursors) {
    decorations.push(
      Decoration.widget({
        widget: new CursorWidget(labels),
        side: 1,
      }).range(pos, pos),
    );
  }

  return Decoration.set(decorations, true);
}

function addSelectionMark(
  decorations: Range<Decoration>[],
  from: number,
  to: number,
  peer: string,
  label: PresenceLabel,
): void {
  decorations.push(
    Decoration.mark({
      class: "typbase-remote-cursor",
      attributes: { style: `--cursor-color: ${label.color}`, "data-peer": peer },
    }).range(from, to),
  );
}

function frameAt(frames: readonly ReplacedFrame[], pos: number): ReplacedFrame | null {
  for (const frame of frames) {
    if (frame.from > pos) break;
    if (pos <= frame.to) return frame;
  }

  return null;
}

class CursorWidget extends WidgetType {
  constructor(private readonly labels: readonly PresenceLabel[]) {
    super();
  }

  override get estimatedHeight() {
    return 0;
  }

  toDOM() {
    const anchor = document.createElement("span");
    anchor.className = "typbase-remote-cursor-anchor";
    anchor.append(buildPresencePoint(this.labels));

    return anchor;
  }

  override coordsAt(dom: HTMLElement) {
    return widgetCaretCoords(dom);
  }

  override eq(other: CursorWidget) {
    return (
      other.labels.length === this.labels.length &&
      other.labels.every(
        (label, index) =>
          label.name === this.labels[index]?.name &&
          label.color === this.labels[index]?.color &&
          label.peer === this.labels[index]?.peer,
      )
    );
  }

  override ignoreEvent() {
    return true;
  }
}

function buildPresencePoint(labels: readonly PresenceLabel[]): HTMLElement {
  const point = document.createElement("span");
  point.className = "typbase-remote-cursor-point";

  labels.forEach((label, index) => {
    const caret = document.createElement("span");
    caret.className = "typbase-remote-cursor-caret";
    caret.style.setProperty("--cursor-color", label.color);
    caret.dataset.peer = label.peer;
    if (index > 0) caret.style.left = `${index * 2}px`;

    const flag = document.createElement("span");
    flag.className = "typbase-remote-cursor-flag";
    flag.style.setProperty("--cursor-color", label.color);
    flag.dataset.peer = label.peer;
    if (index > 0) {
      flag.style.left = `${index * 2}px`;
      flag.style.bottom = `calc(100% + ${index * 1.25}em)`;
    }
    flag.textContent = label.name;

    point.append(caret, flag);
  });

  return point;
}

function widgetCaretCoords(dom: HTMLElement) {
  const doc = dom.ownerDocument;
  const line = dom.closest<HTMLElement>(".cm-line");
  if (!line || !dom.isConnected) return null;

  const anchor = dom.getBoundingClientRect();
  const left = anchor.left;
  const baseline = anchor.top;
  const style = doc.defaultView?.getComputedStyle(line);
  const lineHeight =
    Number.parseFloat(style?.lineHeight ?? "") ||
    (Number.parseFloat(style?.fontSize ?? "") || 16) * 1.4;

  let best: { top: number; bottom: number; score: number } | null = null;
  const walker = doc.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current as Text;
    if (node.data.length === 0 || dom.contains(node)) continue;

    const before = Boolean(node.compareDocumentPosition(dom) & Node.DOCUMENT_POSITION_FOLLOWING);
    const offset = before ? node.data.length - 1 : 0;
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);

    for (const rect of range.getClientRects()) {
      if (rect.height <= 0) continue;

      const vertical =
        baseline < rect.top
          ? rect.top - baseline
          : baseline > rect.bottom
            ? baseline - rect.bottom
            : 0;
      const horizontal = Math.abs((before ? rect.right : rect.left) - left);
      const score = vertical * 1000 + horizontal;

      if (!best || score < best.score) {
        best = { top: rect.top, bottom: rect.bottom, score };
      }
    }
  }

  if (best) return { left, right: left, top: best.top, bottom: best.bottom };

  return {
    left,
    right: left,
    top: baseline - lineHeight * 0.78,
    bottom: baseline + lineHeight * 0.22,
  };
}

const OVERLAY_CLASS = "typbase-remote-presence-layer";

class FramePresenceOverlay {
  private frame: number | undefined;
  private destroyed = false;
  private frameText: FrameText | null | undefined;
  private preparedFrames = new Map<string, PreparedPage["frames"][number]>();

  constructor(
    private readonly view: EditorView,
    private readonly docId: string,
    private readonly getPeers: () => Map<string, PresencePeer>,
    private readonly options: PresenceCursorsOptions,
  ) {}

  schedule(): void {
    if (this.destroyed || this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.sync();
    });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    for (const layer of this.view.dom.querySelectorAll<HTMLElement>(`.${OVERLAY_CLASS}`)) {
      layer.remove();
    }
  }

  private prepareFrames(): Map<string, PreparedPage["frames"][number]> {
    const text = this.options.getFrameText?.() ?? null;
    if (text === this.frameText) return this.preparedFrames;

    this.frameText = text;
    this.preparedFrames = new Map();
    if (!text) return this.preparedFrames;

    for (const frame of prepareFrameText(text).frames) {
      this.preparedFrames.set(`${frame.range.from}:${frame.range.to}`, frame);
    }

    return this.preparedFrames;
  }

  private sync(): void {
    const peers = framePeers(this.getPeers(), this.docId, this.view.state.doc.length);
    const replaced = replacedFrames(this.view.state);
    const containers = this.view.dom.querySelectorAll<HTMLElement>(
      ".typst-render[data-frame-from][data-frame-to]",
    );
    const prepared = this.prepareFrames();
    const plans: Array<{ container: HTMLElement; items: FramePeerPresence[] }> = [];

    for (const container of containers) {
      const frameFrom = Number(container.dataset.frameFrom);
      const frameTo = Number(container.dataset.frameTo);
      if (!Number.isFinite(frameFrom) || !Number.isFinite(frameTo) || frameTo <= frameFrom) {
        removeLayer(container);
        continue;
      }

      // Notebook outputs also carry frame ranges, but only replaced frames
      // have a peer cursor in their source range.
      if (!replaced.some((frame) => frame.from <= frameFrom && frameTo <= frame.to)) {
        removeLayer(container);
        continue;
      }

      const framePeersHere = peers.filter((peer) => peer.from <= frameTo && peer.to >= frameFrom);
      if (!framePeersHere.length) {
        plans.push({ container, items: [] });
        continue;
      }

      const containerRect = container.getBoundingClientRect();
      const html = container.classList.contains("typst-html");
      const segments = html ? readHtmlSegments(container) : null;
      const svgFrame = html ? null : (prepared.get(`${frameFrom}:${frameTo}`) ?? null);
      const lineHeight = estimatedLineHeight(container);
      const items: FramePeerPresence[] = [];

      for (const peer of framePeersHere) {
        const selectionFrom = Math.max(peer.from, frameFrom);
        const selectionTo = Math.min(peer.to, frameTo);
        const hasSelection = selectionTo > selectionFrom;
        const hasCaret = peer.to >= frameFrom && peer.to <= frameTo;
        if (!hasSelection && !hasCaret) continue;

        const selection = hasSelection
          ? html
            ? htmlSelectionRects(
                segments!,
                selectionFrom,
                selectionTo,
                containerRect,
                frameFrom,
                frameTo,
              )
            : svgSelectionRects(
                svgFrame,
                selectionFrom,
                selectionTo,
                containerRect,
                frameFrom,
                frameTo,
              )
          : [];
        const caret = hasCaret
          ? html
            ? htmlCaretPoint(segments!, peer.to, containerRect, lineHeight)
            : svgCaretPoint(svgFrame, peer.to, containerRect, lineHeight)
          : undefined;

        if (!selection.length && !caret) continue;

        items.push({
          label: { name: peer.persona.name, color: peer.persona.color, peer: peer.peer },
          selection,
          caret,
        });
      }

      plans.push({ container, items });
    }

    for (const { container, items } of plans) {
      renderFrameOverlay(container, items);
    }
  }
}

function removeLayer(container: HTMLElement): void {
  for (const child of Array.from(container.children)) {
    if (child.classList.contains(OVERLAY_CLASS)) child.remove();
  }
}

function childLayer(container: HTMLElement): HTMLElement | null {
  for (const child of Array.from(container.children)) {
    if (child.classList.contains(OVERLAY_CLASS)) return child as HTMLElement;
  }

  return null;
}

function framePeers(
  peers: Map<string, PresencePeer>,
  docId: string,
  docLength: number,
): FramePeerCursor[] {
  const result: FramePeerCursor[] = [];

  for (const [peer, data] of peers) {
    if (!data.cursor || data.cursor.docId !== docId) continue;
    const { from, to } = data.cursor;
    if (from < 0 || to > docLength || from > to) continue;

    result.push({ peer, persona: data.persona, from, to });
  }

  return result;
}

function readHtmlSegments(container: HTMLElement): HtmlSegmentBox[] {
  const segments: HtmlSegmentBox[] = [];

  for (const element of container.querySelectorAll<HTMLElement>("[data-tb-from][data-tb-to]")) {
    const from = Number(element.dataset.tbFrom);
    const to = Number(element.dataset.tbTo);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;

    segments.push({
      element,
      from,
      to,
      exact: element.dataset.tbExact === "true",
    });
  }

  return segments;
}

function overlayRect(rect: DOMRect, containerRect: DOMRect): OverlayRect | null {
  if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top)) return null;
  const width = rect.width;
  const height = rect.height;
  if (width <= 0 || height <= 0) return null;

  return {
    x: rect.left - containerRect.left,
    y: rect.top - containerRect.top,
    width,
    height,
  };
}

function estimatedLineHeight(element: HTMLElement): number {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const lineHeight = Number.parseFloat(style?.lineHeight ?? "");
  if (Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight;
  const fontSize = Number.parseFloat(style?.fontSize ?? "");
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 1.4 : 18;
}

function textPosition(element: HTMLElement, offset: number): { node: Text; offset: number } | null {
  const doc = element.ownerDocument;
  let remaining = Math.max(0, offset);
  let last: Text | null = null;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current as Text;
    last = node;
    if (remaining <= node.data.length) return { node, offset: remaining };
    remaining -= node.data.length;
  }

  return last ? { node: last, offset: last.data.length } : null;
}

function exactTextCaret(
  element: HTMLElement,
  offset: number,
  containerRect: DOMRect,
): OverlayCaret | null {
  const textLength = element.textContent?.length ?? 0;
  const clamped = Math.max(0, Math.min(textLength, offset));
  const rect = (() => {
    if (textLength === 0) return null;
    const doc = element.ownerDocument;
    const measure = (from: number, to: number) => {
      const start = textPosition(element, from);
      const end = textPosition(element, to);
      if (!start || !end) return null;
      const range = doc.createRange();
      try {
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
      } catch {
        return null;
      }

      return range.getClientRects()[0] ?? range.getBoundingClientRect();
    };

    if (clamped <= 0) return measure(0, 1);
    if (clamped >= textLength) return measure(textLength - 1, textLength);
    return measure(clamped, clamped + 1);
  })();

  if (rect && rect.height > 0) {
    const x =
      clamped >= textLength ? rect.right - containerRect.left : rect.left - containerRect.left;
    return { x, y: rect.top - containerRect.top, height: rect.height };
  }

  const fallback = overlayRect(element.getBoundingClientRect(), containerRect);
  if (!fallback) return null;
  const ratio = textLength > 0 ? clamped / textLength : 0;

  return {
    x: fallback.x + fallback.width * ratio,
    y: fallback.y,
    height: fallback.height,
  };
}

function segmentCaretPoint(
  segment: HtmlSegmentBox,
  pos: number,
  containerRect: DOMRect,
): OverlayCaret | null {
  if (segment.exact) {
    const textLength = segment.element.textContent?.length ?? 0;
    const offset = Math.max(0, Math.min(textLength, pos - segment.from));
    const point = exactTextCaret(segment.element, offset, containerRect);
    if (point) return point;
  }

  const rect = overlayRect(segment.element.getBoundingClientRect(), containerRect);
  if (!rect) return null;
  const span = Math.max(1, segment.to - segment.from);
  const ratio = Math.max(0, Math.min(1, (pos - segment.from) / span));
  const x =
    pos <= segment.from
      ? rect.x
      : pos >= segment.to
        ? rect.x + rect.width
        : rect.x + rect.width * ratio;

  return { x, y: rect.y, height: rect.height };
}

function htmlCaretPoint(
  segments: readonly HtmlSegmentBox[],
  pos: number,
  containerRect: DOMRect,
  lineHeight: number,
): OverlayCaret {
  const containing = segments
    .filter((segment) => pos >= segment.from && pos <= segment.to)
    .sort((left, right) => {
      const leftInterior = pos > left.from && pos < left.to ? 0 : 1;
      const rightInterior = pos > right.from && pos < right.to ? 0 : 1;
      return (
        leftInterior - rightInterior ||
        left.to - left.from - (right.to - right.from) ||
        (left.exact === right.exact ? 0 : left.exact ? -1 : 1)
      );
    });

  for (const segment of containing) {
    const point = segmentCaretPoint(segment, pos, containerRect);
    if (point) return point;
  }

  const nearest = segments
    .map((segment) => ({
      segment,
      distance: pos < segment.from ? segment.from - pos : pos > segment.to ? pos - segment.to : 0,
    }))
    .sort(
      (left, right) =>
        left.distance - right.distance ||
        left.segment.to - left.segment.from - (right.segment.to - right.segment.from),
    );

  for (const { segment } of nearest) {
    const point = segmentCaretPoint(segment, pos, containerRect);
    if (point) return point;
  }

  const height = containerRect.height > 0 ? Math.min(lineHeight, containerRect.height) : lineHeight;

  return { x: 0, y: 0, height: Math.max(1, height) };
}

function htmlSelectionRects(
  segments: readonly HtmlSegmentBox[],
  from: number,
  to: number,
  containerRect: DOMRect,
  frameFrom: number,
  frameTo: number,
): OverlayRect[] {
  const hits = segments.filter((segment) => segment.to > from && segment.from < to);
  const rects: OverlayRect[] = [];

  for (const segment of hits) {
    if (!segment.exact && hasNestedFindSegment(segment.element, from, to)) continue;

    if (segment.exact) {
      const length = segment.element.textContent?.length ?? 0;
      const start = Math.max(0, Math.min(length, from - segment.from));
      const end = Math.max(0, Math.min(length, to - segment.from));
      if (end > start) {
        const startPos = textPosition(segment.element, start);
        const endPos = textPosition(segment.element, end);
        if (startPos && endPos) {
          const range = segment.element.ownerDocument.createRange();
          try {
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset);
            let added = false;
            for (const clientRect of range.getClientRects()) {
              const rect = overlayRect(clientRect, containerRect);
              if (rect) {
                rects.push(rect);
                added = true;
              }
            }
            if (added) continue;
          } catch {
            // Fall back to the whole segment box.
          }
        }
      }
    }

    const rect = overlayRect(segment.element.getBoundingClientRect(), containerRect);
    if (rect) rects.push(rect);
  }

  if (rects.length > 0) return mergeRects(rects);
  if (segments.length > 0 && !(from <= frameFrom && to >= frameTo)) return [];

  return containerRect.width > 0 && containerRect.height > 0
    ? [{ x: 0, y: 0, width: containerRect.width, height: containerRect.height }]
    : [];
}

function svgSelectionRects(
  frame: PreparedPage["frames"][number] | null,
  from: number,
  to: number,
  containerRect: DOMRect,
  frameFrom: number,
  frameTo: number,
): OverlayRect[] {
  if (!frame) {
    return containerRect.width > 0 && containerRect.height > 0
      ? [{ x: 0, y: 0, width: containerRect.width, height: containerRect.height }]
      : [];
  }

  const rects: OverlayRect[] = [];
  for (const glyph of frame.glyphs) {
    const source = glyph.source;
    if (!source || source.to <= from || source.from >= to) continue;
    if (glyph.rect.width <= 0 || glyph.rect.height <= 0) continue;
    rects.push({
      x: glyph.rect.x,
      y: glyph.rect.y,
      width: glyph.rect.width,
      height: glyph.rect.height,
    });
  }

  if (rects.length > 0) return mergeRects(rects);
  if (from <= frameFrom && to >= frameTo) {
    return containerRect.width > 0 && containerRect.height > 0
      ? [{ x: 0, y: 0, width: containerRect.width, height: containerRect.height }]
      : [];
  }

  return [];
}

function svgCaretPoint(
  frame: PreparedPage["frames"][number] | null,
  pos: number,
  containerRect: DOMRect,
  lineHeight: number,
): OverlayCaret {
  if (frame) {
    let best: { point: OverlayCaret; score: number } | null = null;

    for (const glyph of frame.glyphs) {
      const source = glyph.source;
      if (!source || glyph.rect.width <= 0 || glyph.rect.height <= 0) continue;
      const distance =
        pos < source.from ? source.from - pos : pos > source.to ? pos - source.to : 0;
      const interior = pos > source.from && pos < source.to;
      const score = distance * 1000 + (interior ? 0 : 1);
      if (best && score >= best.score) continue;

      const ratio =
        pos <= source.from
          ? 0
          : pos >= source.to
            ? 1
            : (pos - source.from) / Math.max(1, source.to - source.from);
      best = {
        point: {
          x: glyph.rect.x + glyph.rect.width * ratio,
          y: glyph.rect.y,
          height: glyph.rect.height,
        },
        score,
      };
    }

    if (best) return best.point;
  }

  const height = Math.max(1, Math.min(lineHeight, containerRect.height || lineHeight));
  return { x: 0, y: 0, height };
}

function renderFrameOverlay(container: HTMLElement, items: readonly FramePeerPresence[]): void {
  let layer = childLayer(container);
  if (!items.some((item) => item.selection.length > 0 || item.caret)) {
    layer?.remove();
    return;
  }

  if (!layer) {
    layer = document.createElement("div");
    layer.className = OVERLAY_CLASS;
    container.append(layer);
  } else {
    layer.replaceChildren();
  }

  for (const item of items) {
    for (const rect of item.selection) {
      const box = document.createElement("span");
      box.className = "typbase-remote-cursor-rect";
      box.dataset.peer = item.label.peer;
      box.style.setProperty("--cursor-color", item.label.color);
      box.style.left = `${rect.x}px`;
      box.style.top = `${rect.y}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      layer.append(box);
    }
  }

  const points = new Map<
    string,
    { x: number; y: number; height: number; labels: PresenceLabel[] }
  >();

  for (const item of items) {
    if (!item.caret) continue;
    const key = `${Math.round(item.caret.x * 2) / 2}:${Math.round(item.caret.y * 2) / 2}:${Math.round(item.caret.height)}`;
    const point = points.get(key) ?? {
      x: item.caret.x,
      y: item.caret.y,
      height: item.caret.height,
      labels: [],
    };
    point.labels.push(item.label);
    points.set(key, point);
  }

  for (const point of points.values()) {
    const element = buildPresencePoint(point.labels);
    element.style.left = `${point.x}px`;
    element.style.top = `${point.y}px`;
    element.style.height = `${point.height}px`;
    layer.append(element);
  }
}
