/** Public AppView used for unauthenticated identity lookups. */
export const PUBLIC_APPVIEW_URL = "https://public.api.bsky.app";

export interface ResolveDidOptions {
  /** Service that answers `com.atproto.identity.resolveHandle`. Defaults to the public AppView. */
  handleResolver?: string;
  /** Test seam; defaults to global fetch. */
  fetch?: typeof globalThis.fetch;
  /** Abort the handle lookup after this many milliseconds. */
  timeoutMs?: number;
}

/** Resolves a handle or DID to an atproto DID. Returns null when the handle does not resolve. */
export async function resolveDid(
  identifier: string,
  options: ResolveDidOptions = {},
): Promise<string | null> {
  const value = identifier.trim();
  if (!value) return null;
  if (value.startsWith("did:")) return value;

  const fetcher = (options.fetch ?? globalThis.fetch).bind(globalThis);
  const resolver = (options.handleResolver ?? PUBLIC_APPVIEW_URL).replace(/\/+$/, "");
  const query = new URLSearchParams({ handle: value });
  const response = await fetcher(
    `${resolver}/xrpc/com.atproto.identity.resolveHandle?${query.toString()}`,
    { signal: AbortSignal.timeout(options.timeoutMs ?? 5_000) },
  );
  if (!response.ok) return null;

  const body = (await response.json()) as { did?: unknown };

  return typeof body.did === "string" ? body.did : null;
}
