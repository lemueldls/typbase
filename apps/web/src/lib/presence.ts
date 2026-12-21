/** Identity attached to a peer's ephemeral awareness payload. */
export interface Persona {
  name: string;
  color: string;
  avatar?: string | null;
}

export interface CursorState {
  docId: string;
  from: number;
  to: number;
}

/** Ephemeral presence broadcast for one participant. */
export interface PresenceData {
  persona: Persona;
  /** Page open in the main pane, or null when the peer leaves the page view. */
  pageId: string | null;
  /** Last editor caret and selection on the page, kept while the page is open. */
  cursor: CursorState | null;
  /** True only while the peer's editor owns focus. */
  editing: boolean;
}

export interface LocalPresence {
  pageId: string | null;
  cursor: CursorState | null;
  editing: boolean;
}

export type PresenceSnapshot = ReadonlyMap<string, PresenceData>;

/** A flattened presence entry for lists, avatars, and page markers. */
export interface PresenceViewer {
  peer: string;
  name: string;
  color: string;
  avatar: string | null;
  pageId: string | null;
  cursor: CursorState | null;
  editing: boolean;
}

/** Validates an awareness payload from a peer; ignores legacy malformed data. */
export function parsePresence(value: unknown): PresenceData | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const rawPersona = raw.persona;
  if (!rawPersona || typeof rawPersona !== "object") return null;

  const persona = rawPersona as Record<string, unknown>;
  if (typeof persona.name !== "string" || !persona.name.trim()) return null;
  if (typeof persona.color !== "string" || !persona.color.trim()) return null;

  const rawCursor = raw.cursor;
  let cursor: CursorState | null = null;
  if (rawCursor && typeof rawCursor === "object") {
    const candidate = rawCursor as Record<string, unknown>;
    if (
      typeof candidate.docId === "string" &&
      typeof candidate.from === "number" &&
      Number.isFinite(candidate.from) &&
      typeof candidate.to === "number" &&
      Number.isFinite(candidate.to)
    ) {
      cursor = {
        docId: candidate.docId,
        from: candidate.from,
        to: candidate.to,
      };
    }
  }

  let pageId = cursor?.docId ?? null;
  if (raw.pageId === null) pageId = null;
  else if (typeof raw.pageId === "string") pageId = raw.pageId || null;

  return {
    persona: {
      name: persona.name,
      color: persona.color,
      avatar: typeof persona.avatar === "string" && persona.avatar.trim() ? persona.avatar : null,
    },
    pageId,
    cursor,
    editing: typeof raw.editing === "boolean" ? raw.editing : cursor !== null,
  };
}

export function presenceViewers(presence: PresenceSnapshot): PresenceViewer[] {
  const viewers: PresenceViewer[] = [];

  for (const [peer, data] of presence) {
    viewers.push({
      peer,
      name: data.persona.name,
      color: data.persona.color,
      avatar: data.persona.avatar ?? null,
      pageId: data.pageId,
      cursor: data.cursor,
      editing: data.editing,
    });
  }

  viewers.sort(
    (left, right) => left.name.localeCompare(right.name) || left.peer.localeCompare(right.peer),
  );

  return viewers;
}

export function pageViewers(presence: PresenceSnapshot, pageId: string | null): PresenceViewer[] {
  if (!pageId) return [];

  return presenceViewers(presence).filter((viewer) => viewer.pageId === pageId);
}

export function viewersByPage(presence: PresenceSnapshot): Map<string, PresenceViewer[]> {
  const pages = new Map<string, PresenceViewer[]>();

  for (const viewer of presenceViewers(presence)) {
    if (!viewer.pageId) continue;
    const list = pages.get(viewer.pageId) ?? [];
    list.push(viewer);
    pages.set(viewer.pageId, list);
  }

  return pages;
}

/** True while the peer's editor is focused on the page they are viewing. */
export function viewerEditing(viewer: PresenceViewer): boolean {
  return viewer.editing && viewer.cursor !== null && viewer.cursor.docId === viewer.pageId;
}

export function presenceInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts.at(-1)![0] ?? ""}`.toUpperCase();
}
