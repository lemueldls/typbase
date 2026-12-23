import type { WorkspaceStore } from "@typbase/storage";

import { useTypst } from "~/composables/typst";
import { AnchorIndex } from "~/lib/anchors";

const indexes = new Map<string, AnchorIndex>();

async function extractAnchors(text: string) {
  const state = await useTypst();
  return state.extractAnchors(text);
}

/** The workspace's anchor index, shared by completion, wikilinks, and reveal. */
export function getAnchorIndex(store: WorkspaceStore): AnchorIndex {
  let index = indexes.get(store.workspaceId);
  if (!index) {
    index = new AnchorIndex(store, extractAnchors);
    indexes.set(store.workspaceId, index);
  }
  return index;
}

/** Drops indexes for workspaces that are no longer open. */
export function dropAnchorIndexes(activeId: string | null): void {
  for (const [id, index] of indexes) {
    if (id === activeId) continue;
    index.stop();
    indexes.delete(id);
  }
}
