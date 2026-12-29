import {
  applyLichenDiff,
  createLichenClient,
  createLichenDiff,
  isSafeLichenSlug,
  lichenBlobRef,
  lichenSlug,
  putLichenNote,
  putLichenRevision,
  putLichenWiki,
  uniqueLichenSlug,
} from "@typbase/spaces";
import { describe, expect, it } from "vitest";

describe("Lichen diff", () => {
  it("round-trips patches", () => {
    const oldText = "Hello\nworld\n";
    const newText = "Hello\nLichen world\n\nSecond paragraph.\n";
    const patch = createLichenDiff(oldText, newText);

    expect(applyLichenDiff(oldText, patch)).toBe(newText);
    expect(createLichenDiff("", "first revision")).not.toBe("");
  });

  it("handles unicode and empty input", () => {
    const patch = createLichenDiff("", "ノート 📝\n");
    expect(applyLichenDiff("", patch)).toBe("ノート 📝\n");
  });
});

describe("Lichen slugs", () => {
  it("produces safe lowercase slugs and unique suffixes", () => {
    expect(lichenSlug("Hello, World!")).toBe("hello-world");
    expect(lichenSlug("ノート 1")).toBe("ノート-1");
    expect(isSafeLichenSlug("hello-world")).toBe(true);
    expect(isSafeLichenSlug("hello/world")).toBe(false);
    expect(isSafeLichenSlug("")).toBe(false);
    expect(uniqueLichenSlug("Home", new Set(["home"]))).toBe("home-2");
    expect(uniqueLichenSlug("_sidebar", new Set())).toBe("sidebar");
  });
});

describe("Lichen client", () => {
  it("reads wikis and translates note errors", async () => {
    const calls: string[] = [];
    const client = createLichenClient({
      appviewUrl: "https://lichen.test",
      async fetch(input) {
        const url = String(input);
        calls.push(url);
        if (url.includes("listWikis")) {
          return new Response(
            JSON.stringify({
              wikis: [
                {
                  uri: "at://did:plc:me/wiki.lichen.wiki/notes",
                  did: "did:plc:me",
                  slug: "notes",
                  name: "Notes",
                  description: "",
                  language: "en",
                  noteCount: 0,
                  role: "owner",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("getWiki")) {
          return new Response(JSON.stringify({ error: "NotFound", message: "missing" }), {
            status: 404,
          });
        }
        return new Response(JSON.stringify({ error: "NoteDeleted", message: "deleted" }), {
          status: 400,
        });
      },
    });

    const wikis = await client.listWikis("did:plc:me");
    expect(wikis.map((wiki) => wiki.slug)).toEqual(["notes"]);
    expect(await client.getWiki({ uri: "at://missing" })).toBeNull();
    expect(
      await client.getNote({
        wiki: "at://did:plc:me/wiki.lichen.wiki/notes",
        slug: "gone",
      }),
    ).toEqual({ status: "deleted" });
    expect(calls[0]).toContain("https://lichen.test/xrpc/wiki.lichen.listWikis");
  });
});

describe("Lichen records", () => {
  it("writes record types and blob refs", async () => {
    const records: Array<{ collection: string; rkey: string; value: Record<string, unknown> }> = [];
    const repo = {
      async putRecord(collection: string, rkey: string, value: Record<string, unknown>) {
        records.push({ collection, rkey, value });

        return { uri: `at://did:plc:me/${collection}/${rkey}`, cid: "cid" };
      },
    };

    await putLichenWiki(repo, "notes", {
      name: "Notes",
      visibility: "public",
      language: "en",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await putLichenNote(repo, "note1", {
      slug: "home",
      title: "Home",
      wikiRef: "at://did:plc:me/wiki.lichen.wiki/notes",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await putLichenRevision(repo, "rev1", {
      noteRef: "at://did:plc:me/wiki.lichen.note/note1",
      diff: "patch",
      createdAt: "2026-01-01T00:00:00.000Z",
      blobs: [
        {
          $type: "blob",
          ref: { $link: "bafyblob" },
          mimeType: "image/png",
          size: 4,
        },
      ],
    });

    expect(records.map((record) => record.collection)).toEqual([
      "wiki.lichen.wiki",
      "wiki.lichen.note",
      "wiki.lichen.noteRevision",
    ]);
    expect(records[0]?.value.$type).toBe("wiki.lichen.wiki");
    expect(records[2]?.value.diffFormat).toBe("diff-match-patch");
    expect(lichenBlobRef({ ref: { $link: "bafy" }, mimeType: "image/png", size: 1 })).toEqual({
      $type: "blob",
      ref: { $link: "bafy" },
      mimeType: "image/png",
      size: 1,
    });
  });
});
