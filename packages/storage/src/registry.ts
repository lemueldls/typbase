import type { WorkspaceInfo } from "@typbase/typing";

import type { StorageBackend } from "./backend";

/**
 * The workspace registry: one JSON manifest at the backend root listing every
 * workspace. The array order is the user's order, rewritten by `reorder`.
 * `lastOpenedAt` is only the "opened <date>" status in the switcher. The name
 * is a cache of the workspace doc's `settings.name`, kept fresh on open/rename.
 */

const REGISTRY_FILE = "workspaces.json";

/** The earlier spaces alpha URI, `at://owner/space/type/skey`. */
const LEGACY_SPACE_URI = /^at:\/\/(did:[^/]+)\/space\/([^/]+)\/([^/]+)$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Read a stored space ref in the current `at:space/...` form. */
function normalizeSpaceRef(entry: WorkspaceInfo): WorkspaceInfo {
  const space = entry.space;
  if (!space) return entry;
  const match = LEGACY_SPACE_URI.exec(space.uri);
  if (!match) return entry;

  return {
    ...entry,
    space: { ...space, uri: `at:space/${match[1]}/${match[2]}/${match[3]}` },
  };
}

export class WorkspaceRegistry {
  constructor(private readonly backend: StorageBackend) {}

  async list(): Promise<WorkspaceInfo[]> {
    const bytes = await this.backend.read(REGISTRY_FILE);
    if (!bytes) return [];

    try {
      const parsed = JSON.parse(decoder.decode(bytes)) as unknown;
      if (!Array.isArray(parsed)) return [];

      return parsed
        .filter(
          (entry): entry is WorkspaceInfo =>
            !!entry &&
            typeof entry === "object" &&
            typeof (entry as WorkspaceInfo).id === "string" &&
            typeof (entry as WorkspaceInfo).name === "string",
        )
        .map(normalizeSpaceRef);
    } catch {
      return [];
    }
  }

  async get(id: string): Promise<WorkspaceInfo | undefined> {
    return (await this.list()).find((entry) => entry.id === id);
  }

  async save(entry: WorkspaceInfo): Promise<void> {
    const entries = await this.list();
    const index = entries.findIndex((existing) => existing.id === entry.id);
    if (index === -1) entries.push(entry);
    else entries[index] = entry;
    await this.backend.write(REGISTRY_FILE, encoder.encode(JSON.stringify(entries)));
  }

  async remove(id: string): Promise<void> {
    const entries = (await this.list()).filter((entry) => entry.id !== id);
    await this.backend.write(REGISTRY_FILE, encoder.encode(JSON.stringify(entries)));
  }

  /**
   * Rewrites the manifest in the given order. Ids it does not know about
   * keep their relative positions at the end.
   */
  async reorder(ids: readonly string[]): Promise<void> {
    const entries = await this.list();
    const remaining = new Map(entries.map((entry) => [entry.id, entry]));
    const ordered: WorkspaceInfo[] = [];

    for (const id of ids) {
      const entry = remaining.get(id);
      if (!entry) continue;
      ordered.push(entry);
      remaining.delete(id);
    }
    for (const entry of entries) {
      if (remaining.has(entry.id)) ordered.push(entry);
    }

    await this.backend.write(REGISTRY_FILE, encoder.encode(JSON.stringify(ordered)));
  }
}

/**
 * Deletes everything under `workspaces/<id>`, children first, then the
 * directory itself. OPFS treats directories as entries. The recursive walk
 * makes the same code work for the flat memory backend.
 */
export async function removeWorkspace(backend: StorageBackend, workspaceId: string): Promise<void> {
  const prefix = `workspaces/${workspaceId}`;
  await removeEntryRecursive(backend, prefix);
}

async function removeEntryRecursive(backend: StorageBackend, path: string): Promise<void> {
  // Only directories have children. The Tauri backend returns ENOTDIR when
  // listing a file, while memory and OPFS return an empty list. Stat keeps
  // the walk independent of that difference.
  const stat = await backend.stat(path);
  if (stat?.kind === "directory") {
    for (const child of await backend.list(path)) {
      await removeEntryRecursive(backend, `${path}/${child}`);
    }
  }
  await backend.delete(path);
}
