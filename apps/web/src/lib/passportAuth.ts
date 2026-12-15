const PASSPORT_STATE_KEY = "typbase:oauth:passport";
const PASSPORT_LOCALES = new Set(["en", "es", "fr", "de", "ja"]);
const PASSPORT_CALLBACK_KEYS = ["handle", "username", "did", "pdsurl", "atpstate"] as const;

function passportLocale(locale: string): string {
  const base = locale.split("-")[0]?.toLowerCase() ?? "en";

  return PASSPORT_LOCALES.has(base) ? base : "en";
}

export function passportLoginUrl(callbackUrl: string, state: string, locale = "en"): string {
  const query = new URLSearchParams({ callback: callbackUrl, atpstate: state });

  return `https://atpassport.net/${passportLocale(locale)}/authentication?${query.toString()}`;
}

export function isPassportCallback(params: URLSearchParams): boolean {
  return (
    params.has("atpstate") && (params.has("handle") || params.has("username") || params.has("did"))
  );
}

export function parsePassportCallback(
  params: URLSearchParams,
  expectedState: string | null,
): string | null {
  if (!expectedState || params.get("atpstate") !== expectedState) return null;

  const identifier = params.get("handle") || params.get("username") || params.get("did") || "";

  return identifier.trim() || null;
}

/** Store the CSRF state and return the @passport authentication URL. */
export function issuePassportLogin(callbackUrl: string, locale: string): string {
  const state = crypto.randomUUID();
  try {
    globalThis.sessionStorage?.setItem(PASSPORT_STATE_KEY, state);
  } catch {
    throw new Error("@passport sign-in needs session storage.");
  }

  return passportLoginUrl(callbackUrl, state, locale);
}

function takeStoredState(): string | null {
  try {
    const state = globalThis.sessionStorage?.getItem(PASSPORT_STATE_KEY) ?? null;
    globalThis.sessionStorage?.removeItem(PASSPORT_STATE_KEY);

    return state;
  } catch {
    return null;
  }
}

/** Consume a callback from either the URL (web) or a native deep link. */
export function consumePassportCallback(params: URLSearchParams): string | null {
  return parsePassportCallback(params, takeStoredState());
}

export function takePassportCallback(): string | null {
  if (typeof window === "undefined") return null;

  const params = new URLSearchParams(window.location.search);
  if (!isPassportCallback(params)) return null;

  const identifier = consumePassportCallback(params);
  try {
    const url = new URL(window.location.href);
    for (const key of PASSPORT_CALLBACK_KEYS) url.searchParams.delete(key);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // A URL that cannot be cleaned still returns the chosen identifier.
  }

  return identifier;
}
