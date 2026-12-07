import {
  createPublicRepo,
  createWispDomains,
  nextTid,
  publishStandardSite,
  publishWispSite,
  wispSiteUrl,
  type PublicRepo,
  type PublicSession,
  type WispRequest,
} from "@typbase/spaces";
import { describe, expect, it } from "vitest";

import { isSiteEmbedAllowed } from "../src/lib/site/embeds";
import { siteSlug } from "../src/lib/site/slug";

class FakeRepo implements PublicRepo {
  readonly did = "did:plc:test";
  records = new Map<string, Record<string, unknown>>();
  order: string[] = [];
  uploads = 0;
  async getRecord(collection: string, rkey: string) {
    const value = this.records.get(`${collection}/${rkey}`);
    return value ? { uri: `at://${this.did}/${collection}/${rkey}`, cid: "cid", value } : null;
  }
  async putRecord(collection: string, rkey: string, value: Record<string, unknown>) {
    this.records.set(`${collection}/${rkey}`, value);
    this.order.push(collection);
    return { uri: `at://${this.did}/${collection}/${rkey}`, cid: "cid" };
  }
  async deleteRecord(collection: string, rkey: string) {
    this.records.delete(`${collection}/${rkey}`);
  }
  async uploadBlob() {
    this.uploads += 1;
    return {
      $type: "blob",
      ref: { $link: `bafy-${this.uploads}` },
      mimeType: "application/octet-stream",
      size: 1,
    };
  }
  async serviceAuth() {
    return "token";
  }
}

function file(name: string, text = name) {
  return { name, bytes: new TextEncoder().encode(text), mimeType: "text/html" };
}

interface WispTestNode {
  $type?: string;
  type?: string;
  entries?: Array<{ node: WispTestNode }>;
}

/** Every node `$type` in a manifest tree, including nested directories. */
function nodeTypes(entries: Array<{ node: WispTestNode }>): string[] {
  return entries.flatMap((entry) => [
    entry.node.$type ?? "",
    ...(entry.node.entries ? nodeTypes(entry.node.entries) : []),
  ]);
}

describe("wisp.place publisher", () => {
  it("writes settings before the manifest", async () => {
    const repo = new FakeRepo();
    await publishWispSite(repo, {
      siteRkey: "notes",
      files: [file("index.html"), file("about/index.html")],
      settings: { cleanUrls: true, custom404: "404.html" },
    });

    expect(repo.order).toEqual(["place.wisp.settings", "place.wisp.fs"]);
    const manifest = repo.records.get("place.wisp.fs/notes") as
      | { site: string; fileCount: number; root: { entries: Array<{ node: WispTestNode }> } }
      | undefined;
    expect(manifest?.site).toBe("notes");
    expect(manifest?.fileCount).toBe(2);
    // wisp.place validates the node union by `$type`. Without it the record is
    // rejected and the host fences the site after repeated fetch failures.
    expect(nodeTypes(manifest?.root.entries ?? [])).toEqual([
      "place.wisp.fs#directory",
      "place.wisp.fs#file",
      "place.wisp.fs#file",
    ]);
  });

  it("does not rewrite settings when the record is unchanged", async () => {
    const repo = new FakeRepo();
    const settings = { cleanUrls: true, custom404: "404.html" };
    await publishWispSite(repo, { siteRkey: "notes", files: [file("index.html")], settings });
    const first = repo.order.filter((collection) => collection === "place.wisp.settings").length;

    await publishWispSite(repo, { siteRkey: "notes", files: [file("index.html")], settings });

    expect(repo.order.filter((collection) => collection === "place.wisp.settings")).toHaveLength(
      first,
    );
  });

  it("splits a large site into subfs records", async () => {
    const repo = new FakeRepo();
    const files = Array.from({ length: 300 }, (_, index) => file(`p/${index}/index.html`));
    await publishWispSite(repo, { siteRkey: "large", files });

    const subfs = [...repo.records.keys()].filter((key) => key.startsWith("place.wisp.subfs/"));
    expect(subfs.length).toBeGreaterThan(0);
    const manifest = repo.records.get("place.wisp.fs/large") as
      | { fileCount: number; root: { entries: Array<{ node: WispTestNode }> } }
      | undefined;
    expect(JSON.stringify(manifest).length).toBeLessThan(140 * 1024);
    expect(manifest?.fileCount).toBe(300);
    expect(nodeTypes(manifest?.root.entries ?? [])).toContain("place.wisp.fs#subfs");

    const subfsRecord = repo.records.get(subfs[0]) as
      | { root: { $type?: string; entries: Array<{ node: WispTestNode }> } }
      | undefined;
    expect(subfsRecord?.root.$type).toBe("place.wisp.subfs#directory");
    expect(
      nodeTypes(subfsRecord?.root.entries ?? []).every((type) =>
        type.startsWith("place.wisp.subfs#"),
      ),
    ).toBe(true);
  });

  it("reports upload progress and switches to the manifest stage", async () => {
    const repo = new FakeRepo();
    const events: Array<{
      stage: "upload" | "manifest";
      done: number;
      total: number;
      uploaded: number;
      reused: number;
    }> = [];

    await publishWispSite(repo, {
      siteRkey: "progress",
      files: [file("index.html"), file("about/index.html")],
      onProgress: (entry) => events.push({ ...entry }),
    });

    expect(events[0]).toMatchObject({
      stage: "upload",
      done: 0,
      total: 2,
      uploaded: 0,
      reused: 0,
    });
    expect(events.some((entry) => entry.stage === "upload" && entry.done === 1)).toBe(true);
    expect(events.at(-1)).toMatchObject({
      stage: "manifest",
      done: 2,
      total: 2,
      uploaded: 2,
      reused: 0,
    });
  });

  it("reuses unchanged blobs when the hash matches", async () => {
    const repo = new FakeRepo();
    const first = await publishWispSite(repo, {
      siteRkey: "reuse",
      files: [file("index.html", "one")],
    });
    const before = repo.uploads;
    const second = await publishWispSite(repo, {
      siteRkey: "reuse",
      files: [file("index.html", "one")],
      fileHashes: first.hashes,
    });

    expect(second.reused).toBe(1);
    expect(second.uploaded).toBe(0);
    expect(repo.uploads).toBe(before);
  });

  it("uploads identical bytes once for different paths", async () => {
    const repo = new FakeRepo();
    const result = await publishWispSite(repo, {
      siteRkey: "duplicates",
      files: [file("a/page.html", "same bytes"), file("b/page.html", "same bytes")],
    });

    expect(result.uploaded).toBe(1);
    expect(result.reused).toBe(1);
    expect(repo.uploads).toBe(1);
  });
});

describe("public repo record reads", () => {
  function sessionWith(status: number, body: unknown): PublicSession {
    return {
      did: "did:plc:test",
      async fetchHandler() {
        return new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      },
    };
  }

  it("treats the PDS RecordNotFound 400 as a missing record", async () => {
    const repo = createPublicRepo(
      sessionWith(400, {
        error: "RecordNotFound",
        message: "Could not locate record: at://did:plc:test/place.wisp.fs/new-site",
      }),
    );

    await expect(repo.getRecord("place.wisp.fs", "new-site")).resolves.toBeNull();
  });

  it("does not hide another bad request as a missing record", async () => {
    const repo = createPublicRepo(
      sessionWith(400, { error: "InvalidRequest", message: "collection is invalid" }),
    );

    await expect(repo.getRecord("place.wisp.fs", "new-site")).rejects.toThrow(
      "collection is invalid",
    );
  });
});

describe("wisp.place domains", () => {
  it("sends claims through the injected transport with service auth", async () => {
    const repo = new FakeRepo();
    const calls: WispRequest[] = [];
    const domains = createWispDomains(
      repo,
      "https://wisp.place",
      "did:web:wisp.place",
      async (request) => {
        calls.push(request);

        return {
          status: 200,
          body: JSON.stringify({
            domain: "notes.wisp.place",
            kind: "wisp",
            status: "verified",
          }),
        };
      },
    );

    const claim = await domains.claimSubdomain("notes", "notes");
    expect(claim.status).toBe("verified");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://wisp.place/xrpc/place.wisp.v2.domain.claimSubdomain",
      method: "POST",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/json",
      },
    });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      handle: "notes",
      siteRkey: "notes",
    });
  });

  it("surfaces the wisp.place error body when a claim is rejected", async () => {
    const repo = new FakeRepo();
    const domains = createWispDomains(
      repo,
      "https://wisp.place",
      "did:web:wisp.place",
      async () => ({
        status: 409,
        body: JSON.stringify({ message: "that label is already taken" }),
      }),
    );

    await expect(domains.claimSubdomain("notes", "notes")).rejects.toThrow(
      "that label is already taken",
    );
  });
});

describe("Standard.site publisher", () => {
  it("writes TID-keyed publication and document records", async () => {
    const repo = new FakeRepo();
    const result = await publishStandardSite(repo, {
      publication: {
        url: "https://notes.example.com",
        name: "Notes",
        description: "",
        showInDiscover: true,
        palette: {
          surface: "#ffffff",
          text: "#111111",
          accent: "#3366cc",
        },
      },
      documents: [
        {
          pageId: "page1",
          path: "/",
          title: "Home",
          description: "",
          tags: [],
          textContent: "Hello",
          publishedAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      publicationRkey: null,
      publicationUri: null,
      documentRkeys: {},
    });

    expect(result.publicationRkey).toMatch(/^[234567abcdefghijklmnopqrstuvwxyz]{13}$/);
    expect(result.documentRkeys.page1).toMatch(/^[234567abcdefghijklmnopqrstuvwxyz]{13}$/);
    expect(repo.records.get(`site.standard.document/${result.documentRkeys.page1}`)?.site).toBe(
      result.publicationUri,
    );
  });
});

describe("TID", () => {
  it("is 13 base32-sortable characters and increases", () => {
    const first = nextTid(1_700_000_000_000);
    const second = nextTid(1_700_000_000_000);
    expect(first).toMatch(/^[234567abcdefghijklmnopqrstuvwxyz]{13}$/);
    expect(second > first).toBe(true);
  });
});

describe("site embeds", () => {
  it("allows a page to embed itself", () => {
    const allowed = new Set(["welcome"]);

    expect(isSiteEmbedAllowed("welcome", "welcome", allowed)).toBe(true);
    expect(isSiteEmbedAllowed("welcome", "private-page", allowed)).toBe(false);
  });
});

describe("site URLs", () => {
  it("keeps unicode page slugs and strips reserved characters", () => {
    expect(siteSlug("Hello, world!")).toBe("hello-world");
    expect(siteSlug("Привет мир")).toBe("привет-мир");
  });

  it("uses the shared path for the public wisp.place host", () => {
    expect(wispSiteUrl("did:plc:abc", "notes")).toBe("https://sites.wisp.place/did:plc:abc/notes");
    expect(wispSiteUrl("did:plc:abc", "notes", "https://wisp.example.com")).toBe(
      "https://sites.wisp.example.com/did:plc:abc/notes",
    );
  });
});
