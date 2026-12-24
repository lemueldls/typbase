import type { ExtractPathReferences, PagePathMovePreview, WorkspaceStore } from "@typbase/storage";
import type { PageMeta } from "@typbase/typing";

import { useTypst } from "~/composables/typst";
import { useEngineHealth } from "~/lib/engineHealth";
import { pathReferencesOf } from "~/lib/engineSyntax";

async function withPathReferences<T>(
  run: (extractReferences: ExtractPathReferences) => Promise<T>,
): Promise<T> {
  const health = useEngineHealth();
  if (health.value.status !== "ok") {
    throw new Error("The Typst engine is unavailable; import references were not changed.");
  }

  let state: Awaited<ReturnType<typeof useTypst>>;
  try {
    state = await useTypst();
  } catch (cause) {
    throw new Error("The Typst engine is unavailable; import references were not changed.", {
      cause,
    });
  }
  if (health.value.status !== "ok") {
    throw new Error("The Typst engine is unavailable; import references were not changed.");
  }

  return run((text) => pathReferencesOf(state, text));
}

/** Dry-runs a page path move and lists every page whose references change. */
export function previewPagePathMove(
  store: WorkspaceStore,
  pageId: string,
  nextPath: string,
): Promise<PagePathMovePreview> {
  return withPathReferences((extractReferences) =>
    store.previewPagePathMove(pageId, nextPath, extractReferences),
  );
}

/** Moves a page path and rewrites import/include references with engine syntax. */
export function movePagePath(
  store: WorkspaceStore,
  pageId: string,
  nextPath: string,
): Promise<PageMeta> {
  return withPathReferences((extractReferences) =>
    store.movePagePath(pageId, nextPath, extractReferences),
  );
}
