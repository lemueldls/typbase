/**
 * The OAuth response arrives in the URL fragment, but the app router runs
 * before Atproto boots and rewrites the location. An inline head script copies
 * the params to this global before the router can remove them.
 */
export function takeOAuthCallback(): URLSearchParams | null {
  if (typeof window === "undefined") return null;
  const raw = window.__typbaseOauthCallback;
  if (!raw) return null;
  delete window.__typbaseOauthCallback;
  const params = new URLSearchParams(raw);
  if (!params.has("state") || !(params.has("code") || params.has("error"))) return null;

  try {
    const url = new URL(window.location.href);
    if (url.hash) {
      const hash = new URLSearchParams(url.hash.slice(1));
      if (hash.has("state")) {
        url.hash = "";
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
      }
    }
  } catch {
    // A URL that cannot be cleaned still has its callback in memory.
  }

  return params;
}
