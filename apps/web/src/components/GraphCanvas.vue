<script setup lang="ts">
import type { Category, ThemePaletteTokens } from "@typbase/typing";

import { forceX, forceY, type ForceLink, type SimulationNodeDatum } from "d3-force";

import type { GraphData, GraphEdge, GraphNode } from "~/lib/graph";

import { accentHue } from "~/lib/categoryAccent";
import {
  createGraphSimulation,
  fitCamera,
  graphRadius,
  hitTestGraph,
  linkEndpoints,
  type LayoutLink,
} from "~/lib/graph/engine";
import { selectNonOverlappingLabels } from "~/lib/graph/presentation";
import { testApi } from "~/lib/testApi";

interface SimNode extends GraphNode, SimulationNodeDatum {}
interface SimLink extends LayoutLink<SimNode> {
  weight: number;
}

const props = withDefaults(
  defineProps<{
    data: GraphData;
    categories: Category[];
    palette: ThemePaletteTokens;
    labels?: "auto" | "always" | "never";
    groupBy?: "none" | "category";
    groupLabels?: { general: string; orphans: string };
    rootId?: string | null;
    /** Title-search matches. Null means no search is active. */
    matchIds?: Set<string> | null;
    selectedId?: string | null;
  }>(),
  {
    labels: "auto",
    groupBy: "none",
    groupLabels: () => ({ general: "General", orphans: "Unlinked pages" }),
    rootId: null,
    matchIds: null,
    selectedId: null,
  },
);

const emit = defineEmits<{
  (e: "open", id: string): void;
  (e: "select", id: string | null): void;
}>();

const host = useTemplateRef<HTMLDivElement>("host");
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const reducedMotion = usePreferredReducedMotion();

/** Zoom range. Below 0.15 the graph is a dot cloud. */
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
/** Fit-to-view stops here so a two-node graph does not fill the pane. */
const FIT_MAX_ZOOM = 1.35;
/** Automatic page labels appear above this zoom; priority labels remain visible below. */
const AUTO_LABEL_ZOOM = 0.7;
/** Pointer travel under this counts as a click, not a drag. */
const CLICK_SLOP = 6;
/** Fit-to-view camera tween, long enough to read and short enough to feel direct. */
const CAMERA_ANIM_MS = 320;
/** Extra tween time per doubling of the zoom ratio, so a wide refit glides. */
const CAMERA_ANIM_PER_OCTAVE_MS = 240;
/** Cap for the scaled tween. Past a second the camera feels sleepy. */
const CAMERA_ANIM_MAX_MS = 1000;
/** The layout has cooled enough to frame once alpha drops below this. */
const FIT_ALPHA = 0.15;
/** Node-set changes within this window coalesce into one refit. */
const FIT_QUIET_MS = 250;
const clusterCenters = new Map<string, { x: number; y: number }>();

const simulation = createGraphSimulation<SimNode, SimLink>();
simulation.on("tick", () => {
  scheduleDraw();

  // Fit once the layout has spread out. Fitting on the phyllotaxis seed would
  // frame the seed, not the graph, and read as a huge zoom-in. The quiet
  // window lets a burst of resolved nodes land before the camera commits.
  if (
    pendingFit &&
    !cameraTouched &&
    simulation.alpha() < FIT_ALPHA &&
    performance.now() - lastNodeChangeAt > FIT_QUIET_MS
  ) {
    pendingFit = false;
    fitView();
  }
});
simulation.stop();

const nodeById = new Map<string, SimNode>();
let links: SimLink[] = [];
/** World point at the viewport center. */
const camera = { x: 0, y: 0, k: 1 };
const viewport = { width: 0, height: 0, dpr: 1 };
const font = { family: "sans-serif", size: 10 };
let hoverId: string | null = null;
let frame = 0;
/** Deferred first fit that a camera interaction cancels. */
let pendingFit = false;
/** When the node set last changed, so a burst of additions refits once. */
let lastNodeChangeAt = 0;
let cameraTouched = false;
/** In-flight fit-to-view tween. A pointer or wheel interaction drops it. */
let cameraTween: {
  from: { x: number; y: number; k: number };
  to: { x: number; y: number; k: number };
  start: number;
  duration: number;
} | null = null;

/** Live pointer positions, keyed by pointer id. Two mean pinch. */
const pointerPositions = new Map<number, { x: number; y: number }>();
interface DragState {
  pointerId: number;
  node: SimNode | null;
  lastX: number;
  lastY: number;
  moved: number;
}
let drag: DragState | null = null;
let pinch: { distance: number; x: number; y: number } | null = null;

function clusterKey(node: GraphNode): string {
  if (node.degree === 0) return "orphans";
  return node.categoryId ? `category:${node.categoryId}` : "general";
}

function updateClusterForces(): void {
  clusterCenters.clear();
  if (props.groupBy === "category") {
    const groups = new Map<string, number>();
    for (const node of nodeById.values()) {
      const key = clusterKey(node);
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === "orphans") return 1;
      if (b === "orphans") return -1;
      return a.localeCompare(b);
    });
    const spread = Math.max(100, Math.sqrt(nodeById.size) * 26, keys.length * 38);
    keys.forEach((key, index) => {
      const angle = (index / keys.length) * Math.PI * 2 - Math.PI / 2;
      clusterCenters.set(key, {
        x: keys.length === 1 ? 0 : Math.cos(angle) * spread,
        y: keys.length === 1 ? 0 : Math.sin(angle) * spread,
      });
    });
  }

  simulation.force(
    "cluster-x",
    forceX<SimNode>((node) => clusterCenters.get(clusterKey(node))?.x ?? 0).strength(
      props.groupBy === "category" ? 0.035 : 0,
    ),
  );
  simulation.force(
    "cluster-y",
    forceY<SimNode>((node) => clusterCenters.get(clusterKey(node))?.y ?? 0).strength(
      props.groupBy === "category" ? 0.035 : 0,
    ),
  );
}

function categoryColor(node: GraphNode): string {
  const hue = accentHue(node, props.categories);

  return hue ? props.palette[hue] : props.palette.textSecondary;
}

/** Resolved endpoints for a link, whichever form d3 has it in. */
function endpoints(link: SimLink): { source: SimNode; target: SimNode } | null {
  return linkEndpoints(link, nodeById);
}

function neighborsOf(id: string): Set<string> {
  const neighbors = new Set<string>();
  for (const link of links) {
    const ends = endpoints(link);
    if (!ends) continue;
    if (ends.source.id === id) neighbors.add(ends.target.id);
    if (ends.target.id === id) neighbors.add(ends.source.id);
  }

  return neighbors;
}

/** Neighbor ids per node from the incoming edges, for seeding new nodes. */
function adjacencyOf(edges: GraphEdge[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const add = (id: string, neighbor: string) => {
    const list = map.get(id);
    if (list) list.push(neighbor);
    else map.set(id, [neighbor]);
  };
  for (const edge of edges) {
    add(edge.source, edge.target);
    add(edge.target, edge.source);
  }

  return map;
}

watch(
  () => props.data,
  (data) => {
    const previousIds = new Set(nodeById.keys());
    const incoming = adjacencyOf(data.edges);
    const next = new Map<string, SimNode>();
    data.nodes.forEach((node, index) => {
      const existing = nodeById.get(node.id);
      if (existing) {
        Object.assign(existing, node);
        next.set(node.id, existing);
        return;
      }

      // A new node starts near an already-placed neighbor. Resolution adds
      // nodes while the graph is on screen, and a seed far from the cluster
      // makes the layout lurch out and back before it settles.
      let x = 0;
      let y = 0;
      let placed = 0;
      for (const id of incoming.get(node.id) ?? []) {
        const neighbor = next.get(id);
        if (!neighbor || neighbor.x === undefined || neighbor.y === undefined) continue;

        x += neighbor.x;
        y += neighbor.y;
        placed += 1;
      }

      if (placed > 0) {
        // A little jitter keeps co-neighbors from stacking on one point.
        const angle = index * 2.399963;
        x = x / placed + Math.cos(angle) * 6;
        y = y / placed + Math.sin(angle) * 6;
      } else {
        // A phyllotaxis start spreads unlinked nodes instead of stacking them.
        const angle = index * 2.399963;
        const distance = 12 * Math.sqrt(index);
        x = Math.cos(angle) * distance;
        y = Math.sin(angle) * distance;
      }

      next.set(node.id, { ...node, x, y });
    });
    nodeById.clear();
    for (const [id, node] of next) nodeById.set(id, node);

    links = data.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      weight: edge.weight,
    }));
    simulation.nodes([...nodeById.values()]);
    (simulation.force("link") as ForceLink<SimNode, SimLink> | null)?.links(links);
    updateClusterForces();

    // Refit only when the node set changed. Edge-only updates (a mention
    // added elsewhere, a resolution pass landing) keep the current framing
    // instead of pulling the camera around while the user reads the graph.
    const nodeSetChanged =
      next.size !== previousIds.size || [...next.keys()].some((id) => !previousIds.has(id));
    if (nodeSetChanged) lastNodeChangeAt = performance.now();
    if (!pendingFit && !cameraTouched && nodeSetChanged && nodeById.size > 0) {
      pendingFit = true;
    }

    // A populated layout only needs a nudge: existing nodes keep their places
    // and new ones start near their neighbors. 0.8 is for the first fill.
    simulation.alpha(previousIds.size === 0 ? 0.8 : 0.5).restart();
    scheduleDraw();
  },
);

watch(
  [
    () => props.categories,
    () => props.palette,
    () => props.labels,
    () => props.matchIds,
    () => props.selectedId,
    () => props.rootId,
  ],
  () => scheduleDraw(),
);

watch(
  () => props.groupBy,
  () => {
    updateClusterForces();
    if (!cameraTouched && nodeById.size > 0) {
      lastNodeChangeAt = performance.now();
      pendingFit = true;
    }
    simulation.alpha(0.5).restart();
    scheduleDraw();
  },
);

function worldX(screenX: number): number {
  return camera.x + (screenX - viewport.width / 2) / camera.k;
}

function worldY(screenY: number): number {
  return camera.y + (screenY - viewport.height / 2) / camera.k;
}

function nodeAt(screenX: number, screenY: number): SimNode | null {
  return hitTestGraph(
    [...nodeById.values()],
    camera,
    viewport.width,
    viewport.height,
    screenX,
    screenY,
  );
}

/** Screen point of a node in page coordinates, for the demo script and e2e. */
function nodePoint(id: string): { x: number; y: number } | null {
  const node = nodeById.get(id);
  const element = canvas.value;
  if (!node || node.x === undefined || node.y === undefined || !element) return null;

  const rect = element.getBoundingClientRect();

  return {
    x: rect.left + viewport.width / 2 + (node.x - camera.x) * camera.k,
    y: rect.top + viewport.height / 2 + (node.y - camera.y) * camera.k,
  };
}

function fitView(): void {
  const fit = fitCamera([...nodeById.values()], viewport.width, viewport.height, {
    padding: 48,
    minZoom: MIN_ZOOM,
    maxZoom: FIT_MAX_ZOOM,
  });
  if (fit) animateCamera(fit);
}

/**
 * Eases the camera to a target instead of snapping. Zoom interpolates in log
 * space so the rate reads even across magnitudes. The center stays linear. A
 * pointer or wheel interaction drops the tween, and reduced-motion snaps.
 */
function animateCamera(to: { x: number; y: number; k: number }): void {
  if (reducedMotion.value === "reduce") {
    cameraTween = null;
    camera.x = to.x;
    camera.y = to.y;
    camera.k = to.k;
    scheduleDraw();

    return;
  }

  // A wide reframe gets proportionally more time. Unchecking local can span
  // two or three doublings of the zoom, which 320ms reads as a snap.
  const octaves = Math.abs(Math.log2(to.k / camera.k));
  const duration = Math.min(
    CAMERA_ANIM_MAX_MS,
    CAMERA_ANIM_MS + octaves * CAMERA_ANIM_PER_OCTAVE_MS,
  );
  cameraTween = { from: { ...camera }, to, start: performance.now(), duration };
  scheduleDraw();
}

/** Advances an in-flight camera tween. The rAF loop keeps itself alive. */
function stepCamera(now: number): void {
  if (!cameraTween) return;

  // An rAF timestamp can predate the click that started the tween. Clamp at
  // zero so the first frame cannot overshoot.
  const progress = Math.min(1, Math.max(0, (now - cameraTween.start) / cameraTween.duration));
  const eased = 1 - (1 - progress) ** 3;
  const { from, to } = cameraTween;
  camera.k = from.k * (to.k / from.k) ** eased;
  camera.x = from.x + (to.x - from.x) * eased;
  camera.y = from.y + (to.y - from.y) * eased;
  if (progress >= 1) cameraTween = null;
}

function scheduleDraw(): void {
  if (frame) return;
  frame = requestAnimationFrame((now) => {
    frame = 0;
    stepCamera(now);
    draw();
    if (cameraTween) scheduleDraw();
  });
}

function draw(): void {
  const element = canvas.value;
  const context = element?.getContext("2d");
  if (!element || !context || viewport.width === 0) return;

  context.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
  context.clearRect(0, 0, viewport.width, viewport.height);
  context.save();
  context.translate(viewport.width / 2, viewport.height / 2);
  context.scale(camera.k, camera.k);
  context.translate(-camera.x, -camera.y);

  const rootId = props.rootId;
  const focus = hoverId ?? props.selectedId ?? rootId ?? null;
  const focusNeighbors = focus ? neighborsOf(focus) : null;
  const matched = props.matchIds;
  const selected = props.selectedId;
  const searchNeighbors = new Set<string>();
  if (matched) {
    for (const id of matched) {
      for (const neighbor of neighborsOf(id)) searchNeighbors.add(neighbor);
    }
  }

  const nodeAlpha = (node: SimNode): number => {
    if (node.id === rootId || node.id === selected || node.id === hoverId) return 1;
    if (matched) {
      if (matched.has(node.id)) return 1;
      if (searchNeighbors.has(node.id)) return 0.38;

      return 0.1;
    }
    if (props.groupBy === "category" && node.degree === 0) return 0.5;
    if (!focusNeighbors || node.id === focus) return 1;
    if (focusNeighbors.has(node.id)) return 0.55;

    return 0.16;
  };
  const labelCandidates: Array<{
    id: string;
    text: string;
    x: number;
    y: number;
    priority: number;
    alpha: number;
  }> = [];
  const clusterLabelCandidates: typeof labelCandidates = [];

  if (props.groupBy === "category") {
    const grouped = new Map<string, SimNode[]>();
    for (const node of nodeById.values()) {
      const key = clusterKey(node);
      const group = grouped.get(key);
      if (group) group.push(node);
      else grouped.set(key, [node]);
    }

    for (const [key, nodes] of grouped) {
      const center = clusterCenters.get(key);
      if (!center) continue;
      const radius = Math.max(
        64,
        ...nodes.map((node) =>
          node.x === undefined || node.y === undefined
            ? 0
            : Math.hypot(node.x - center.x, node.y - center.y) + 38,
        ),
      );
      const isOrphans = key === "orphans";
      const color = isOrphans
        ? props.palette.textSecondary
        : key === "general"
          ? props.palette.borderStrong
          : categoryColor(nodes[0]!);
      context.beginPath();
      context.arc(center.x, center.y, radius, 0, Math.PI * 2);
      context.fillStyle = color;
      context.globalAlpha = isOrphans ? 0.025 : 0.055;
      context.fill();
      context.lineWidth = 1 / camera.k;
      context.strokeStyle = color;
      context.globalAlpha = isOrphans ? 0.08 : 0.16;
      context.stroke();

      const categoryId = key.startsWith("category:") ? key.slice("category:".length) : null;
      const groupTitle =
        key === "orphans"
          ? props.groupLabels.orphans
          : categoryId
            ? (props.categories.find((category) => category.id === categoryId)?.name ??
              props.groupLabels.general)
            : props.groupLabels.general;
      clusterLabelCandidates.push({
        id: `group:${key}`,
        text: groupTitle,
        x: viewport.width / 2 + (center.x - camera.x) * camera.k,
        y: viewport.height / 2 + (center.y - camera.y) * camera.k - radius * camera.k + 12,
        priority: 0,
        alpha: isOrphans ? 0.5 : 0.75,
      });
    }
  }

  // Edges first so nodes sit on top.
  for (const link of links) {
    const ends = endpoints(link);
    if (!ends || ends.source.x === undefined || ends.source.y === undefined) continue;
    if (ends.target.x === undefined || ends.target.y === undefined) continue;

    const touchesFocus = focus !== null && (ends.source.id === focus || ends.target.id === focus);
    const touchesMatch = matched
      ? matched.has(ends.source.id) || matched.has(ends.target.id)
      : false;
    context.strokeStyle =
      touchesFocus || touchesMatch ? props.palette.accent : props.palette.borderStrong;
    context.globalAlpha = touchesFocus ? 0.8 : matched ? (touchesMatch ? 0.35 : 0.06) : 0.3;
    context.lineWidth = (link.weight > 1 ? 1 + Math.min(link.weight - 1, 3) * 0.35 : 1) / camera.k;
    context.beginPath();
    context.moveTo(ends.source.x, ends.source.y);
    context.lineTo(ends.target.x, ends.target.y);
    context.stroke();
  }

  const showLabels =
    props.labels === "always" || (props.labels === "auto" && camera.k > AUTO_LABEL_ZOOM);

  for (const node of nodeById.values()) {
    if (node.x === undefined || node.y === undefined) continue;

    const alpha = nodeAlpha(node);
    const isRoot = node.id === rootId;
    const isFocus = node.id === focus;
    context.globalAlpha = alpha;
    context.fillStyle = isFocus || isRoot ? props.palette.accent : categoryColor(node);
    context.beginPath();
    context.arc(node.x, node.y, graphRadius(node), 0, Math.PI * 2);
    context.fill();

    if (isFocus || selected === node.id || isRoot) {
      context.globalAlpha = 1;
      context.lineWidth = 2 / camera.k;
      context.strokeStyle = props.palette.text;
      context.stroke();
    }
    if (isRoot) {
      context.beginPath();
      context.arc(node.x, node.y, graphRadius(node) + 4 / camera.k, 0, Math.PI * 2);
      context.lineWidth = 1.5 / camera.k;
      context.strokeStyle = props.palette.accent;
      context.stroke();
    }

    const label = node.title.length > 26 ? `${node.title.slice(0, 25)}…` : node.title;
    const priority = isRoot
      ? 6
      : selected === node.id
        ? 5
        : hoverId === node.id
          ? 4
          : matched?.has(node.id)
            ? 3
            : searchNeighbors.has(node.id)
              ? 2
              : 1;
    const labelVisible = priority > 1 || (props.labels !== "never" && showLabels && alpha >= 0.3);
    if (!label || !labelVisible) continue;

    labelCandidates.push({
      id: node.id,
      text: label,
      x: viewport.width / 2 + (node.x - camera.x) * camera.k,
      y: viewport.height / 2 + (node.y - camera.y) * camera.k + graphRadius(node) * camera.k + 4,
      priority,
      alpha,
    });
  }

  context.restore();
  context.font = `${font.size}px ${font.family}`;
  context.textAlign = "center";
  context.textBaseline = "top";
  const groupLabelIds = new Set(clusterLabelCandidates.map((label) => label.id));
  const allLabels = [...labelCandidates, ...clusterLabelCandidates];
  const automaticLabels =
    props.labels === "auto"
      ? selectNonOverlappingLabels(
          allLabels,
          (text) => context.measureText(text).width,
          font.size,
          viewport,
        )
      : null;

  for (const label of allLabels) {
    if (automaticLabels && !automaticLabels.has(label.id)) continue;
    if (props.labels === "never" && !groupLabelIds.has(label.id) && label.priority <= 1) continue;
    context.globalAlpha = label.alpha;
    context.lineWidth = 3;
    context.strokeStyle = props.palette.surface;
    context.strokeText(label.text, label.x, label.y);
    context.fillStyle = props.palette.text;
    context.fillText(label.text, label.x, label.y);
  }

  context.globalAlpha = 1;
}

function localPoint(event: PointerEvent | WheelEvent): {
  x: number;
  y: number;
} {
  const rect = canvas.value?.getBoundingClientRect();

  return {
    x: event.clientX - (rect?.left ?? 0),
    y: event.clientY - (rect?.top ?? 0),
  };
}

function pinchState(): { distance: number; x: number; y: number } | null {
  const points = [...pointerPositions.values()];
  const [a, b] = points;
  if (!a || !b) return null;

  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y) || 1,
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

function onPointerDown(event: PointerEvent): void {
  const element = canvas.value;
  if (!element) return;

  cameraTouched = true;
  cameraTween = null;
  element.setPointerCapture(event.pointerId);
  const point = localPoint(event);
  pointerPositions.set(event.pointerId, point);

  if (pointerPositions.size >= 2) {
    pinch = pinchState();
    drag = null;

    return;
  }

  const node = nodeAt(point.x, point.y);
  drag = {
    pointerId: event.pointerId,
    node,
    lastX: point.x,
    lastY: point.y,
    moved: 0,
  };
}

function onPointerMove(event: PointerEvent): void {
  const point = localPoint(event);
  const tracked = pointerPositions.has(event.pointerId);
  if (tracked) pointerPositions.set(event.pointerId, point);

  if (pointerPositions.size >= 2) {
    const next = pinchState();
    if (next && pinch) {
      zoomBy(next.distance / pinch.distance, pinch);
      panBy(next.x - pinch.x, next.y - pinch.y);
      pinch = next;
    } else {
      pinch = next;
    }
    scheduleDraw();

    return;
  }

  if (drag && drag.pointerId === event.pointerId) {
    drag.moved += Math.hypot(point.x - drag.lastX, point.y - drag.lastY);
    if (drag.node) {
      drag.node.fx = worldX(point.x);
      drag.node.fy = worldY(point.y);
      simulation.alphaTarget(0.15).restart();
    } else {
      panBy(point.x - drag.lastX, point.y - drag.lastY);
    }
    drag.lastX = point.x;
    drag.lastY = point.y;
    scheduleDraw();

    return;
  }

  if (!drag) {
    const node = nodeAt(point.x, point.y);
    const nextHover = node?.id ?? null;
    if (nextHover !== hoverId) {
      hoverId = nextHover;
      if (canvas.value) canvas.value.style.cursor = hoverId ? "pointer" : "grab";
      scheduleDraw();
    }
  }
}

function onPointerUp(event: PointerEvent): void {
  pointerPositions.delete(event.pointerId);
  if (pointerPositions.size < 2) pinch = null;

  if (!drag || drag.pointerId !== event.pointerId) return;

  if (drag.node) {
    drag.node.fx = null;
    drag.node.fy = null;
    simulation.alphaTarget(0);
    if (drag.moved < CLICK_SLOP) emit("open", drag.node.id);
  } else if (drag.moved < CLICK_SLOP) {
    emit("select", null);
  }

  drag = null;
}

function onPointerLeave(): void {
  hoverId = null;
  scheduleDraw();
}

function panBy(dx: number, dy: number): void {
  camera.x -= dx / camera.k;
  camera.y -= dy / camera.k;
}

function zoomBy(factor: number, point: { x: number; y: number }): void {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.k * factor));
  if (next === camera.k) return;

  const world = { x: worldX(point.x), y: worldY(point.y) };
  camera.k = next;
  camera.x = world.x - (point.x - viewport.width / 2) / next;
  camera.y = world.y - (point.y - viewport.height / 2) / next;
}

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  cameraTouched = true;
  cameraTween = null;
  const point = localPoint(event);
  zoomBy(Math.exp(-event.deltaY * 0.0015), point);
  scheduleDraw();
}

let observer: ResizeObserver | undefined;

function measure(): void {
  const element = host.value;
  const surface = canvas.value;
  if (!element || !surface) return;

  const rect = element.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  viewport.width = rect.width;
  viewport.height = rect.height;
  viewport.dpr = dpr;
  surface.width = Math.max(1, Math.round(rect.width * dpr));
  surface.height = Math.max(1, Math.round(rect.height * dpr));
  surface.style.width = `${rect.width}px`;
  surface.style.height = `${rect.height}px`;

  // Canvas text does not inherit CSS. Snapshot the host's type once per size
  // change instead of reading computed style every frame. Labels sit a step
  // below chrome text so a zoomed-in graph does not read as a wall of type.
  const styles = getComputedStyle(element);
  font.family = styles.fontFamily || "sans-serif";
  font.size = Math.max(9, Math.round((Number.parseFloat(styles.fontSize) || 13) * 0.72));
  scheduleDraw();
}

onMounted(() => {
  testApi.graphNodePoint = nodePoint;
  measure();
  observer = new ResizeObserver(measure);
  if (host.value) observer.observe(host.value);
  const surface = canvas.value;
  if (!surface) return;

  surface.addEventListener("wheel", onWheel, { passive: false });
  surface.style.cursor = "grab";
});

onBeforeUnmount(() => {
  testApi.graphNodePoint = null;
  observer?.disconnect();
  observer = undefined;
  simulation.stop();
  canvas.value?.removeEventListener("wheel", onWheel);
  if (frame) cancelAnimationFrame(frame);
});

defineExpose({ fit: fitView });
</script>

<template>
  <div
    ref="host"
    class="graph-canvas"
    role="img"
    :aria-label="`${data.nodes.length} nodes, ${data.edges.length} links`"
  >
    <canvas
      ref="canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerLeave"
    />
  </div>
</template>

<style>
.graph-canvas {
  touch-action: none;

  position: relative;

  overflow: hidden;

  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
}

.graph-canvas canvas {
  display: block flow;
}
</style>
