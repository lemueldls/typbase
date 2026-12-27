import { resolveCard, listPublisherCards, publishCard } from "@typbase/spaces/card-registry";
import { STARTER_CARD_TEMPLATE } from "@typbase/typing";
import { passwordSession } from "airspace";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { forkCard, installCardUri } from "../../../packages/cli/src/card";

const service = process.env.PDS_SERVICE;
const handle = process.env.PDS_ALICE_HANDLE;
const password = process.env.PDS_ALICE_PASSWORD;
const configured = Boolean(service && handle && password);

describe.skipIf(!configured)("card registry against a test PDS", () => {
  it("publishes, resolves, installs, and forks a card template", async () => {
    const session = await passwordSession({
      service: service!,
      identifier: handle!,
      password: password!,
    });
    const did = session.did;
    const stamp = Date.now();
    const slug = `card-test-${stamp}`;
    const listingUri = `at://${did}/at.typbase.card/${slug}`;

    const published = await publishCard(
      session as unknown as NonNullable<Parameters<typeof publishCard>[0]>,
      did,
      {
        slug,
        version: "0.0.1",
        name: "Registry card test",
        description: "Card test",
        source: STARTER_CARD_TEMPLATE,
        service: service!,
      },
    );
    expect(published.listingUri).toBe(listingUri);

    const resolved = await resolveCard(listingUri, { service: service! });
    expect(resolved.source).toBe(STARTER_CARD_TEMPLATE);
    expect(resolved.release.version).toBe("0.0.1");
    expect(resolved.release.sha256).toBe(published.sha256);

    const catalog = await listPublisherCards(did, service!);
    expect(catalog.some((entry) => entry.uri === listingUri && entry.error === null)).toBe(true);

    const dir = await mkdtemp(path.join(tmpdir(), "typbase-card-install-"));
    try {
      const installed = await installCardUri(listingUri, dir, { service: service! });
      expect(installed.releaseUri).toBe(published.releaseUri);
      expect(await readFile(installed.file, "utf8")).toBe(STARTER_CARD_TEMPLATE);
      const metadata = JSON.parse(await readFile(path.join(dir, "card.json"), "utf8")) as {
        registry?: { listing?: string };
      };
      expect(metadata.registry?.listing).toBe(listingUri);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    const forkSlug = `${slug}-fork`;
    const fork = await forkCard(listingUri, {
      identifier: handle!,
      password: password!,
      service: service!,
      slug: forkSlug,
      name: "Registry card fork",
      version: "0.0.2",
    });
    expect(fork.forkedFrom).toBe(listingUri);
    const forked = await resolveCard(fork.listingUri, { service: service! });
    expect(forked.listing.forkedFrom).toBe(listingUri);
    expect(forked.source).toBe(STARTER_CARD_TEMPLATE);
  }, 60_000);
});
