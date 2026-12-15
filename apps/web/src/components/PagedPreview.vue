<script setup lang="ts">
import type { HtmlItemFrame, TextRef } from "@typbase/codemirror";
import type { FileId, SvgRangedFrame, TypstState } from "@typbase/engine";
import type { EditorContentWidth } from "@typbase/typing";

import {
  caretOffsetWithin,
  htmlForFrame,
  htmlFrameSize,
  hydrateFrameSvgs,
  hydrateHtmlFrames,
  installSharedDefs,
  installTypstHtmlStyles,
  knownFrameHashes,
  knownHtmlHashes,
} from "@typbase/codemirror";

import type { FindRect } from "~/lib/pageFind";

import { hasNestedFindSegment } from "~/lib/findMarks";

const openExternalLink = useExternalLink();

const props = defineProps<{
  fileId: FileId;
  spaceId: string;
  text: TextRef;
  prelude: TextRef;
  typstState: TypstState;
  /** Bumped when workspace data changes, so pages using queries re-render. */
  dataRevision: number;
  /** Bumped when rendering state changed (e.g. system fonts installed). */
  renderRevision: number;
  /** Renderer for the preview. Defaults to the paged SVG renderer. */
  renderer?: "svg" | "html";
  /** Keep one rendered block per source line instead of folding paragraphs. */
  splitLines?: boolean;
  /** Apply the workspace's document chrome to HTML items. */
  documentStyle?: boolean;
  /** Match the editor: one centered column, or the full pane width. */
  contentWidth?: EditorContentWidth;
  onRequests?: (requests: unknown[], spaceId: string) => Promise<boolean> | boolean;
  /** Fired when a compile call trapped. The parent rebuilds the wasm state. */
  onPanic?: () => void;
  /** Fired after a compile succeeds, so the parent resets engine health. */
  onCompile?: () => void;
  /** Fired after frames and their text index are ready for page search. */
  onPagedCompile?: () => void;
  /** Exact page-find rectangles, in frame points. */
  findMarks?: Array<{
    frameIndex: number;
    range: { from: number; to: number };
    rects: FindRect[];
    active: boolean;
  }>;
  /** Source ranges for the current find results, used by the HTML renderer. */
  findSourceRanges?: Array<{ from: number; to: number; active: boolean }>;
}>();

const emit = defineEmits<{
  (e: "navigate", pageId: string): void;
  (e: "navigatePlugin", instanceId: string): void;
  (e: "jump", range: { from: number; to: number }): void;
}>();

/**
 * The link under the pointer, if any.
 *
 * The SVG draws a link's hit box as a transparent rect in its own `<a>`
 * group, separate from the glyphs, so a click on the text has no anchor
 * ancestor. Fall back to testing each anchor's box by position.
 */
function linkAt(event: MouseEvent, frameEl: HTMLElement | null): string | null {
  const direct = (event.target as Element | null)?.closest?.("a[href]");
  if (direct) return direct.getAttribute("href") ?? "";

  for (const anchor of frameEl?.querySelectorAll<SVGAElement>("a[href]") ?? []) {
    const rect = anchor.getBoundingClientRect();
    if (
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    ) {
      return anchor.getAttribute("href") ?? "";
    }
  }

  return null;
}

let previewPointerDown: { x: number; y: number } | null = null;
const PREVIEW_DRAG_THRESHOLD_PX = 3;

function onPreviewPointerDown(event: PointerEvent) {
  previewPointerDown = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
}

function onPreviewClick(event: MouseEvent) {
  const pointerDown = previewPointerDown;
  previewPointerDown = null;
  if (pointerDown && event.detail > 0) {
    const dx = event.clientX - pointerDown.x;
    const dy = event.clientY - pointerDown.y;
    if (dx * dx + dy * dy > PREVIEW_DRAG_THRESHOLD_PX * PREVIEW_DRAG_THRESHOLD_PX) return;
  }

  const target = event.target as Element | null;
  const frameEl = target?.closest?.("[data-frame]") as HTMLElement | null;

  if (usedRenderer.value === "html") {
    const href = linkAt(event, frameEl);
    if (href !== null && !event.altKey) {
      if (href.startsWith("typbase://page/")) {
        event.preventDefault();
        const pageId = href.slice("typbase://page/".length);
        if (pageId) emit("navigate", pageId);
        return;
      }
      if (href.startsWith("typbase://plugin/")) {
        event.preventDefault();
        const instanceId = href.slice("typbase://plugin/".length);
        if (instanceId) emit("navigatePlugin", instanceId);
        return;
      }
      if (/^(https?|mailto):/.test(href)) {
        event.preventDefault();
        void openExternalLink(href);
      }
      return;
    }

    if (href !== null) event.preventDefault();

    const index = frameEl ? Number(frameEl.dataset.frame) : -1;
    const item = htmlFrames.value[index];
    if (!item) return;

    let position = item.range.start;
    const segmentEl = target?.closest?.("[data-tb-seg]") as HTMLElement | null;
    const segment = segmentEl
      ? item.render.segments.find(
          (candidate) => candidate.segment === Number(segmentEl.getAttribute("data-tb-seg")),
        )
      : undefined;
    if (segment && segmentEl) {
      const caret = caretOffsetWithin(segmentEl, event.clientX, event.clientY);
      position =
        caret !== null && segment.exact
          ? Math.min(segment.range.start + caret, segment.range.end)
          : segment.range.start;
    }

    emit("jump", { from: position, to: position });
    return;
  }

  const href = linkAt(event, frameEl);
  if (href !== null && !event.altKey) {
    if (href.startsWith("typbase://page/")) {
      event.preventDefault();
      const pageId = href.slice("typbase://page/".length);
      if (pageId) emit("navigate", pageId);
      return;
    }

    if (href.startsWith("typbase://plugin/")) {
      event.preventDefault();
      const instanceId = href.slice("typbase://plugin/".length);
      if (instanceId) emit("navigatePlugin", instanceId);
      return;
    }

    if (/^(https?|mailto):/.test(href)) {
      event.preventDefault();
      void openExternalLink(href);
    }

    return;
  }

  // Alt-click on a link falls through to here. Stop the SVG anchor from
  // following the href before jumping.
  if (href !== null) event.preventDefault();

  const frame = frameEl ? frames.value[Number(frameEl.dataset.frame)] : undefined;
  if (!frame) return;

  // Measure the SVG, not the clipping frame: a frame laid out for a wider
  // pane overflows and is clipped, and its rendered size is the viewBox size.
  const svg = frameEl!.querySelector("svg") ?? frameEl!;
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const x = (event.clientX - rect.left) * (frame.render.width / rect.width);
  const y = frame.render.yOffset + (event.clientY - rect.top) * (frame.render.height / rect.height);

  const jump = props.typstState.jumpPaged(props.fileId, x, y);
  if (jump) emit("jump", { from: jump.position, to: jump.position });
}

const scroller = useTemplateRef("scroller");
const usedRenderer = ref<"svg" | "html">("svg");
const frames = ref<SvgRangedFrame[]>([]);
const htmlFrames = ref<HtmlItemFrame[]>([]);
const renderedHtml = computed(() => htmlFrames.value.map(htmlForFrame));
/**
 * Raw text the current frames were compiled from. The layout maps frame
 *  ranges against this, not the live text, so a keystroke cannot move frames
 * before the next compile lands.
 */
const framesText = ref("");
const rendering = ref(false);
/** Frame index with the find-bar flash, cleared after the animation. */
const flashIndex = ref<number | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | undefined;
/** A source range revealed by global search or a source-only find hit. */
const revealedRange = ref<{ from: number; to: number } | null>(null);
let revealTimer: ReturnType<typeof setTimeout> | undefined;
/** A reveal that arrived before the first render landed. */
const pendingReveal = shallowRef<{ from: number; to: number } | null>(null);
/** A mark reveal that arrived before the first render landed. */
const pendingMark = shallowRef<{ frameIndex: number; rects: FindRect[] } | null>(null);

const renderNow = async () => {
  if (!props.typstState || !scroller.value || scroller.value.offsetParent === null) return;

  // The width cap and a text-size change move the column without changing
  // the scroller, which is all the observer watches. Sync before compiling so
  // the frames lay out at the width they draw at.
  syncWidth();

  rendering.value = true;
  try {
    if ((props.renderer ?? "svg") === "html") {
      let html;
      try {
        html = props.typstState.compileHtmlItems(
          props.fileId,
          props.text.value,
          props.prelude.value,
          undefined,
          false,
          knownHtmlHashes(),
          props.splitLines ?? true,
        );
      } catch (error) {
        console.error("[typst] html compile panicked:", error);
        props.onPanic?.();

        return;
      }

      if (html.requests.length > 0 && props.onRequests) {
        const updated = await props.onRequests(html.requests, props.spaceId);
        if (updated) {
          scheduleRender();
          return;
        }
      }

      if (!html.paged_fallback) {
        hydrateHtmlFrames(html.frames);
        installTypstHtmlStyles(html.styles);

        usedRenderer.value = "html";
        htmlFrames.value = html.frames;
        frames.value = [];
        framesText.value = props.text.value;
        props.onCompile?.();
        props.onPagedCompile?.();

        return;
      }
    }

    let result;
    try {
      result = props.typstState.compilePaged(
        props.fileId,
        props.text.value,
        props.prelude.value,
        undefined,
        false,
        knownFrameHashes(),
      );
    } catch (error) {
      console.error("[typst] paged compile panicked:", error);
      props.onPanic?.();

      return;
    }

    if (result.requests.length > 0 && props.onRequests) {
      const updated = await props.onRequests(result.requests, props.spaceId);
      if (updated) {
        scheduleRender();
        return;
      }
    }

    installSharedDefs(result.defs);
    hydrateFrameSvgs(result.frames);

    usedRenderer.value = "svg";
    frames.value = result.frames;
    htmlFrames.value = [];
    framesText.value = props.text.value;
    props.onCompile?.();
    props.onPagedCompile?.();
  } finally {
    rendering.value = false;
  }
};

const scheduleRender = useDebounceFn(renderNow, 160);

watch(
  () => props.typstState,
  () => scheduleRender(),
);

function measureWidth(): number {
  const scrollerEl = scroller.value;
  if (!scrollerEl) return 0;

  // The inner column has the padding and the optional max width, so its
  // border box is exactly the space a frame draws in. The scroller reserves
  // its scrollbar, so this width does not toggle with the content and set off
  // another compile.
  const inner = scrollerEl.querySelector<HTMLElement>(".paged-preview__inner") ?? scrollerEl;
  const style = getComputedStyle(inner);

  return Math.max(
    0,
    inner.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight),
  );
}

/** Push the current column width into the engine. */
function syncWidth(): boolean {
  const width = measureWidth();
  if (width <= 0) return false;

  try {
    return props.typstState.resize(props.fileId, width);
  } catch (error) {
    // The engine is dead. The parent is already handling it. Do not let the
    // trap escape the observer callback.
    console.error("[typst] preview resize panicked:", error);
    props.onPanic?.();

    return false;
  }
}

/**
 * A splitter drag keeps the compiled page size until the pointer is released.
 * The observer still records the settled width in the engine, but re-rendering
 * mid-drag reflows every page under the pointer.
 */
const pointerDown = ref(false);
const resizePending = ref(false);

function releasePointer(): void {
  pointerDown.value = false;
  if (!resizePending.value) return;

  resizePending.value = false;
  scheduleRender();
}

useEventListener(window, "pointerdown", () => (pointerDown.value = true), { capture: true });
useEventListener(window, "pointerup", releasePointer, { capture: true });
useEventListener(window, "pointercancel", releasePointer, { capture: true });
useEventListener(window, "blur", releasePointer);

useResizeObserver(scroller, () => {
  // resize() reports whether the width actually changed. Height-only
  // observer ticks must not schedule another compile, or the pane keeps
  // reflowing after it has settled.
  if (!syncWidth()) return;

  if (pointerDown.value) resizePending.value = true;
  else scheduleRender();
});

onMounted(() => {
  scheduleRender();
});

watch(
  () => props.text.value,
  () => scheduleRender(),
);
watch(
  () => props.dataRevision,
  () => scheduleRender(),
);
watch(
  () => props.renderRevision,
  () => scheduleRender(),
);
watch(
  () => props.contentWidth,
  () => scheduleRender(),
);
watch(
  () => `${props.renderer}:${Boolean(props.splitLines ?? true)}`,
  () => scheduleRender(),
);

function htmlItemStyle(frame: HtmlItemFrame, index: number): Record<string, string> {
  const style: Record<string, string> = {};
  const size = htmlFrameSize(frame);
  if (size) {
    style["--render-w"] = `${size.width}px`;
    style["--render-h"] = `${size.height}px`;
  }

  const previous = htmlFrames.value[index - 1];
  if (!previous) return style;

  const starts = lineStarts(framesText.value);
  const gap = lineOf(starts, frame.range.start) - lineOf(starts, previous.range.end);
  if (gap > 1) style.marginTop = `${editorLineHeight()}px`;
  return style;
}

/**
 * Editor line height in px. The editor scroller uses 1.4 with the document
 * text size, which `--doc-text-size` sets.
 */
function editorLineHeight(): number {
  if (typeof document === "undefined") return 22.4;

  const size = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--doc-text-size"),
  );

  return (Number.isFinite(size) && size > 0 ? size : 16) * 1.4;
}

/** UTF-16 offsets where each source line starts. */
function lineStarts(text: string): number[] {
  const starts = [0];

  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }

  return starts;
}

/** Index of the line containing `offset`, via binary search. */
function lineOf(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((starts[mid] ?? 0) <= offset) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }

  return found;
}

interface PlacedFrame {
  frame: SvgRangedFrame;
  top: number;
  width: number;
  height: number;
}

/**
 * Source-aligned layout. The first frame sits at the top. Each later frame
 * follows the source lines that separate it from the previous one. A frame is
 * pushed below the previous one when the render is taller than its source
 * lines, but a blank source line keeps at least one line of space, so a tall
 * frame cannot swallow the gap the editor shows.
 */
const layout = computed<{ placed: PlacedFrame[]; height: number }>(() => {
  if (frames.value.length === 0) return { placed: [], height: 0 };

  const starts = lineStarts(framesText.value);
  const lineHeight = editorLineHeight();

  let bottom = 0;
  let previousLine: number | undefined;
  let effectiveLine = 0;

  const placed = frames.value.map((frame) => {
    const match = frame.render.svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    const width = match ? Number(match[1]) : frame.render.width;
    const height = match ? Number(match[2]) : frame.render.height;

    const currentLine = lineOf(starts, frame.range.start);
    const first = previousLine === undefined;
    let spacing = 0;

    if (previousLine !== undefined) {
      const gap = Math.max(1, currentLine - previousLine);
      // One line break is one line, and a run of blank lines adds one more.
      effectiveLine += gap > 1 ? 2 : 1;
      spacing = gap > 1 ? lineHeight : 0;
    }

    const top = first ? 0 : Math.max(effectiveLine * lineHeight, bottom + spacing);

    bottom = top + height;
    previousLine = lineOf(starts, frame.range.end);

    return { frame, top, width, height };
  });

  return { placed, height: bottom };
});

function frameStyle(entry: PlacedFrame): Record<string, string> {
  return {
    top: `${entry.top}px`,
    "--frame-w": `${entry.width}px`,
    "--frame-h": `${entry.height}px`,
  };
}

/**
 * Scrolls the frame that contains a source range into view and flashes it.
 *
 * The frames are glyph outlines, so an exact word cannot be highlighted
 * without a text layer. The frame is the smallest rendered unit that maps
 * back to a source range.
 */
function revealRange(from: number, to: number): boolean {
  if (usedRenderer.value === "html") {
    revealedRange.value = { from, to };
    if (revealTimer) clearTimeout(revealTimer);
    revealTimer = setTimeout(() => {
      revealedRange.value = null;
    }, 900);

    const index = htmlFrames.value.findIndex(
      (frame) => from >= frame.range.start && from < frame.range.end,
    );
    const entry =
      index >= 0 ? scroller.value?.querySelector<HTMLElement>(`[data-frame="${index}"]`) : null;
    if (entry && scroller.value) {
      const top =
        entry.getBoundingClientRect().top -
        scroller.value.getBoundingClientRect().top +
        scroller.value.scrollTop;
      scroller.value.scrollTo({ top: Math.max(0, top - 12), behavior: "smooth" });
    }
    if (index >= 0) {
      flashIndex.value = index;
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        flashIndex.value = null;
      }, 900);
      return true;
    }
  }

  const placed = layout.value.placed;
  if (placed.length === 0) {
    pendingReveal.value = { from, to };
    return true;
  }

  let index = placed.findIndex(
    (entry) => from >= entry.frame.range.start && from < entry.frame.range.end,
  );
  if (index === -1) index = placed.findIndex((entry) => entry.frame.range.start >= from);
  if (index === -1) index = placed.length - 1;

  const entry = placed[index];
  if (!entry) return false;

  scroller.value?.scrollTo({ top: Math.max(0, entry.top - 12), behavior: "smooth" });
  flashIndex.value = index;
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flashIndex.value = null;
  }, 900);

  return true;
}

/**
 * Scrolls the frame containing a mark into view and flashes it. The mark's own
 * rectangles are drawn by the template, so this only places the viewport.
 */
function revealMark(frameIndex: number, rects: FindRect[]): boolean {
  if (usedRenderer.value === "html") {
    const mark = props.findMarks?.find((entry) => entry.frameIndex === frameIndex);
    if (mark) return revealRange(mark.range.from, mark.range.to);

    return false;
  }

  const placed = layout.value.placed;
  if (placed.length === 0) {
    pendingMark.value = { frameIndex, rects };
    return true;
  }

  const entry = placed[frameIndex];
  if (!entry) return false;

  const rect = rects[0];
  const top = entry.top + (rect?.y ?? 0);
  scroller.value?.scrollTo({ top: Math.max(0, top - 12), behavior: "smooth" });
  flashIndex.value = frameIndex;
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flashIndex.value = null;
  }, 900);

  return true;
}

function marksFor(frameIndex: number) {
  return props.findMarks?.filter((mark) => mark.frameIndex === frameIndex) ?? [];
}

function rectStyle(rect: FindRect): Record<string, string> {
  return {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${Math.max(0, rect.width)}px`,
    height: `${Math.max(0, rect.height)}px`,
  };
}

watch(
  () => layout.value.placed.length,
  () => {
    const pending = pendingReveal.value;
    if (!pending) return;

    pendingReveal.value = null;
    void nextTick(() => revealRange(pending.from, pending.to));
  },
);

watch(
  () => layout.value.placed.length,
  () => {
    const pending = pendingMark.value;
    if (!pending) return;

    pendingMark.value = null;
    void nextTick(() => revealMark(pending.frameIndex, pending.rects));
  },
);

const FIND_HIGHLIGHT = "typst-find";
const ACTIVE_HIGHLIGHT = "typst-find-active";
const highlightRegistry = (() => {
  if (typeof CSS === "undefined") return null;
  return (CSS as unknown as { highlights?: Map<string, unknown> }).highlights ?? null;
})();
const HighlightCtor =
  typeof Highlight === "undefined"
    ? null
    : (Highlight as unknown as new (...ranges: Range[]) => unknown);

/** A DOM range for the part of one exact text segment covered by a find. */
function segmentRange(
  element: HTMLElement,
  segment: { range: { start: number; end: number }; exact: boolean },
  from: number,
  to: number,
): Range | null {
  const node = element.firstChild;
  if (!segment.exact || !node || node.nodeType !== Node.TEXT_NODE) return null;

  const text = node.textContent ?? "";
  const start = Math.max(0, from - segment.range.start);
  const end = Math.min(text.length, to - segment.range.start);
  if (end <= start) return null;

  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  return range;
}

function paintHtmlMarks(): void {
  const root = scroller.value;
  if (!root) return;

  for (const element of root.querySelectorAll<HTMLElement>(".paged-preview__mark--inline")) {
    element.classList.remove(
      "paged-preview__mark",
      "paged-preview__mark--inline",
      "paged-preview__mark--active",
    );
  }

  if (usedRenderer.value !== "html") return;

  highlightRegistry?.delete(FIND_HIGHLIGHT);
  highlightRegistry?.delete(ACTIVE_HIGHLIGHT);

  const ranges =
    props.findSourceRanges?.map((range) => ({
      from: range.from,
      to: range.to,
      active: range.active,
    })) ??
    props.findMarks?.map((mark) => ({
      from: mark.range.from,
      to: mark.range.to,
      active: mark.active,
    })) ??
    [];

  if (revealedRange.value) {
    ranges.push({ ...revealedRange.value, active: true });
  }

  if (!ranges.length) return;

  const domRanges: Range[] = [];
  const activeRanges: Range[] = [];

  for (const range of ranges) {
    const index = htmlFrames.value.findIndex(
      (frame) => frame.range.start <= range.from && frame.range.end >= range.to,
    );
    const item = index >= 0 ? root.querySelector<HTMLElement>(`[data-frame="${index}"]`) : null;
    const frame = htmlFrames.value[index];
    if (!item || !frame) continue;

    for (const element of item.querySelectorAll<HTMLElement>("[data-tb-seg]")) {
      const id = Number(element.getAttribute("data-tb-seg"));
      const segment = frame.render.segments.find((candidate) => candidate.segment === id);
      if (!segment || segment.range.end <= range.from || segment.range.start >= range.to) {
        continue;
      }

      if (!segment.exact && hasNestedFindSegment(element, range.from, range.to)) continue;

      const domRange = segmentRange(element, segment, range.from, range.to);
      if (domRange) {
        (range.active ? activeRanges : domRanges).push(domRange);
        continue;
      }

      // Non-exact nodes such as math tokens have no character mapping, so the
      // whole node is the smallest honest target.
      element.classList.add("paged-preview__mark", "paged-preview__mark--inline");
      if (range.active) element.classList.add("paged-preview__mark--active");
    }
  }

  if (highlightRegistry && HighlightCtor) {
    if (domRanges.length) {
      highlightRegistry.set(FIND_HIGHLIGHT, new HighlightCtor(...domRanges));
    }
    if (activeRanges.length) {
      highlightRegistry.set(ACTIVE_HIGHLIGHT, new HighlightCtor(...activeRanges));
    }
  }
}

watch(
  [htmlFrames, () => props.findMarks, () => props.findSourceRanges, revealedRange],
  () => void nextTick(paintHtmlMarks),
  { deep: true },
);

onBeforeUnmount(() => {
  if (flashTimer) clearTimeout(flashTimer);
  if (revealTimer) clearTimeout(revealTimer);
  highlightRegistry?.delete(FIND_HIGHLIGHT);
  highlightRegistry?.delete(ACTIVE_HIGHLIGHT);
});

/** Frame geometry measured from the DOM. Keeps scroll sync honest. */
interface FrameLayout {
  /** Cumulative top offsets in px. */
  tops: number[];
  topsEnd: number;
  /** Source ranges (UTF-16) per frame. */
  ranges: Array<{ start: number; end: number }>;
}

function getFrameLayout(): FrameLayout {
  if (usedRenderer.value === "html") {
    const root = scroller.value;
    const els = root?.querySelectorAll<HTMLElement>("[data-frame]") ?? [];
    const tops: number[] = [];
    const ranges: Array<{ start: number; end: number }> = [];
    const base = root ? root.getBoundingClientRect().top - root.scrollTop : 0;
    for (const [index, el] of Array.from(els).entries()) {
      tops.push(el.getBoundingClientRect().top - base);
      const frame = htmlFrames.value[index];
      ranges.push(frame ? frame.range : { start: 0, end: 0 });
    }
    return { tops, topsEnd: tops.at(-1) ?? 0, ranges };
  }

  const els = scroller.value?.querySelectorAll<HTMLElement>("[data-frame]") ?? [];
  const tops: number[] = [];
  const ranges: Array<{ start: number; end: number }> = [];

  for (const [index, el] of Array.from(els).entries()) {
    tops.push(el.offsetTop);
    const frame = frames.value[index];
    ranges.push(frame ? { start: frame.range.start, end: frame.range.end } : { start: 0, end: 0 });
  }

  return { tops, topsEnd: tops.at(-1) ?? 0, ranges };
}

defineExpose({ scroller, getFrameLayout, revealRange, revealMark });
</script>

<template>
  <div
    ref="scroller"
    class="paged-preview"
    :class="{ 'paged-preview--measure': contentWidth !== 'full' }"
    tabindex="-1"
    @pointerdown="onPreviewPointerDown"
    @click="onPreviewClick"
  >
    <div v-if="rendering" class="paged-preview__status">rendering...</div>
    <div class="paged-preview__inner">
      <div
        v-if="usedRenderer === 'html'"
        class="paged-preview__html typst-html"
        :class="{ 'typst-html--decorated': documentStyle !== false }"
      >
        <div
          v-for="(frame, index) in htmlFrames"
          :key="`${frame.render.hash}:${index}`"
          :data-frame="index"
          class="paged-preview__item"
          :class="{
            'paged-preview__item--flash': flashIndex === index,
            'paged-preview__frame--flash': flashIndex === index,
            'typst-html--frame': frame.render.kind === 'frame',
          }"
          :style="htmlItemStyle(frame, index)"
          v-html="renderedHtml[index]"
        />
      </div>
      <div v-else class="paged-preview__flow" :style="{ height: `${layout.height}px` }">
        <div
          v-for="(entry, index) in layout.placed"
          :key="index"
          :data-frame="index"
          class="paged-preview__frame"
          :class="{ 'paged-preview__frame--flash': flashIndex === index }"
          :style="frameStyle(entry)"
        >
          <div v-html="entry.frame.render.svg" />
          <div v-if="marksFor(index).length" class="paged-preview__marks" aria-hidden="true">
            <template v-for="(mark, markIndex) in marksFor(index)" :key="markIndex">
              <span
                v-for="(rect, rectIndex) in mark.rects"
                :key="`${markIndex}:${rectIndex}`"
                class="paged-preview__mark"
                :class="{ 'paged-preview__mark--active': mark.active }"
                :style="rectStyle(rect)"
              />
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
.paged-preview {
  height: 100%;
  min-height: 0;
  /* Always reserve the scrollbar. The frame width is compiled from the pane
     box, so the available width must not toggle a reflow. */
  overflow-y: scroll;
  background: var(--color-surface);
}

.paged-preview::-webkit-scrollbar {
  width: 10px;
}

.paged-preview::-webkit-scrollbar-track {
  background: transparent;
}

.paged-preview::-webkit-scrollbar-thumb {
  background: var(--color-border-strong);
  border: 2px solid transparent;
  border-radius: var(--radius-full);
  background-clip: content-box;
}

.paged-preview::-webkit-scrollbar-thumb:hover {
  background-color: var(--color-text-secondary);
  background-clip: content-box;
}

.paged-preview a[href] {
  cursor: pointer;
}

.paged-preview__status {
  position: sticky;
  top: var(--space-2);
  z-index: 1;
  margin: var(--space-2);
  padding: var(--space-1) var(--space-2-5);
  width: fit-content;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
}

.paged-preview__inner {
  padding: var(--pane-body-pad) var(--space-5) var(--space-12);
}

/* Same column as the editor, so switching modes does not move the text. The
   scroller keeps the full pane and its scrollbar. Only the content narrows. */
.paged-preview--measure .paged-preview__inner {
  max-width: var(--doc-measure);
  margin-inline: auto;
}

.paged-preview__html {
  display: flow-root;
}

.paged-preview__item {
  content-visibility: auto;
  contain-intrinsic-size: auto 2rem;
}

.paged-preview__item--flash {
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  box-shadow: 0 0 0 2px var(--color-accent);
  animation: paged-preview-flash 0.9s var(--ease-out);
}

.paged-preview__flow {
  position: relative;
  /* The frames are absolutely positioned at their source-aligned offsets, so
     the flow needs an explicit height to keep the scrollbar honest. */
  min-height: 100%;
}

@container page-view (max-width: 48rem) {
  .paged-preview__inner {
    padding: var(--space-3) var(--space-3) var(--space-8);
  }
}

.paged-preview__frame {
  position: absolute;
  left: 0;
  right: 0;
  /* Clip a render that is wider than the pane (mid-resize) instead of
     stretching it or growing a horizontal scrollbar. */
  overflow: hidden;
  cursor: text;
}

.paged-preview__frame svg {
  display: block;
  width: var(--frame-w) !important;
  height: var(--frame-h) !important;
  /* The reset's media max-width would scale the page down while a resize is
     in flight. The frame clips the overflow instead. */
  max-width: none !important;
}

.paged-preview__frame--flash {
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  box-shadow: 0 0 0 2px var(--color-accent);
  animation: paged-preview-flash 0.9s var(--ease-out);
}

.paged-preview__marks {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.paged-preview__mark {
  position: absolute;
  background: color-mix(in srgb, var(--color-accent) 24%, transparent);
  border-radius: 2px;
}

.paged-preview__mark--active {
  background: color-mix(in srgb, var(--color-accent) 46%, transparent);
  box-shadow: 0 0 0 1px var(--color-accent);
}

::highlight(typst-find) {
  background-color: color-mix(in srgb, var(--color-accent) 24%, transparent);
}

::highlight(typst-find-active) {
  background-color: color-mix(in srgb, var(--color-accent) 46%, transparent);
}

.paged-preview__mark.paged-preview__mark--inline {
  /* Undo the overlay box without changing the element's own display. A
     display-math root marked as inline loses its centering. */
  position: static;
  padding: 0;
  border-radius: 2px;
}

.paged-preview__mark--inline.tb-math-path,
.paged-preview__mark--inline.tb-math-path.paged-preview__mark--active {
  background: transparent;
  box-shadow: none;
}

.paged-preview__mark--inline.tb-math-path svg {
  filter: drop-shadow(0 0 2px var(--color-accent));
}

.paged-preview__mark--inline.tb-math-path.paged-preview__mark--active svg {
  filter: drop-shadow(0 0 3px var(--color-accent));
}

.paged-preview:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

@keyframes paged-preview-flash {
  from {
    background: color-mix(in srgb, var(--color-accent) 34%, transparent);
  }
}
</style>
