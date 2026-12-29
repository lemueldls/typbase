import type { FileId, TypstRequest, TypstState } from "@typbase/engine";

import type { FontPayload } from "~/lib/customFonts";
import type {
  RenderCardWorkerRequest,
  RenderWorkerRequest,
  RenderWorkerResponse,
} from "~/lib/renderWorker";

import { themeColorsFromPalette } from "~/lib/rendererPalette";
import {
  assertCardSvg,
  assertCardTemplateSource,
  CARD_ICON_FILES,
  CARD_MAIN_FILE,
  CARD_SPACE_ID,
  CARD_TEMPLATE_FILE,
  MAX_CARD_ICON_BYTES,
} from "~/lib/site/cards/typst";
import { setTypstInputs } from "~/lib/typstInputs";
import {
  initTypstState,
  installPayload,
  MAX_REQUEST_PASSES,
  payloadKey,
  requestKey,
} from "~/workers/typstWorkerCore";

/**
 * The wasm asset URL arrives in a configure message. The main thread already
 * loaded it, and worker-side asset resolution is not portable.
 */
let wasmModuleUrl: string | undefined;
/**
 * Uploaded workspace faces. The worker cannot read the blob store, so the
 * bytes ride the configure message and install with the bundled fonts.
 */
let customFonts: FontPayload[] = [];
let state: TypstState | undefined;

async function ensureState(): Promise<TypstState> {
  if (state) return state;
  if (!wasmModuleUrl) throw new Error("Render worker was not configured with a wasm URL");

  state = await initTypstState(wasmModuleUrl);
  for (const font of customFonts) state.installFont(font.bytes);

  return state;
}

let currentId = 0;
interface AnswerResult {
  inserted: number;
  error?: string;
}
let releaseAnswer: ((answer: AnswerResult) => void) | undefined;
/**
 * Request keys already inserted for the current render. A pass that asks
 * only for these has made no progress and must not loop.
 */
let insertedKeys = new Set<string>();
/**
 * Request files inserted for the current render. Query JSON and embedded
 * sources go stale between renders and workspaces, so drop them when the
 * render ends. Blobs are content-addressed and stay cached.
 */
const insertedRenderPaths = new Set<string>();

function cleanupRender(typstState: TypstState | undefined, file: FileId | undefined): void {
  if (!typstState) return;
  for (const path of insertedRenderPaths) {
    typstState.removeFile(typstState.createFileId(path));
  }
  insertedRenderPaths.clear();
  if (file) typstState.removeFile(file);
}

self.addEventListener(
  "message",
  async (event: MessageEvent<RenderWorkerRequest | RenderWorkerResponse>) => {
    const message = event.data;

    if (message.type === "configure") {
      wasmModuleUrl = message.wasmUrl;
      if (message.fonts) customFonts = message.fonts;

      return;
    }

    if (message.type === "insert" && state) {
      const payload = message.payload;
      if (payload) installPayload(state, payload);
      if (payload) insertedKeys.add(payloadKey(payload));
      if (payload && payload.type !== "package") {
        const path = payload.path.replace(/^\/+/, "");
        if (!path.startsWith("typbase/blob/")) insertedRenderPaths.add(payload.path);
      }

      return;
    }

    if (message.type === "answer") {
      const release = releaseAnswer;
      releaseAnswer = undefined;
      release?.({
        inserted: message.inserted ?? 0,
        ...(message.error ? { error: message.error } : {}),
      });

      return;
    }

    if (message.type === "card") {
      currentId = message.id;
      try {
        await renderCard(message);
      } catch (error) {
        post({
          id: currentId,
          type: "result",
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    if (message.type !== "render") return;

    currentId = message.id;
    insertedKeys = new Set();
    const {
      pagePath,
      source,
      prelude,
      wants,
      merged,
      preserveLines,
      frameUnsupported,
      documentStyle,
      spaceId,
      pageId,
      theme,
      font,
      mathFont,
      codeFont,
    } = message;

    let file: FileId | undefined;
    try {
      const typstState = await ensureState();
      setTypstInputs(typstState, {
        pageId,
        workspaceId: spaceId,
        reason: "render",
        target: wants === "html" ? "html" : "paged",
      });
      // renderHtml/renderPdf/renderSvg go through the raw/synth pipeline,
      // which needs a registered SourceContext: a plain file id panics in the
      // prelude.
      file = typstState.createSourceId(pagePath, spaceId);
      const sourceFile = file;
      typstState.insertSource(sourceFile, source);

      // Install the export style so the engine's prelude, code-block theme, and
      // generated stdlib path match the caller prelude.
      if (theme) typstState.setTheme(sourceFile, themeColorsFromPalette(theme));
      if (font !== undefined) typstState.setFont(sourceFile, font);
      if (mathFont !== undefined) typstState.setMathFont(sourceFile, mathFont);
      if (codeFont !== undefined) typstState.setCodeFont(sourceFile, codeFont);
      typstState.setDocumentStyle(sourceFile, documentStyle ?? true);
      const label = `${pagePath} (${wants})`;

      if (wants === "svg") {
        await runPasses(
          () => typstState.renderSvg(sourceFile, source, prelude, merged ?? false, preserveLines),
          (rendered) =>
            post({
              id: currentId,
              type: "result",
              ok: true,
              svg: rendered.pages,
              diagnostics: rendered.diagnostics,
            }),
          label,
        );

        return;
      }

      if (wants === "pdf") {
        if (!typstState.pdfAvailable()) {
          post({
            id: currentId,
            type: "result",
            ok: false,
            error: "This build has no PDF support (rebuild with the pdf feature).",
          });

          return;
        }

        // renderPdf is compiled behind the wasm `pdf` feature and absent
        // from the default build's typings. pdfAvailable() proved the call
        // is safe. RenderPdfResult mirrors the Rust struct.
        const pdfState = typstState as unknown as {
          renderPdf(
            id: FileId,
            text: string,
            prelude: string,
            preserveLines: boolean | undefined,
          ): {
            bytes?: Uint8Array;
            diagnostics?: unknown[];
            requests: TypstRequest[];
          };
        };

        await runPasses(
          () => pdfState.renderPdf(sourceFile, source, prelude, preserveLines),
          (rendered) =>
            post({
              id: currentId,
              type: "result",
              ok: true,
              pdf: rendered.bytes ? new Uint8Array(rendered.bytes) : undefined,
              diagnostics: rendered.diagnostics,
            }),
          label,
        );

        return;
      }

      await runPasses(
        () => typstState.renderHtml(sourceFile, source, prelude, preserveLines, frameUnsupported),
        (rendered) =>
          post({
            id: currentId,
            type: "result",
            ok: true,
            html: rendered.document ?? undefined,
            diagnostics: rendered.diagnostics,
          }),
        label,
      );
    } catch (error) {
      post({
        id: currentId,
        type: "result",
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      cleanupRender(state, file);
    }
  },
);

interface RenderPass {
  requests: TypstRequest[];
}

interface RequestOutcome {
  inserted: number;
  error?: string;
  requests: TypstRequest[];
  repeated: boolean;
}

/**
 * Renders until requests stop coming, then hands the final pass to `settle`.
 * A pass that inserts nothing stops the loop with the requested keys.
 */
async function runPasses<T extends RenderPass>(
  render: () => T,
  settle: (rendered: T) => void,
  label: string,
): Promise<void> {
  let lastRequests: TypstRequest[] = [];

  for (let pass = 0; pass < MAX_REQUEST_PASSES; pass++) {
    const rendered = render();
    lastRequests = rendered.requests;
    if (!lastRequests.length) {
      settle(rendered);

      return;
    }

    const outcome = await requestLoop(lastRequests);
    if (outcome.inserted === 0) {
      const keys = outcome.requests.map(requestKey).join(", ");
      const reason = outcome.repeated
        ? "already-inserted files are still being requested"
        : outcome.error
          ? `request resolution failed: ${outcome.error}`
          : "files or packages could not be resolved";
      post({
        id: currentId,
        type: "result",
        ok: false,
        error: `Render for ${label} stopped after ${pass + 1} pass${pass === 0 ? "" : "es"}: ${reason}. Requests: ${keys}`,
      });

      return;
    }
  }

  const keys = lastRequests.map(requestKey).join(", ") || "none";
  post({
    id: currentId,
    type: "result",
    ok: false,
    error: `Render for ${label} did not converge after ${MAX_REQUEST_PASSES} request passes. Still requesting: ${keys}`,
  });
}

async function requestLoop(requests: TypstRequest[]): Promise<RequestOutcome> {
  const fresh = requests.filter((request) => !insertedKeys.has(requestKey(request)));
  if (!fresh.length) return { inserted: 0, requests, repeated: true };

  postMessage({ id: currentId, type: "request", requests: fresh } satisfies RenderWorkerResponse);

  const answer = await new Promise<AnswerResult>((resolve) => {
    releaseAnswer = resolve;
  });

  return {
    inserted: answer.inserted,
    ...(answer.error ? { error: answer.error } : {}),
    requests: fresh,
    repeated: false,
  };
}

async function renderCard(message: RenderCardWorkerRequest): Promise<void> {
  assertCardTemplateSource(message.template);
  if (message.icon && message.icon.length > MAX_CARD_ICON_BYTES) {
    throw new Error("Card icon is too large.");
  }

  const typstState = await ensureState();

  const template = typstState.createFileId(CARD_TEMPLATE_FILE);
  typstState.insertSource(template, message.template);
  if (message.icon?.length) {
    const iconFile = CARD_ICON_FILES[message.iconFormat ?? "svg"];
    if (!iconFile) throw new Error("Unsupported card icon format.");
    const icon = typstState.createFileId(iconFile);
    typstState.insertFile(icon, message.icon);
  }

  const file = typstState.createSourceId(CARD_MAIN_FILE, CARD_SPACE_ID);
  typstState.setDocumentStyle(file, false);
  typstState.insertSource(file, message.source);
  const rendered = typstState.renderSvg(file, message.source, "", false, false);

  if (rendered.requests.length) {
    throw new Error(
      `Card templates cannot request workspace files or packages: ${rendered.requests.map(requestLabel).join(", ")}`,
    );
  }
  const error = firstRenderError(rendered.diagnostics);
  if (error) throw new Error(error);
  if (rendered.pages.length !== 1) {
    throw new Error(
      rendered.pages.length
        ? "Card templates must render one page."
        : "Card template produced no page.",
    );
  }

  const svg = rendered.pages[0]!;
  assertCardSvg(svg);
  post({ id: currentId, type: "result", ok: true, svg: [svg] });
}

function firstRenderError(diagnostics: unknown[] | undefined): string | null {
  for (const entry of diagnostics ?? []) {
    const diagnostic = entry as { severity?: string; message?: string };
    if (diagnostic.severity === "error" && diagnostic.message) return diagnostic.message;
  }

  return null;
}

function requestLabel(request: TypstRequest): string {
  return request.type === "package"
    ? `${request.value.namespace}/${request.value.name}:${request.value.version}`
    : request.value;
}

function post(response: RenderWorkerResponse): void {
  (self as unknown as Worker).postMessage(response);
}
