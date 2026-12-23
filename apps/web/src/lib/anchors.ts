import type { AnchorSpan } from "@typbase/engine";
import type { WorkspaceStore } from "@typbase/storage";

import type { CompletionAnchor } from "~/lib/typstCompletions";

/** Extracts a page's heading and label anchors from its raw source. */
export type AnchorExtractor = (text: string) => AnchorSpan[] | Promise<AnchorSpan[]>;

const FLUSH_DEBOUNCE_MS = 400;

/**
 * Cached anchors for every page in one workspace. Completion, wikilinks, and
 * anchor reveal read the same cache. Page edits mark one page dirty and
 * re-extract it after the edit settles.
 */
export class AnchorIndex {
  private readonly store: WorkspaceStore;
  private readonly extract: AnchorExtractor;
  private readonly anchors = new Map<string, AnchorSpan[]>();
  private readonly dirty = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribes: Array<() => void> = [];
  private pages = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | undefined;
  private started = false;

  constructor(store: WorkspaceStore, extract: AnchorExtractor) {
    this.store = store;
    this.extract = extract;
  }

  get workspaceId(): string {
    return this.store.workspaceId;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.unsubscribes.push(
      this.store.onLocalCommit((docId) => {
        if (this.pages.has(docId)) this.markDirty(docId);
      }),
      this.store.onStructureChange(() => this.refreshPages()),
    );

    this.refreshPages();
    for (const id of this.pages) this.dirty.add(id);
    return this.flush();
  }

  stop(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes.length = 0;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.listeners.clear();
    this.started = false;
    this.dirty.clear();
  }

  retry(): void {
    for (const id of this.pages) this.dirty.add(id);
    this.scheduleFlush();
  }

  get(pageId: string): readonly AnchorSpan[] {
    return this.anchors.get(pageId) ?? [];
  }

  all(): ReadonlyMap<string, readonly AnchorSpan[]> {
    return this.anchors;
  }

  completionAnchors(): CompletionAnchor[] {
    const out: CompletionAnchor[] = [];
    for (const [pageId, anchors] of this.anchors) {
      for (const anchor of anchors) {
        out.push({
          pageId,
          label: anchor.title || anchor.id,
          value: anchor.id,
          kind: anchor.kind,
        });
      }
    }
    return out;
  }

  /** Finds one anchor, loading its page on demand when the sweep has not yet. */
  async resolve(pageId: string, anchorId: string): Promise<AnchorSpan | undefined> {
    if (!this.anchors.has(pageId) && this.store.getPage(pageId)) {
      try {
        const text = await this.store.loadPageText(pageId);
        const anchors = await this.extract(text);
        if (this.store.getPage(pageId)) this.anchors.set(pageId, anchors);
      } catch {
        // A missing or unreadable page simply has no anchor to reveal.
      }
    }

    return this.anchors.get(pageId)?.find((anchor) => anchor.id === anchorId);
  }

  private refreshPages(): void {
    const next = new Set(this.store.listPages().map((page) => page.id));
    for (const id of next) {
      if (!this.pages.has(id)) this.dirty.add(id);
    }
    for (const id of this.anchors.keys()) {
      if (!next.has(id)) this.anchors.delete(id);
    }
    this.pages = next;
    this.scheduleFlush();
  }

  private markDirty(pageId: string): void {
    this.dirty.add(pageId);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flush();
    }, FLUSH_DEBOUNCE_MS);
  }

  private flush(): Promise<void> {
    this.flushing ??= this.doFlush().finally(() => {
      this.flushing = undefined;
      if (this.dirty.size > 0) this.scheduleFlush();
    });
    return this.flushing;
  }

  private async doFlush(): Promise<void> {
    const ids = [...this.dirty].filter((id) => this.pages.has(id));
    this.dirty.clear();
    if (!ids.length) return;

    for (const id of ids) {
      try {
        // Sequential like the link index: one parse at a time keeps the wasm heap steady.
        // eslint-disable-next-line no-await-in-loop
        const text = await this.store.loadPageText(id);
        // eslint-disable-next-line no-await-in-loop
        const anchors = await this.extract(text);
        if (this.pages.has(id)) this.anchors.set(id, anchors);
      } catch {
        this.anchors.set(id, []);
      }
    }

    for (const listener of this.listeners) listener();
  }
}
