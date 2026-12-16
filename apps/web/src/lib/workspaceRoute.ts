import type { WorkspaceInfo } from "@typbase/typing";

/**
 * App shell routing. The workspace lives in the path so a reload or a pasted
 * link resolves the same local workspace. Page, mode, and pane state stay in
 * the query because they describe how the workspace is shown.
 */

/** Device-local key for the workspace opened last, used by the root alias. */
export const LAST_WORKSPACE_KEY = "typbase:lastWorkspace";

/**
 * Canonical workspace id in the URL: the atproto space key when one is known,
 * else the local id. A joined space keeps the owner's key across devices, so
 * the same workspace has one link everywhere.
 */
export function workspaceRouteId(workspace: Pick<WorkspaceInfo, "id" | "space">): string {
  return workspace.space?.skey ?? workspace.id;
}

/**
 * Registry entry named by a route id. Exact local ids match first for links
 * from before the canonical id, then the space key. Two owners can share a
 * space key, so the first matching entry wins.
 */
export function workspaceEntryForRoute(
  entries: readonly WorkspaceInfo[],
  id: string,
): WorkspaceInfo | undefined {
  if (!id) return undefined;

  return (
    entries.find((entry) => entry.id === id) ??
    entries.find((entry) => workspaceRouteId(entry) === id)
  );
}

/** Canonical workspace path. */
export function workspacePath(id: string): string {
  return `/w/${encodeURIComponent(id)}`;
}

/** Workspace id in a pathname, or "" for the root and unrelated paths. */
export function workspaceIdFromPath(path: string): string {
  const match = /^\/w\/([^/]+)\/?$/.exec(path);
  if (!match?.[1]) return "";

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

/** True for the app shell's paths: the root alias and `/w/<id>`. */
export function isWorkspaceLocation(path: string): boolean {
  return path === "/" || /^\/w\/[^/]+\/?$/.test(path);
}

/** Workspace opened last on this device. */
export function lastWorkspaceId(): string {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Workspace id encoded in the current address. */
export function workspaceIdFromLocation(): string {
  if (typeof window === "undefined") return "";

  return workspaceIdFromPath(window.location.pathname);
}
