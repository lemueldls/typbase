import type { TypstRequest } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";
import type { ThemePaletteTokens } from "@typbase/typing";

import { pushToast } from "~/composables/toasts";
import { customFontPayloads, type FontPayload } from "~/lib/customFonts";
import { fontPackPayloads } from "~/lib/fontPacks";
import { themeColorsFromPalette } from "~/lib/rendererPalette";
import { isWasmTrap } from "~/lib/typstRecovery";
import {
  resolveRequestPayloads,
  type RequestPayload,
  type RequestScope,
} from "~/lib/typstRequests";
import { wasmBinaryUrl } from "~/lib/wasmUrl";

/** Request scope that must survive the worker message boundary. */
export interface RenderScope {
  /** Site builds: page ids that exist in the public projection. */
  pageIds?: string[];
  /** Site builds: restrict plugin data to `site.publish` plugins and treat missing pages as errors. */
  site?: boolean;
  /** Page being compiled, for self-embed detection. */
  currentPage?: string | null;
}

export interface RenderWorkerRequest {
  id: number;
  type: "render";
  pagePath: string;
  source: string;
  prelude: string;
  wants: "html" | "pdf" | "svg";
  /** SVG only: merge all pages into a single document. */
  merged?: boolean;
  /** Keep the editor's per-line block spacing instead of natural Typst layout. */
  preserveLines?: boolean;
  /** Frame HTML export content that has no semantic representation. */
  frameUnsupported?: boolean;
  /** Apply Typbase's document rules for headings, links, code, and quotes. */
  documentStyle?: boolean;
  spaceId: string;
  /** Page id for `sys.inputs`. Null for a combined document. */
  pageId?: string | null;
  /** Export palette. The worker installs it so the code-block theme exists. */
  theme?: ThemePaletteTokens;
  /** Effective font families for the export document style. */
  font?: string;
  mathFont?: string | null;
  codeFont?: string | null;
  /** Site builds: restrict resolved workspace data to the page allowlist. */
  scope?: RenderScope;
}

export interface RenderWorkerResponse {
  id: number;
  type: "configure" | "request" | "result" | "insert" | "answer";
  /** Configure: the wasm URL proven to work on the main thread. */
  wasmUrl?: string;
  /** Configure: uploaded workspace faces, which the worker cannot fetch. */
  fonts?: FontPayload[];
  requests?: TypstRequest[];
  payload?: RequestPayload;
  ok?: boolean;
  /** Payloads the main thread inserted for this pass, for the worker's loop. */
  inserted?: number;
  html?: string;
  pdf?: Uint8Array;
  svg?: string[];
  diagnostics?: unknown[];
  error?: string;
}

export interface RenderOutcome {
  html?: string;
  pdf?: Uint8Array;
  svg?: string[];
  diagnostics?: unknown[];
  /** Files the render needed, so a portable project can bundle them. */
  payloads: RequestPayload[];
}

/**
 * A render can idle behind a slow compile. Without a message for this long,
 * assume the worker is wedged and restart it instead of hanging the UI.
 */
const RENDER_IDLE_TIMEOUT_MS = 30_000;

let worker: Worker | undefined;
let nextId = 1;
let requestStore: WorkspaceStore | undefined;
/**
 * Uploaded faces for the worker's world. The worker has no blob store, so the
 * bytes are sent with the configure message.
 */
let renderFonts: FontPayload[] = [];
/** Downloaded language packs, kept apart so a workspace font change cannot drop them. */
let renderFallbackFonts: FontPayload[] = [];
/**
 * Renders share one worker and its request loop. Run them one at a time so a
 * concurrent publish and export cannot interleave request passes.
 */
let renderQueue: Promise<unknown> = Promise.resolve();

export function setPublishRequestStore(store: WorkspaceStore | undefined): void {
  requestStore = store;
}

/**
 * Hands the render worker the workspace's uploaded faces. A change drops the
 * worker: the alternative is reinstalling into a live world, which cannot
 * unload a face and would leave a replaced font in place until the next restart.
 */
export function setRenderFonts(fonts: FontPayload[]): void {
  const same =
    fonts.length === renderFonts.length &&
    fonts.every((font, index) => font.bytes === renderFonts[index]?.bytes);
  if (same) return;

  renderFonts = fonts;
  stopWorker(new Error("Render fonts changed; the worker was restarted."));
}

/**
 * Hands the render worker the device's language packs. Packs change only on a
 * user install, so a restart here is rare.
 */
export function setRenderFallbackFonts(fonts: FontPayload[]): void {
  const same =
    fonts.length === renderFallbackFonts.length &&
    fonts.every((font, index) => font.bytes === renderFallbackFonts[index]?.bytes);
  if (same) return;

  renderFallbackFonts = fonts;
  stopWorker(new Error("Language fonts changed; the worker was restarted."));
}

interface PendingRender {
  resolve: (value: RenderOutcome) => void;
  reject: (reason: unknown) => void;
  payloads: RequestPayload[];
  timer: ReturnType<typeof setTimeout>;
  scope?: RenderScope;
  theme?: ThemePaletteTokens;
}

const pending = new Map<number, PendingRender>();

function keepAlive(entry: PendingRender, id: number): void {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    pending.delete(id);
    stopWorker(new Error("Render timed out; the worker was restarted."));
  }, RENDER_IDLE_TIMEOUT_MS);
}

/**
 * Rejects everything in flight and drops the worker, so the next render gets
 * a fresh instance instead of posting into a dead one.
 */
function stopWorker(reason: Error): void {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.reject(reason);
  }
  pending.clear();
  worker?.terminate();
  worker = undefined;
}

function ensureWorker(): Worker {
  if (worker) return worker;

  worker = new Worker(new URL("../workers/render.worker.ts", import.meta.url), {
    type: "module",
  });
  // The worker cannot re-derive the Vite wasm asset URL reliably (resolution
  // differs between worker contexts and bundlers), so it gets the URL the main
  // thread already loaded successfully.
  worker.postMessage({
    id: 0,
    type: "configure",
    wasmUrl: wasmBinaryUrl,
    fonts: [...renderFonts, ...renderFallbackFonts],
  } satisfies RenderWorkerResponse);

  worker.addEventListener("message", (event: MessageEvent<RenderWorkerResponse>) => {
    const message = event.data;
    const entry = pending.get(message.id);
    if (entry) keepAlive(entry, message.id);

    if (message.type === "request") {
      void answerRequests(message.id, message.requests ?? []);
      return;
    }
    if (message.type !== "result") return;

    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(message.id);
    if (message.ok) {
      entry.resolve({
        html: message.html,
        pdf: message.pdf,
        svg: message.svg,
        diagnostics: message.diagnostics,
        payloads: entry.payloads,
      });
    } else {
      const error = new Error(message.error ?? "Render failed");
      entry.reject(error);

      // A trap killed the worker's wasm instance. Every later render would
      // trap in the same place. Drop the worker so the next render starts
      // clean, and say so, since the export just failed.
      if (isWasmTrap(error)) {
        console.warn("[render] worker engine trapped, restarting:", error.message);
        pushToast({ titleKey: "engine.renderCrashed", variant: "danger", duration: 6000 });
        stopWorker(error);
      }
    }
  });

  worker.addEventListener("error", (event) => {
    const detail = event.message || event.filename || "unknown error";
    console.error("[render] worker error:", event.error ?? detail);
    stopWorker(event.error ?? new Error(`Render worker crashed: ${detail}`));
  });
  worker.addEventListener("messageerror", () => {
    console.error("[render] worker message could not be deserialized");
    stopWorker(new Error("Render worker message failed"));
  });

  return worker;
}

async function answerRequests(id: number, requests: TypstRequest[]): Promise<void> {
  const instance = worker;
  if (!instance) return;
  if (!requestStore) {
    instance.postMessage({
      id,
      type: "answer",
      ok: true,
      inserted: 0,
      error: "Render request store is not configured",
    } satisfies RenderWorkerResponse);
    return;
  }

  let inserted = 0;
  let error: string | undefined;
  try {
    const entry = pending.get(id);
    const rawScope = entry?.scope;
    const scope: RequestScope | undefined = rawScope
      ? {
          site: rawScope.site,
          pageIds: rawScope.pageIds ? new Set(rawScope.pageIds) : undefined,
        }
      : undefined;
    const payloads = await resolveRequestPayloads(
      requests,
      requestStore,
      rawScope?.currentPage ?? null,
      scope,
      {
        typbaseLibPath: entry?.theme
          ? themeColorsFromPalette(entry.theme).typbaseLibPath(
              requestStore.getSettings().font,
              requestStore.getSettings().mathFont,
              requestStore.getSettings().codeFont,
            )
          : undefined,
      },
    );
    for (const payload of payloads) {
      entry?.payloads.push(payload);
      instance.postMessage({ id, type: "insert", payload } satisfies RenderWorkerResponse);
    }
    inserted = payloads.length;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    console.error("[render] resolving requests failed:", cause);
  }

  // Always answer: the worker's loop waits on this, and a throw here would
  // leave it waiting forever.
  instance.postMessage({
    id,
    type: "answer",
    ok: true,
    inserted,
    ...(error ? { error } : {}),
  } satisfies RenderWorkerResponse);
}

export function renderInWorker(input: {
  pagePath: string;
  source: string;
  prelude: string;
  wants: "html" | "pdf" | "svg";
  merged?: boolean;
  preserveLines?: boolean;
  frameUnsupported?: boolean;
  documentStyle?: boolean;
  spaceId: string;
  pageId?: string | null;
  theme?: ThemePaletteTokens;
  scope?: RenderScope;
}): Promise<RenderOutcome> {
  // Every render syncs the workspace's uploaded faces first, so a caller cannot
  // forget and get a document that falls back on a bundled font. The call is
  // cheap when nothing changed: `setRenderFonts` compares and returns.
  const run = renderQueue.then(async () => {
    if (requestStore) setRenderFonts(await customFontPayloads(requestStore));
    setRenderFallbackFonts(await fontPackPayloads());

    return renderOnce(input);
  });
  renderQueue = run.catch(() => undefined);

  return run;
}

async function renderOnce(input: {
  pagePath: string;
  source: string;
  prelude: string;
  wants: "html" | "pdf" | "svg";
  merged?: boolean;
  preserveLines?: boolean;
  frameUnsupported?: boolean;
  documentStyle?: boolean;
  spaceId: string;
  pageId?: string | null;
  theme?: ThemePaletteTokens;
  scope?: RenderScope;
}): Promise<RenderOutcome> {
  const instance = ensureWorker();
  const id = nextId++;

  return new Promise<RenderOutcome>((resolve, reject) => {
    const entry: PendingRender = {
      resolve,
      reject,
      payloads: [],
      timer: undefined as unknown as ReturnType<typeof setTimeout>,
      scope: input.scope ?? { currentPage: input.pageId ?? null },
      theme: input.theme,
    };
    pending.set(id, entry);
    keepAlive(entry, id);
    const settings = requestStore?.getSettings();
    instance.postMessage({
      id,
      type: "render",
      ...input,
      ...(settings
        ? {
            font: settings.font,
            mathFont: settings.mathFont,
            codeFont: settings.codeFont,
          }
        : {}),
    } satisfies RenderWorkerRequest);
  });
}
