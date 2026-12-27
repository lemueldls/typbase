import type { WorkspaceInfo } from "@typbase/typing";

import { APP_PATH } from "@typbase/typing";

export { APP_PATH };

/** Device-local key for the workspace opened last, used by `/app`. */
export const LAST_WORKSPACE_KEY = "typbase:lastWorkspace";

/** Set once the user deletes every workspace, so a reload shows the chooser. */
export const WORKSPACES_EMPTY_KEY = "typbase:workspacesEmpty";

/** Legacy global pre-paint theme cache, written by older builds. */
export const THEME_CACHE_KEY = "typbase:themeCache";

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

/** Workspace id in a pathname, or "" for `/app` and unrelated paths. */
export function workspaceIdFromPath(path: string): string {
  const match = /^\/w\/([^/]+)\/?$/.exec(path);
  if (!match?.[1]) return "";

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

/** True for the app shell's paths: `/app` and `/w/<id>`. */
export function isWorkspaceLocation(path: string): boolean {
  return path === APP_PATH || path === `${APP_PATH}/` || /^\/w\/[^/]+\/?$/.test(path);
}

/** Workspace opened last on this device. */
export function lastWorkspaceId(): string {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** True when the browser has opened the app before and can skip the landing. */
export function hasReturningAppState(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const storage = window.localStorage;
    if (storage.getItem(WORKSPACES_EMPTY_KEY) !== null) return false;

    return (
      storage.getItem(LAST_WORKSPACE_KEY) !== null || storage.getItem(THEME_CACHE_KEY) !== null
    );
  } catch {
    return false;
  }
}

/** Workspace id encoded in the current address. */
export function workspaceIdFromLocation(): string {
  if (typeof window === "undefined") return "";

  return workspaceIdFromPath(window.location.pathname);
}
