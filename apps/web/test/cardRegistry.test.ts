import {
  cardSlug,
  cardSourceHash,
  cardSourceSize,
  publishCard,
  resolveCard,
  validateCardSource,
} from "@typbase/spaces";
import { STARTER_CARD_TEMPLATE } from "@typbase/typing";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

describe("card registry helpers", () => {
  it("derives a URL-safe listing rkey", () => {
    expect(cardSlug("My Card!")).toBe("my-card");
    expect(cardSlug("  ")).toBe("card");
  });

  it("validates source size and content", () => {
    expect(validateCardSource(STARTER_CARD_TEMPLATE)).toEqual([]);
    expect(validateCardSource("   ")).toContain("card source is empty");
    expect(validateCardSource("x".repeat(64 * 1024 + 1))[0]).toMatch(/over 65536/);
  });

  it("hashes and measures UTF-8 source bytes", async () => {
    const expected = createHash("sha256").update(STARTER_CARD_TEMPLATE, "utf8").digest("hex");

    expect(cardSourceSize(STARTER_CARD_TEMPLATE)).toBe(
      Buffer.byteLength(STARTER_CARD_TEMPLATE, "utf8"),
    );
    expect(await cardSourceHash(STARTER_CARD_TEMPLATE)).toBe(expected);
  });

  it("rejects malformed publish input before touching the network", async () => {
    const session = {} as Parameters<typeof publishCard>[0];

    await expect(
      publishCard(session, "did:plc:test", {
        slug: "Bad Slug",
        version: "1.0.0",
        name: "Card",
        source: STARTER_CARD_TEMPLATE,
      }),
    ).rejects.toThrow(/slug/);
    await expect(
      publishCard(session, "did:plc:test", {
        slug: "card",
        version: "not-semver",
        name: "Card",
        source: STARTER_CARD_TEMPLATE,
      }),
    ).rejects.toThrow(/semver/);
    await expect(
      publishCard(session, "did:plc:test", {
        slug: "card",
        version: "1.0.0",
        name: "Card",
        source: " ",
      }),
    ).rejects.toThrow(/empty/);
  });

  it("rejects non-card URIs before touching the network", async () => {
    await expect(resolveCard("at://did:plc:test/at.typbase.theme/default")).rejects.toThrow(
      /Not a card listing URI/,
    );
  });
});
