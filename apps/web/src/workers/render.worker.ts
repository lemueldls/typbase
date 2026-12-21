import type { TypstRequest } from "@typbase/engine";
import type { TypstState } from "@typbase/engine";

import type { FontPayload } from "~/lib/customFonts";
import type { RenderWorkerRequest, RenderWorkerResponse } from "~/lib/renderWorker";

import { themeColorsFromPalette } from "~/lib/rendererPalette";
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
      const file = typstState.createSourceId(pagePath, spaceId);
      typstState.insertSource(file, source);

      // Install the export style so the engine's prelude, code-block theme, and
      // generated stdlib path match the caller prelude.
      if (theme) typstState.setTheme(file, themeColorsFromPalette(theme));
      if (font !== undefined) typstState.setFont(file, font);
      if (mathFont !== undefined) typstState.setMathFont(file, mathFont);
      if (codeFont !== undefined) typstState.setCodeFont(file, codeFont);
      typstState.setDocumentStyle(file, documentStyle ?? true);
      const label = `${pagePath} (${wants})`;

      if (wants === "svg") {
        await runPasses(
          () => typstState.renderSvg(file, source, prelude, merged ?? false, preserveLines),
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
            id: typeof file,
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
          () => pdfState.renderPdf(file, source, prelude, preserveLines),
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
        () => typstState.renderHtml(file, source, prelude, preserveLines, frameUnsupported),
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

function post(response: RenderWorkerResponse): void {
  (self as unknown as Worker).postMessage(response);
}
