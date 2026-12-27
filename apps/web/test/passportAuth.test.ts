import { describe, expect, it } from "vitest";

import {
  isPassportCallback,
  parsePassportCallback,
  passportLoginUrl,
} from "../src/lib/passportAuth";

describe("@passport login", () => {
  it("builds an authentication URL with callback and state", () => {
    const url = new URL(passportLoginUrl("https://typbase.at/app", "state-1", "fr"));

    expect(`${url.origin}${url.pathname}`).toBe("https://atpassport.net/fr/authentication");
    expect(url.searchParams.get("callback")).toBe("https://typbase.at/app");
    expect(url.searchParams.get("atpstate")).toBe("state-1");
  });

  it("falls back to English for unsupported locales", () => {
    const url = new URL(passportLoginUrl("https://typbase.at/app", "state-1", "zh-CN"));

    expect(url.pathname).toBe("/en/authentication");
  });

  it("accepts a callback with a matching state and handle", () => {
    const params = new URLSearchParams({
      handle: "alice.test",
      username: "alice.test",
      did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
      atpstate: "state-1",
    });

    expect(isPassportCallback(params)).toBe(true);
    expect(parsePassportCallback(params, "state-1")).toBe("alice.test");
  });

  it("falls back to did and rejects missing or mismatched state", () => {
    const params = new URLSearchParams({
      did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
      atpstate: "state-1",
    });

    expect(parsePassportCallback(params, "state-1")).toBe("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(parsePassportCallback(params, "state-2")).toBeNull();
    expect(
      parsePassportCallback(new URLSearchParams({ handle: "alice.test" }), "state-1"),
    ).toBeNull();
  });
});
