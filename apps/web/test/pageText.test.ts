import type { PageTextEvent } from "@typbase/storage";

import { MemoryBackend, WorkspaceStore } from "@typbase/storage";
import { describe, expect, it } from "vitest";

describe("page text operations", () => {
  it("reports an editor splice as a delta with the editor origin", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "text-delta");
    const page = store.listPages()[0]!;
    const events: PageTextEvent[] = [];
    const stop = await store.onPageTextChange(page.id, (event) => events.push(event));

    expect(store.applyPageTextChanges(page.id, [{ from: 0, to: 0, insert: "Intro\n\n" }])).toBe(
      true,
    );
    stop();

    expect(store.getPageText(page.id).startsWith("Intro\n\n")).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]?.origin).toBe("editor");
    expect(events[0]?.delta).toEqual([{ insert: "Intro\n\n" }]);
  });

  it("keeps concurrent edits from two devices", async () => {
    const backend = new MemoryBackend();
    const first = await WorkspaceStore.open(backend, "concurrent-text");
    const page = first.listPages()[0]!;
    const original = first.getPageText(page.id);
    await first.flush();

    const second = await WorkspaceStore.open(backend, "concurrent-text");
    await second.loadPageText(page.id);

    // Both sides edit from the same snapshot: one at the start, one at the
    // end. Neither write may delete the other.
    first.applyPageTextChanges(page.id, [{ from: 0, to: 0, insert: "first " }]);
    second.applyPageTextChanges(page.id, [
      {
        from: second.getPageText(page.id).length,
        to: second.getPageText(page.id).length,
        insert: " second",
      },
    ]);

    const events: PageTextEvent[] = [];
    const stop = await first.onPageTextChange(page.id, (event) => events.push(event));
    await first.importDocBytes(page.id, (await second.exportDocSnapshot(page.id)).bytes);
    stop();

    const text = first.getPageText(page.id);
    expect(text.startsWith("first ")).toBe(true);
    expect(text).toContain(" second");
    expect(text).toContain(original);
    expect(events.some((event) => event.delta.some((op) => op.insert === " second"))).toBe(true);
  });

  it("undoes and redoes only editor edits", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "undo-text", { seed: false });
    const page = await store.createPage({ title: "Undo", content: "= Undo\n" });
    expect(store.canUndoPageText(page.id)).toBe(false);

    store.applyPageTextChanges(page.id, [
      { from: "= Undo\n".length, to: "= Undo\n".length, insert: "A" },
    ]);
    store.applyPageTextChanges(
      page.id,
      [{ from: "= Undo\nA".length, to: "= Undo\nA".length, insert: "B" }],
      "path-move",
    );
    expect(store.canUndoPageText(page.id)).toBe(true);

    const events: PageTextEvent[] = [];
    const stop = await store.onPageTextChange(page.id, (event) => events.push(event));
    expect(store.undoPageText(page.id)).toBe(true);
    stop();

    expect(store.getPageText(page.id)).toBe("= Undo\nB");
    expect(events[0]?.origin).toBe("undo");
    expect(store.canUndoPageText(page.id)).toBe(false);
    expect(store.canRedoPageText(page.id)).toBe(true);

    expect(store.redoPageText(page.id)).toBe(true);
    expect(store.getPageText(page.id)).toBe("= Undo\nAB");

    store.clearPageUndo(page.id);
    expect(store.canUndoPageText(page.id)).toBe(false);
    expect(store.undoPageText(page.id)).toBe(false);
  });

  it("keeps remote edits when undoing a local edit", async () => {
    const backend = new MemoryBackend();
    const first = await WorkspaceStore.open(backend, "undo-remote");
    const page = first.listPages()[0]!;
    await first.flush();
    const second = await WorkspaceStore.open(backend, "undo-remote");
    await second.loadPageText(page.id);

    const base = first.getPageText(page.id);
    first.applyPageTextChanges(page.id, [{ from: base.length, to: base.length, insert: " LOCAL" }]);
    second.applyPageTextChanges(page.id, [{ from: 0, to: 0, insert: "REMOTE " }]);
    await first.importDocBytes(page.id, (await second.exportDocSnapshot(page.id)).bytes);
    expect(first.getPageText(page.id)).toContain("REMOTE ");
    expect(first.getPageText(page.id)).toContain(" LOCAL");

    expect(first.undoPageText(page.id)).toBe(true);
    expect(first.getPageText(page.id)).toContain("REMOTE ");
    expect(first.getPageText(page.id)).not.toContain(" LOCAL");
  });

  it("inserts text at a clamped offset", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "insert-text");
    const page = store.listPages()[0]!;
    await store.setPageText(page.id, "Intro\n\nOutro");

    const next = await store.insertPageText(page.id, 5, "\nMiddle");
    expect(next).toBe("Intro\nMiddle\n\nOutro");

    const clamped = await store.insertPageText(page.id, 999, "!");
    expect(clamped.endsWith("!")).toBe(true);
  });

  it("appends a block atomically", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "append-text");
    const page = store.listPages()[0]!;

    const next = await store.appendPageText(page.id, "= Added");

    expect(next.endsWith("\n= Added\n")).toBe(true);
    expect(store.getPageText(page.id)).toBe(next);
  });
});
