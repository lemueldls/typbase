import type { ExtractPathReferences } from "@typbase/storage";

import { MemoryBackend, WorkspaceStore, workspaceRoot } from "@typbase/storage";
import {
  normalizePagePath,
  pagePathError,
  resolvePagePathRef,
  rewritePagePathRef,
} from "@typbase/typing";
import { describe, expect, it } from "vitest";

function refs(text: string): ReturnType<ExtractPathReferences> {
  const out: Array<{ specifier: string; from: number; to: number }> = [];
  for (const match of text.matchAll(/(?:#import|#include)\s+"([^"]+)"/g)) {
    const specifier = match[1]!;
    const from = match.index! + match[0]!.indexOf('"') + 1;
    out.push({ specifier, from, to: from + specifier.length });
  }
  return out;
}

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

async function storeWithMirror(name: string) {
  const backend = new MemoryBackend();
  const store = await WorkspaceStore.open(backend, name);
  store.attachSourceSync(memorySourceSync());
  return { backend, store };
}

async function read(backend: MemoryBackend, path: string): Promise<string | null> {
  const bytes = await backend.read(path);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

describe("page path helpers", () => {
  it("normalizes and validates page paths", () => {
    expect(normalizePagePath("/pages/Foo.TYP")).toBe("pages/Foo.typ");
    expect(normalizePagePath(" pages/cafe\u0301.typ ")).toBe("pages/café.typ");
    expect(pagePathError("state/note.typ")).toMatch(/state/);
    expect(pagePathError("TYPBASE/notes.typ")).toMatch(/TYPBASE/);
    expect(pagePathError("pages/.typ")).toMatch(/\.typ/);
    expect(pagePathError("pages/no-extension")).toMatch(/\.typ/);
    expect(pagePathError("pages//note.typ")).toMatch(/empty/);
    expect(pagePathError("pages\\note.typ")).toMatch(/\//);
  });

  it("resolves and rewrites references", () => {
    expect(resolvePagePathRef("pages/sub/a.typ", "/pages/b.typ")).toBe("pages/b.typ");
    expect(resolvePagePathRef("pages/sub/a.typ", "../b.typ")).toBe("pages/b.typ");
    expect(resolvePagePathRef("pages/sub/a.typ", "../../root.typ")).toBe("root.typ");
    expect(resolvePagePathRef("pages/a.typ", "../../escape.typ")).toBeNull();
    expect(resolvePagePathRef("pages/a.typ", "@preview/foo:1.0")).toBeNull();
    expect(resolvePagePathRef("pages/a.typ", "/typbase/lib.typ")).toBeNull();

    expect(rewritePagePathRef("pages/reader.typ", "/pages/target.typ", "lib/renamed.typ")).toBe(
      "/lib/renamed.typ",
    );
    expect(rewritePagePathRef("pages/reader.typ", "./target.typ", "lib/renamed.typ")).toBe(
      "../lib/renamed.typ",
    );
    expect(rewritePagePathRef("pages/reader.typ", "./target.typ", "pages/renamed.typ")).toBe(
      "./renamed.typ",
    );
  });
});

describe("moving a page path", () => {
  it("moves the file and rewrites references across pages", async () => {
    const { backend, store } = await storeWithMirror("move-page-path");
    await store.createPage({ title: "Other", path: "lib/other.typ", content: "= Other\n" });
    await store.createPage({ title: "Sibling", path: "pages/sibling.typ", content: "= Sibling\n" });
    const moved = await store.createPage({
      title: "Target",
      path: "pages/target.typ",
      content: [
        '#import "../lib/other.typ": other',
        '#import "/lib/other.typ": absolute',
        '#include "./sibling.typ"',
        "= Target",
        "",
      ].join("\n"),
    });
    const reader = await store.createPage({
      title: "Reader",
      path: "pages/reader.typ",
      content: [
        '#import "/pages/target.typ": value',
        '#include "./target.typ"',
        '#import "/pages/missing.typ": missing',
        '#let literal = "/pages/target.typ"',
        "",
      ].join("\n"),
    });
    const nested = await store.createPage({
      title: "Nested",
      path: "pages/sub/nested.typ",
      content: '#import "../target.typ": value\n',
    });
    store.updateSettings({
      pagePrelude: [
        '#import "/pages/target.typ": prelude_value',
        '#import "./target.typ": relative_value',
      ].join("\n"),
    });
    await store.flush();

    const readerBefore = await store.loadPageText(reader.id);
    const preview = await store.previewPagePathMove(moved.id, "lib/renamed.typ", refs);
    expect(preview.fromPath).toBe("pages/target.typ");
    expect(preview.toPath).toBe("lib/renamed.typ");
    expect(preview.updatesPrelude).toBe(true);
    expect(preview.affected).toHaveLength(3);
    const impacted = new Map(preview.affected.map((entry) => [entry.pageId, entry.references]));
    expect(impacted.get(moved.id)).toBe(2);
    expect(impacted.get(reader.id)).toBe(2);
    expect(impacted.get(nested.id)).toBe(1);
    expect(store.getPage(moved.id)?.path).toBe("pages/target.typ");
    expect(await store.loadPageText(reader.id)).toBe(readerBefore);

    const origins: Array<string | undefined> = [];
    const stop = await store.onPageTextChange(reader.id, (event) => origins.push(event.origin));
    const updated = await store.movePagePath(moved.id, "lib/renamed.typ", refs);
    stop();

    expect(updated.path).toBe("lib/renamed.typ");
    expect(origins).toEqual(["path-move"]);
    expect(await store.loadPageText(moved.id)).toBe(
      [
        '#import "other.typ": other',
        '#import "/lib/other.typ": absolute',
        '#include "../pages/sibling.typ"',
        "= Target",
        "",
      ].join("\n"),
    );
    expect(await store.loadPageText(reader.id)).toBe(
      [
        '#import "/lib/renamed.typ": value',
        '#include "../lib/renamed.typ"',
        '#import "/pages/missing.typ": missing',
        '#let literal = "/pages/target.typ"',
        "",
      ].join("\n"),
    );
    expect(await store.loadPageText(nested.id)).toBe('#import "../../lib/renamed.typ": value\n');
    expect(store.getSettings().pagePrelude).toBe(
      ['#import "/lib/renamed.typ": prelude_value', '#import "./target.typ": relative_value'].join(
        "\n",
      ),
    );

    const root = workspaceRoot("move-page-path");
    expect(await read(backend, `${root}/pages/target.typ`)).toBeNull();
    expect(await read(backend, `${root}/lib/renamed.typ`)).toBe(await store.loadPageText(moved.id));
    expect(await read(backend, `${root}/pages/reader.typ`)).toBe(
      await store.loadPageText(reader.id),
    );
    expect(await read(backend, `${root}/pages/sub/nested.typ`)).toBe(
      await store.loadPageText(nested.id),
    );
    expect(store.listPagesByPath("pages/target.typ")).toEqual([]);
    expect(store.listPagesByPath("lib/renamed.typ").map((page) => page.id)).toEqual([moved.id]);
  });

  it("rejects reserved roots and keeps new paths unique case-insensitively", async () => {
    const { store } = await storeWithMirror("create-page-path");
    await store.createPage({ title: "Note", path: "pages/Note.typ", content: "= Note\n" });

    const duplicate = await store.createPage({
      title: "Other",
      path: "/pages/note.TYP",
      content: "= Other\n",
    });
    expect(duplicate.path).toBe("pages/note-2.typ");
    await expect(store.createPage({ title: "Bad", path: "State/bad.typ" })).rejects.toThrow(
      /cannot start with State/,
    );
  });

  it("rejects collisions and invalid paths without touching the page", async () => {
    const { store } = await storeWithMirror("move-page-collision");
    const one = await store.createPage({ title: "One", path: "pages/one.typ", content: "= One\n" });
    await store.createPage({ title: "Two", path: "pages/two.typ", content: "= Two\n" });

    await expect(store.movePagePath(one.id, "pages/two.typ", refs)).rejects.toThrow(/already used/);
    await expect(store.previewPagePathMove(one.id, "pages/two.typ", refs)).rejects.toThrow(
      /already used/,
    );
    await expect(store.movePagePath(one.id, "pages/TWO.typ", refs)).rejects.toThrow(/already used/);
    await expect(store.movePagePath(one.id, "state/note.typ", refs)).rejects.toThrow(/state/);
    expect(store.getPage(one.id)?.path).toBe("pages/one.typ");
    expect(await store.loadPageText(one.id)).toBe("= One\n");

    const quiet = await store.previewPagePathMove(one.id, "notes/quiet.typ", refs);
    expect(quiet.affected).toEqual([]);
    expect(quiet.updatesPrelude).toBe(false);

    const moved = await store.movePagePath(one.id, "/pages/Moved.TYP", refs);
    expect(moved.path).toBe("pages/Moved.typ");
  });

  it("keeps old imports resolving after a partial move and cleans up on retry", async () => {
    class FailingBackend extends MemoryBackend {
      workspaceWrites = 0;
      failAt = 0;

      override async write(path: string, data: Uint8Array): Promise<void> {
        if (path.endsWith("/state/workspace.loro")) {
          this.workspaceWrites += 1;
          if (this.workspaceWrites === this.failAt) throw new Error("disk full");
        }
        return super.write(path, data);
      }
    }

    const backend = new FailingBackend();
    const store = await WorkspaceStore.open(backend, "move-page-recover");
    const target = await store.createPage({
      title: "Target",
      path: "pages/target.typ",
      content: "= Target\n",
    });
    const reader = await store.createPage({
      title: "Reader",
      path: "pages/reader.typ",
      content: '#import "/pages/target.typ": value\n',
    });
    await store.flush();
    backend.failAt = backend.workspaceWrites + 2;

    await expect(store.movePagePath(target.id, "lib/renamed.typ", refs)).rejects.toThrow(
      "disk full",
    );
    expect(store.getPage(target.id)?.path).toBe("lib/renamed.typ");
    expect(store.listPagesByPath("pages/target.typ").map((page) => page.id)).toEqual([target.id]);

    backend.failAt = 0;
    await store.movePagePath(target.id, "lib/renamed.typ", refs);

    expect(store.listPagesByPath("pages/target.typ")).toEqual([]);
    expect(store.listPagesByPath("lib/renamed.typ").map((page) => page.id)).toEqual([target.id]);
    expect(await store.loadPageText(reader.id)).toBe('#import "/lib/renamed.typ": value\n');
  });
});
