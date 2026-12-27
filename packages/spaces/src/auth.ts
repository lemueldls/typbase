import type { BrowserOAuthClient, OAuthSession } from "@atproto/oauth-client-browser";
import type { BrowserOAuth } from "airspace/oauth/browser";

import { createDidResolver, extractPdsUrl, isAtprotoDid } from "@atproto-labs/did-resolver";
import {
  OAUTH_CLIENT_NAME,
  OAUTH_METADATA_PATH,
  OAUTH_REDIRECT_PATH,
  OAUTH_SCOPES,
} from "@typbase/typing";
import { createBrowserOAuth } from "airspace/oauth/browser";

export interface SessionIdentity {
  did: string;
  handle: string | null;
  pdsUrl: string;
}

/** atproto service that resolves handles (a PDS) when none is configured. */
export const DEFAULT_HANDLE_RESOLVER = "https://bsky.social";

export interface PdsLookupOptions {
  /** Service that answers resolveHandle. Defaults to bsky.social. */
  handleResolver?: string;
  /** Development PDSes use a local PLC directory. Production uses plc.directory. */
  plcDirectoryUrl?: string | URL;
  /** Allow a loopback PDS and an http did:web document. */
  allowHttp?: boolean;
  /** Test seam; defaults to global fetch. */
  fetch?: typeof globalThis.fetch;
}

/** Resolve a handle or DID to the PDS that will run the sign-in. */
async function resolvePds(
  identifier: string,
  options: PdsLookupOptions = {},
): Promise<string | null> {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  let did = identifier.trim();
  if (!did) return null;

  if (!did.startsWith("did:")) {
    const handleResolver = (options.handleResolver ?? DEFAULT_HANDLE_RESOLVER).replace(/\/+$/, "");
    const query = new URLSearchParams({ handle: did });
    const response = await fetcher(
      `${handleResolver}/xrpc/com.atproto.identity.resolveHandle?${query.toString()}`,
      { signal: AbortSignal.timeout(5_000) },
    );
    if (!response.ok) return null;

    const body = (await response.json()) as { did?: unknown };
    if (typeof body.did !== "string") return null;
    did = body.did;
  }

  if (!isAtprotoDid(did)) return null;

  const resolver = createDidResolver({
    fetch: fetcher,
    allowHttp: options.allowHttp ?? false,
    ...(options.plcDirectoryUrl ? { plcDirectoryUrl: options.plcDirectoryUrl } : {}),
  });
  const document = await resolver.resolve(did);

  return extractPdsUrl(document).toString();
}

/**
 * Whether the PDS serves permissioned spaces. `null` means the probe could not
 * tell, so the authorization request keeps space scopes and the callback retry
 * drops them if the server rejects the scope.
 */
async function supportsSpaces(service: string): Promise<boolean | null> {
  try {
    const response = await fetch(new URL("/xrpc/com.atproto.space.getSpace", service), {
      signal: AbortSignal.timeout(5_000),
      redirect: "error",
    });
    const body = await response.text().catch(() => "");
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return /space/i.test(body);
    }
    if (response.status === 404) return false;

    return null;
  } catch {
    return null;
  }
}

/** Validate and de-duplicate a requested scope subset. `atproto` is mandatory. */
export function normalizeSignInScopes(requested?: readonly string[]): string[] {
  if (!requested) return [...OAUTH_SCOPES];

  const allowed = new Set(OAUTH_SCOPES);
  const scopes: string[] = [];
  for (const raw of requested) {
    const scope = raw.trim();
    if (!scope || scopes.includes(scope)) continue;
    if (!allowed.has(scope)) throw new TypeError(`Unsupported sign-in scope: ${scope}`);
    scopes.push(scope);
  }
  if (!scopes.includes("atproto")) {
    throw new TypeError('Sign-in scopes must include "atproto".');
  }

  return scopes;
}

/**
 * A stock PDS fails the whole authorization if the requested scope names a
 * space type it cannot look up. Ask for space scopes only when the PDS serves
 * spaces; publishing scopes still apply either way.
 */
export async function signInScopes(
  identifier: string,
  options: PdsLookupOptions & { scopes?: readonly string[] } = {},
): Promise<readonly string[]> {
  const requested = normalizeSignInScopes(options.scopes);
  if (!requested.some((scope) => scope.startsWith("space:"))) return requested;

  // Provider URLs can be entryways without a PDS to probe. Keep space scopes:
  // a PDS that rejects them triggers the callback retry without spaces.
  if (/^https?:\/\//i.test(identifier.trim())) return requested;

  try {
    const service = await resolvePds(identifier, options);
    if (service && (await supportsSpaces(service)) === false) {
      return scopesWithoutSpaces(requested);
    }
  } catch {
    // A probe that cannot run leaves the requested scopes to the PDS.
  }

  return requested;
}

/**
 * Whether an account's PDS serves spaces. `null` when its DID or PDS cannot be
 * resolved, so callers can choose to allow an invite without a probe.
 */
export async function accountServesSpaces(
  identifier: string,
  options: PdsLookupOptions = {},
): Promise<boolean | null> {
  try {
    const service = await resolvePds(identifier, options);
    return service ? await supportsSpaces(service) : null;
  } catch {
    return null;
  }
}

const PENDING_SIGN_IN_KEY = "typbase:oauth:pending";
const SPACE_RETRY_KEY = "typbase:oauth:spaceRetry";

export interface SignInOptions {
  /** Open the provider's account creation flow when supported. */
  prompt?: "create";
  /** Subset of `OAUTH_SCOPES` to request. Defaults to all supported scopes. */
  scopes?: readonly string[];
}

interface PendingSignIn {
  identifier: string;
  prompt?: "create";
  scopes?: readonly string[];
}

function scopesWithoutSpaces(scopes: readonly string[] = OAUTH_SCOPES): string[] {
  return scopes.filter((scope) => !scope.startsWith("space:"));
}

function readSession(key: string): string | null {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string): void {
  try {
    globalThis.sessionStorage?.setItem(key, value);
  } catch {
    // A blocked session store only loses automatic retry, not sign-in.
  }
}

function removeSession(key: string): void {
  try {
    globalThis.sessionStorage?.removeItem(key);
  } catch {
    // A blocked session store only loses automatic retry, not sign-in.
  }
}

function readPendingSignIn(): PendingSignIn | null {
  const raw = readSession(PENDING_SIGN_IN_KEY);
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "identifier" in parsed &&
      typeof parsed.identifier === "string"
    ) {
      const prompt = "prompt" in parsed && parsed.prompt === "create" ? "create" : undefined;
      const scopes =
        "scopes" in parsed && Array.isArray(parsed.scopes)
          ? parsed.scopes.filter((scope): scope is string => typeof scope === "string")
          : undefined;

      return {
        identifier: parsed.identifier,
        ...(prompt ? { prompt } : {}),
        ...(scopes?.length ? { scopes } : {}),
      };
    }
  } catch {
    // Older tabs stored the bare identifier.
  }

  return { identifier: raw };
}

function writePendingSignIn(pending: PendingSignIn): void {
  writeSession(PENDING_SIGN_IN_KEY, JSON.stringify(pending));
}

/** A provider callback rejection, shown to the person who tried to sign in. */
export class OAuthSignInError extends Error {
  override name = "OAuthSignInError";
}

function callbackError(params: URLSearchParams): string | null {
  const code = params.get("error")?.trim();
  if (!code) return null;

  const description = params.get("error_description")?.trim();

  return description || `Authorization failed (${code}).`;
}

/**
 * How a native shell hands OAuth responses back to the app. `redirectUri` must
 * be one of the redirect URIs in the client metadata the shell uses.
 */
export interface NativeAuth {
  redirectUri: NativeRedirectUri;
  /** Open the authorization URL outside the webview (system browser). */
  open(url: string): Promise<void>;
  /** Resolve with the OAuth response params when the OS returns to the app. */
  waitForCallback(): Promise<URLSearchParams>;
  /** Resolve with an @passport response (atpstate plus handle or did) from the deep link. */
  waitForPassportCallback?(): Promise<URLSearchParams>;
  /** Response params from the URL that launched the app, when there are any. */
  takeLaunchCallback?(): Promise<URLSearchParams | null>;
}

/** A private-use (RFC 8252) or HTTPS redirect URI, as the OAuth client types them. */
export type NativeRedirectUri = `${string}.${string}:/${string}` | `https://${string}`;

export interface SessionManagerOptions {
  /** Dev-only: let the client talk HTTP and did:web endpoints. */
  allowHttp?: boolean;
  /** Dev-only: local PLC directory (self-hosted PDS development). */
  plcDirectoryUrl?: string;
  /** atproto service that resolves handles (a PDS). Defaults to bsky.social. */
  handleResolver?: string;
  /** Native shell callback handling. Omit on the web. */
  nativeAuth?: NativeAuth;
  /**
   * Native client metadata document URL. Required with `nativeAuth`: the
   * document lives on the deployed origin, which the dev webview is not.
   */
  clientId?: string;
}

export interface NativeClientOptions {
  clientId: string;
  responseMode: "fragment";
  allowHttp: boolean;
  handleResolver: string;
  plcDirectoryUrl?: string;
}

/**
 * Options for the native `BrowserOAuthClient`. The shell builds that client
 * itself instead of going through airspace's browser entrypoint, so the
 * handle-resolver default airspace applies has to be applied here too.
 * Without a resolver the client throws before it can build an authorization
 * URL, which surfaces as an account-not-found error at sign-in.
 */
export function nativeClientOptions(input: {
  clientId: string;
  allowHttp: boolean;
  handleResolver?: string;
  plcDirectoryUrl?: string;
}): NativeClientOptions {
  return {
    clientId: input.clientId,
    responseMode: "fragment",
    allowHttp: input.allowHttp,
    handleResolver: input.handleResolver ?? DEFAULT_HANDLE_RESOLVER,
    ...(input.plcDirectoryUrl ? { plcDirectoryUrl: input.plcDirectoryUrl } : {}),
  };
}

/** 127.0.0.1 form of a loopback app URL, for the sign-in guard message. */
export function loopbackAppUrl(appUrl: string): string {
  const url = new URL(appUrl);
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  if (url.pathname === "/" || url.pathname === "") url.pathname = OAUTH_REDIRECT_PATH;

  return url.toString();
}

export class SessionManager {
  private oauth: BrowserOAuth | undefined;
  private nativeClient: BrowserOAuthClient | undefined;
  private restoring = false;
  private currentDid: string | null = null;

  constructor(
    private readonly appUrl: string,
    private readonly onSession: (session: SessionIdentity | null) => void,
    private readonly options: SessionManagerOptions = {},
  ) {}

  /** True when the page origin is a loopback HTTP origin (dev). */
  private isLoopback(): boolean {
    try {
      return new URL(this.appUrl).protocol === "http:";
    } catch {
      return false;
    }
  }

  /** A localhost page cannot finish a loopback sign-in (the redirect lands on 127.0.0.1). */
  private needsLoopbackIp(): boolean {
    try {
      return this.isLoopback() && new URL(this.appUrl).hostname === "localhost";
    } catch {
      return false;
    }
  }

  private allowHttp(): boolean {
    return this.options.allowHttp ?? this.isLoopback();
  }

  /** Web OAuth through airspace's browser entrypoint. */
  private async webOAuth(): Promise<BrowserOAuth> {
    if (!this.oauth) {
      this.oauth = await createBrowserOAuth({
        baseUrl: this.appUrl,
        redirectPath: OAUTH_REDIRECT_PATH,
        name: OAUTH_CLIENT_NAME,
        scopes: OAUTH_SCOPES,
        metadataPath: OAUTH_METADATA_PATH,
        responseMode: "fragment",
        allowHttp: this.allowHttp(),
        handleResolver: this.options.handleResolver ?? DEFAULT_HANDLE_RESOLVER,
        ...(this.options.plcDirectoryUrl ? { plcDirectoryUrl: this.options.plcDirectoryUrl } : {}),
      });
    }

    return this.oauth;
  }

  /** Native shells use a private-use redirect, which airspace cannot express. */
  private async nativeOAuth(): Promise<BrowserOAuthClient> {
    if (!this.nativeClient) {
      const clientId = this.options.clientId;
      if (!clientId) {
        throw new Error("Native sign-in needs a client metadata document URL.");
      }
      if (!clientId.startsWith("https:")) {
        throw new Error(
          `Native sign-in needs an https client metadata document, got ${clientId}. Set the deployed app URL.`,
        );
      }

      const { BrowserOAuthClient } = await import("@atproto/oauth-client-browser");
      this.nativeClient = await BrowserOAuthClient.load(
        nativeClientOptions({
          clientId,
          allowHttp: this.allowHttp(),
          handleResolver: this.options.handleResolver,
          plcDirectoryUrl: this.options.plcDirectoryUrl,
        }),
      );
    }

    return this.nativeClient;
  }

  /**
   * Restores a persisted session (or completes a login callback if the URL
   * has oauth params). Returns null when nobody is signed in.
   */
  async restore(webCallback?: URLSearchParams): Promise<OAuthSession | null> {
    if (this.restoring) return null;

    const native = this.options.nativeAuth;
    if (native?.takeLaunchCallback) {
      // The app was opened by the OS with an OAuth response (cold start).
      const params = await native.takeLaunchCallback();
      if (params) return await this.completeNativeCallback(params);
    } else if (this.needsLoopbackIp()) {
      return null;
    }

    this.restoring = true;
    try {
      let session: OAuthSession | null = null;
      if (native) {
        const client = await this.nativeOAuth();
        session = (await client.init())?.session ?? null;
      } else {
        const oauth = await this.webOAuth();
        if (webCallback) await this.retryWithoutSpaces(oauth, webCallback);
        session = webCallback
          ? (await oauth.client.initCallback(webCallback)).session
          : ((await oauth.init())?.session ?? null);
      }
      removeSession(PENDING_SIGN_IN_KEY);
      removeSession(SPACE_RETRY_KEY);
      this.notify(session);

      return session;
    } finally {
      this.restoring = false;
    }
  }

  /**
   * A PDS can support spaces but still reject the authorization when its OAuth
   * server cannot resolve the app's space declaration. Retry once without space
   * scopes, so sign-in and publishing work while sync stays off.
   */
  private async retryWithoutSpaces(oauth: BrowserOAuth, params: URLSearchParams): Promise<void> {
    const message = callbackError(params);
    if (!message) return;

    const description = params.get("error_description") ?? "";
    if (params.get("error") === "invalid_scope" && /space/i.test(description)) {
      const pending = readPendingSignIn();
      if (pending && readSession(SPACE_RETRY_KEY) !== "1") {
        writeSession(SPACE_RETRY_KEY, "1");
        try {
          await this.webSignIn(
            oauth,
            pending.identifier,
            scopesWithoutSpaces(normalizeSignInScopes(pending.scopes)),
            {
              ...(pending.prompt ? { prompt: pending.prompt } : {}),
            },
          );
        } catch (cause) {
          removeSession(PENDING_SIGN_IN_KEY);
          removeSession(SPACE_RETRY_KEY);
          throw new OAuthSignInError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    }

    removeSession(PENDING_SIGN_IN_KEY);
    removeSession(SPACE_RETRY_KEY);
    throw new OAuthSignInError(message);
  }

  private async webSignIn(
    oauth: BrowserOAuth,
    identifier: string,
    scopes: readonly string[],
    options: SignInOptions = {},
  ): Promise<OAuthSession> {
    if (options.prompt) {
      return await oauth.client.signInRedirect(identifier, {
        scope: scopes.join(" "),
        prompt: options.prompt,
      });
    }

    return await oauth.signIn(identifier, { scopes });
  }

  /**
   * Full-page redirect flow on the web. System browser + deep link on native.
   * The web promise only settles if the user navigates back. The callback is
   * completed by `restore()` on the next load.
   */
  async login(identifier: string, options: SignInOptions = {}): Promise<OAuthSession> {
    const native = this.options.nativeAuth;
    if (!native && this.needsLoopbackIp()) {
      throw new Error(
        `Loopback sign-in runs on the IP literal: open ${loopbackAppUrl(this.appUrl)} and sign in there.`,
      );
    }

    const scopes = await signInScopes(identifier, {
      handleResolver: this.options.handleResolver,
      plcDirectoryUrl: this.options.plcDirectoryUrl,
      allowHttp: this.allowHttp(),
      scopes: options.scopes,
    });

    writePendingSignIn({
      identifier,
      scopes,
      ...(options.prompt ? { prompt: options.prompt } : {}),
    });
    removeSession(SPACE_RETRY_KEY);

    if (native) {
      const client = await this.nativeOAuth();
      const scope = scopes.join(" ");
      // Register the listener before opening the browser so a fast redirect is
      // not missed.
      const authorization = await client.authorize(identifier, {
        scope,
        redirect_uri: native.redirectUri,
        ...(options.prompt ? { prompt: options.prompt } : {}),
      });
      const response = native.waitForCallback();
      await native.open(authorization.href);

      return await this.completeNativeCallback(await response);
    }

    const oauth = await this.webOAuth();

    return await this.webSignIn(oauth, identifier, scopes, options);
  }

  /** Restore one of the other sessions the OAuth client has kept. */
  async restoreAccount(did: string): Promise<OAuthSession> {
    const native = this.options.nativeAuth;
    let session: OAuthSession;
    if (native) {
      const client = await this.nativeOAuth();
      session = await client.restore(did);
    } else {
      const oauth = await this.webOAuth();
      session = await oauth.restore(did);
    }
    this.notify(session);

    return session;
  }

  /** Revoke one stored session without changing the active one. */
  async revoke(did: string): Promise<void> {
    const activeDid = this.currentDid;
    let failure: unknown;
    try {
      const native = this.options.nativeAuth;
      if (native) {
        const client = await this.nativeOAuth();
        await client.revoke(did);
      } else {
        const oauth = await this.webOAuth();
        await oauth.revoke(did);
      }
    } catch (error) {
      failure = error;
    }

    if (failure) {
      // The browser client drops the active marker before the network revoke,
      // so put the active session back when the revoke did not go through.
      if (activeDid) await this.pinActive(activeDid);
    } else if (activeDid === did) {
      this.notify(null);
    } else if (activeDid) {
      await this.pinActive(activeDid);
    }

    if (failure) throw failure;
  }

  /**
   * @atproto/oauth-client-browser.revoke drops the active-session marker even
   * when the revoked session is not the active one. Restore the active session
   * without refreshing so a reload still finds it.
   */
  private async pinActive(did: string): Promise<void> {
    try {
      const native = this.options.nativeAuth;
      if (native) {
        const client = await this.nativeOAuth();
        await client.restore(did, false);
      } else {
        const oauth = await this.webOAuth();
        await oauth.client.restore(did, false);
      }
    } catch {
      // The current session keeps working this run. A reload restores it only
      // if the marker survived; otherwise the user signs in again.
    }
  }

  async signOut(): Promise<void> {
    if (this.currentDid) await this.revoke(this.currentDid);
    else this.notify(null);
  }

  private async completeNativeCallback(params: URLSearchParams): Promise<OAuthSession> {
    const message = callbackError(params);
    if (message) {
      removeSession(PENDING_SIGN_IN_KEY);
      removeSession(SPACE_RETRY_KEY);
      throw new OAuthSignInError(message);
    }

    const native = this.options.nativeAuth!;
    const client = await this.nativeOAuth();
    const { session } = await client.initCallback(params, native.redirectUri);
    removeSession(PENDING_SIGN_IN_KEY);
    removeSession(SPACE_RETRY_KEY);
    this.notify(session);

    return session;
  }

  private notify(session: OAuthSession | null): void {
    this.currentDid = session?.did ?? null;
    // pdsUrl is resolved lazily via DID documents: the OAuth client has no
    // authoritative service endpoint on the session's metadata.
    this.onSession(session ? { did: session.did, handle: null, pdsUrl: "" } : null);
  }
}
