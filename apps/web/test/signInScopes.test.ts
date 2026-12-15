import { normalizeSignInScopes, signInScopes } from "@typbase/spaces";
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

  it("keeps space scopes for provider service URLs", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const scopes = await signInScopes("https://bsky.social");

    expect(scopes).toEqual(OAUTH_SCOPES);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requests only the selected subset and drops space scopes on unsupported PDSes", async () => {
    const fetch = fetchFor("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", "https://pds.example", false);
    vi.stubGlobal("fetch", fetch);
    const selected = [
      "atproto",
      "blob:*/*",
      "repo:at.typbase.post",
      "space:at.typbase.workspace?authority=*&collection=*",
    ];

    const scopes = await signInScopes("alice.test", {
      scopes: selected,
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(scopes).toEqual(["atproto", "blob:*/*", "repo:at.typbase.post"]);
  });

  it("skips the PDS probe when no space scope is requested", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const scopes = await signInScopes("alice.test", {
      scopes: ["atproto", "repo:place.wisp.fs"],
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(scopes).toEqual(["atproto", "repo:place.wisp.fs"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps space scopes when a 401 names a missing space credential", async () => {
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);

      if (url.includes("com.atproto.identity.resolveHandle")) {
        return Response.json({ did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" });
      }
      if (url.includes("plc.directory")) {
        return Response.json(
          didDocument("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", "https://blacksky.example"),
        );
      }
      if (url.includes("com.atproto.space.getSpace")) {
        return Response.json(
          { error: "AuthenticationRequired", message: "space credential required" },
          { status: 401 },
        );
      }

      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetch);

    const scopes = await signInScopes("alice.test", {
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(scopes).toEqual(OAUTH_SCOPES);
  });

  it("validates and de-duplicates selected scopes", () => {
    expect(normalizeSignInScopes(["atproto", "atproto", "repo:at.typbase.post"])).toEqual([
      "atproto",
      "repo:at.typbase.post",
    ]);
    expect(() => normalizeSignInScopes(["repo:at.typbase.post"])).toThrow(/atproto/);
    expect(() => normalizeSignInScopes(["atproto", "repo:unknown"])).toThrow(/Unsupported/);
  });
});
