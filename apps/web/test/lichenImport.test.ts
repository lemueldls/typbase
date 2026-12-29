import { describe, expect, it } from "vitest";

import { readLichenWiki } from "../src/lib/import/lichen";
import { buildImportPlan } from "../src/lib/import/plan";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("lichen import", () => {
  it("reads a public wiki, notes, links, and blobs", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fetch = async function (this: unknown, input: RequestInfo | URL): Promise<Response> {
      expect(this).toBe(globalThis);
      const url = new URL(String(input));
      if (url.host === "public.api.bsky.app") return json({ did: "did:plc:me" });
      if (url.pathname.endsWith("wiki.lichen.getWiki")) {
        return json({
          uri: "at://did:plc:me/wiki.lichen.wiki/notes",
          did: "did:plc:me",
          slug: "notes",
          name: "Notes",
          description: "Wiki",
          language: "en",
          homeSlug: "home",
          noteCount: 2,
          updatedAt: "2026-01-01T00:00:00.000Z",
        });
      }
      if (url.pathname.endsWith("wiki.lichen.listNotes")) {
        return json({
          notes: [
            {
              uri: "at://did:plc:me/wiki.lichen.note/n1",
              slug: "home",
              title: "Home",
              latestRevisionUri: "at://did:plc:me/wiki.lichen.noteRevision/r1",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
            {
              uri: "at://did:plc:me/wiki.lichen.note/n2",
              slug: "target",
              title: "Target",
              latestRevisionUri: "at://did:plc:me/wiki.lichen.noteRevision/r2",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        });
      }
      if (url.pathname.endsWith("wiki.lichen.getNote")) {
        const slug = url.searchParams.get("slug");
        if (slug === "home") {
          return json({
            uri: "at://did:plc:me/wiki.lichen.note/n1",
            wiki: "at://did:plc:me/wiki.lichen.wiki/notes",
            did: "did:plc:me",
            slug: "home",
            title: "Home",
            content: "See [[target]].\n\n![pic](/blob/did:plc:me/bafy)\n",
            latestRevisionUri: "at://did:plc:me/wiki.lichen.noteRevision/r1",
          });
        }
        return json({
          uri: "at://did:plc:me/wiki.lichen.note/n2",
          wiki: "at://did:plc:me/wiki.lichen.wiki/notes",
          did: "did:plc:me",
          slug: "target",
          title: "Target",
          content: "# Target\n\nBody.\n",
          latestRevisionUri: "at://did:plc:me/wiki.lichen.noteRevision/r2",
        });
      }
      if (url.pathname.startsWith("/blob/")) {
        return new Response(png, { headers: { "content-type": "image/png" } });
      }
      return json({ error: "NotFound", message: url.pathname }, 404);
    };

    const bundle = await readLichenWiki("https://lichen.wiki/@me/notes", { fetch });
    expect(bundle.name).toBe("Notes");
    expect(bundle.language).toBe("en");
    expect(bundle.notes.map((note) => note.slug)).toEqual(["home", "target"]);
    expect(bundle.assets).toHaveLength(1);
    expect(bundle.assets[0]?.sourcePath).toBe("/blob/did:plc:me/bafy");
    expect(bundle.homeKey).toBe("lichen:home");
    const plan = await buildImportPlan(bundle);
    expect(plan.homeKey).toBe("lichen:home");
    expect(plan.pages.map((page) => page.path)).toEqual(["pages/home.typ", "pages/target.typ"]);
  });
});
