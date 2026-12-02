import { signInScopes } from "@typbase/spaces";
import { OAUTH_SCOPES } from "@typbase/typing";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

function didDocument(did: string, pds: string) {
  return {
    id: did,
    service: [
      {
        id: "#atproto_pds",
        type: "AtprotoPersonalDataServer",
        serviceEndpoint: pds,
      },
    ],
  };
}

function fetchFor(did: string, pds: string, supported: boolean) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);

    if (url.includes("com.atproto.identity.resolveHandle")) {
      return Response.json({ did });
    }
    if (url.includes("plc.directory")) {
      return Response.json(didDocument(did, pds));
    }
    if (url.includes("com.atproto.space.getSpace")) {
      return supported
        ? Response.json({ message: 'Parameter "space" is required' }, { status: 400 })
        : Response.json({ error: "AuthMissing" }, { status: 401 });
    }

    throw new Error(`unexpected fetch: ${url}`);
  });
}

describe("sign-in scopes", () => {
  it("drops space scopes for a PDS that does not serve spaces", async () => {
    const fetch = fetchFor("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", "https://pds.example", false);
    vi.stubGlobal("fetch", fetch);

    const scopes = await signInScopes("alice.test", {
      handleResolver: "https://bsky.social",
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(scopes.some((scope) => scope.startsWith("space:"))).toBe(false);
    expect(scopes).toContain("repo:at.typbase.post");
    expect(scopes).toEqual(OAUTH_SCOPES.filter((scope) => !scope.startsWith("space:")));
  });

  it("keeps space scopes for a spaces PDS", async () => {
    const fetch = fetchFor("did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", "https://spaces.example", true);
    vi.stubGlobal("fetch", fetch);

    const scopes = await signInScopes("did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", {
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(scopes).toEqual(OAUTH_SCOPES);
  });
});
