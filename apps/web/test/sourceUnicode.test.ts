import { MemoryBackend, WorkspaceStore, workspaceRoot } from "@typbase/storage";
import { describe, expect, it } from "vitest";

function memorySourceSync() {
  const data = new Map<string, unknown>();

  return {
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

/** Stores and lists every path as NFD. */
class NfdBackend extends MemoryBackend {
  private key(path: string): string {
    return path.normalize("NFD");
  }

  override read(path: string): Promise<Uint8Array | null> {
    return super.read(this.key(path));
  }

  override write(path: string, data: Uint8Array): Promise<void> {
    return super.write(this.key(path), data);
  }

  override delete(path: string): Promise<void> {
    return super.delete(this.key(path));
  }

  override stat(path: string) {
    return super.stat(this.key(path));
  }

  override list(path: string): Promise<string[]> {
    return super.list(this.key(path));
  }
}

/** Only list() decomposes names. */
class NfdListBackend extends MemoryBackend {
  override async list(path: string): Promise<string[]> {
    return (await super.list(path)).map((name) => name.normalize("NFD"));
  }
}

const utf8 = (text: string) => new TextEncoder().encode(text);

const backends: [string, () => MemoryBackend][] = [
  ["NFD backend", () => new NfdBackend()],
  ["NFD list backend", () => new NfdListBackend()],
];

describe.each(backends)("Unicode path sync with %s", (_label, createBackend) => {
  it("does not duplicate a page on repeated syncs", async () => {
    const backend = createBackend();
    const store = await WorkspaceStore.open(backend, "unicode-sync");
    store.attachSourceSync(memorySourceSync());
    const page = await store.createPage({
      title: "é",
      path: "d/é.typ",
      content: "= é\n",
    });

    const synced = await store.syncSources();
    expect(synced.created).toEqual([]);
    expect(synced.conflicts).toEqual([]);

    for (let pass = 0; pass < 5; pass++) {
      const result = await store.syncSources();
      expect(result.created).toEqual([]);
      expect(result.imported).toEqual([]);
      expect(result.conflicts).toEqual([]);
      expect(result.exported).toBe(0);
    }

    expect(store.listPages().filter((entry) => entry.path === "d/é.typ")).toEqual([
      expect.objectContaining({ id: page.id, path: "d/é.typ" }),
    ]);
    expect(store.listPagesByPath("d/é.typ".normalize("NFD")).map((p) => p.id)).toEqual([page.id]);
  });

  it("imports one NFD source as the NFC page path", async () => {
    const backend = createBackend();
    const store = await WorkspaceStore.open(backend, "unicode-import");
    store.attachSourceSync(memorySourceSync());
    await backend.write(`${workspaceRoot("unicode-import")}/pages/é.typ`, utf8("= é\n"));

    const first = await store.syncSources();
    expect(first.created).toHaveLength(1);
    expect(store.getPage(first.created[0]!)?.path).toBe("pages/é.typ");

    const second = await store.syncSources();
    expect(second.created).toEqual([]);
    expect(store.listPages().filter((page) => page.path === "pages/é.typ")).toHaveLength(1);
  });
});

describe("normalized page path collisions", () => {
  it("does not create a page beside an NFD path already in the doc", async () => {
    const backend = new MemoryBackend();
    const store = await WorkspaceStore.open(backend, "unicode-legacy");
    const page = await store.createPage({ title: "é" });
    const doc = (
      store as unknown as {
        doc: { getMap(name: string): { get(id: string): unknown }; commit(): void };
      }
    ).doc;
    const meta = doc.getMap("pages").get(page.id) as { set(key: string, value: string): void };
    meta.set("path", "pages/é.typ".normalize("NFD"));
    doc.commit();

    expect(store.listPagesByPath("pages/é.typ").map((entry) => entry.id)).toEqual([page.id]);

    const duplicate = await store.createPage({ title: "é" });
    expect(duplicate.path).toBe("pages/é-2.typ");
  });
});
