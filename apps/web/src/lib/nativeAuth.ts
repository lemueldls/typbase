import type { NativeAuth } from "@typbase/spaces";

import { isTauri } from "@typbase/storage";
import { NATIVE_OAUTH_REDIRECT_URI } from "@typbase/typing";

import { isPassportCallback } from "~/lib/passportAuth";

const CALLBACK_TIMEOUT_MS = 5 * 60_000;

async function waitForParams(
  accept: (params: URLSearchParams) => boolean,
): Promise<URLSearchParams> {
  const { onOpenUrl } = await import("@tauri-apps/plugin-deep-link");

  return await new Promise<URLSearchParams>((resolve, reject) => {
    let unlisten: (() => void) | undefined;
    const timer = setTimeout(() => {
      unlisten?.();
      reject(new Error("Sign-in timed out. Try again."));
    }, CALLBACK_TIMEOUT_MS);

    void onOpenUrl((urls) => {
      const params = paramsOf(urls, accept);
      if (!params) return;
      clearTimeout(timer);
      unlisten?.();
      resolve(params);
    }).then(
      (off) => {
        unlisten = off;
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function createNativeAuth(): NativeAuth | null {
  if (!isTauri()) return null;

  return {
    redirectUri: NATIVE_OAUTH_REDIRECT_URI,

    async open(url) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    },

    async waitForCallback() {
      return await waitForParams(isOAuthResponse);
    },

    async waitForPassportCallback() {
      return await waitForParams(isPassportCallback);
    },

    async takeLaunchCallback() {
      const { getCurrent } = await import("@tauri-apps/plugin-deep-link");
      const urls = await getCurrent().catch(() => null);

      return paramsOf(urls ?? [], isOAuthResponse);
    },
  };
}

/** Response params from any of the delivered URLs, query or fragment. */
function paramsOf(
  urls: readonly string[],
  accept: (params: URLSearchParams) => boolean,
): URLSearchParams | null {
  for (const raw of urls) {
    try {
      const url = new URL(raw);
      const query = new URLSearchParams(url.search);
      if (accept(query)) return query;

      const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
      if (accept(fragment)) return fragment;
    } catch {
      // Not a URL, so ignore it.
    }
  }

  return null;
}

function isOAuthResponse(params: URLSearchParams): boolean {
  return params.has("state") && (params.has("code") || params.has("error"));
}
