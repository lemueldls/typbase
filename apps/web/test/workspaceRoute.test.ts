import { afterEach, describe, expect, it, vi } from "vitest";

import {
  APP_PATH,
  hasReturningAppState,
  isWorkspaceLocation,
  workspaceEntryForRoute,
  workspaceIdFromPath,
  workspacePath,
  workspaceRouteId,
} from "../src/lib/workspaceRoute";

describe("workspaceRoute", () => {
  it("formats the canonical app and workspace paths", () => {
    expect(APP_PATH).toBe("/app");
    expect(workspacePath("abc123")).toBe("/w/abc123");
    expect(workspacePath("local")).toBe("/w/local");
  });

  it("reads a workspace id from the path", () => {
    expect(workspaceIdFromPath("/w/abc123")).toBe("abc123");
    expect(workspaceIdFromPath("/w/abc123/")).toBe("abc123");
    expect(workspaceIdFromPath("/w/local")).toBe("local");
  });

  it("returns no id for the app entry, landing, and unrelated paths", () => {
    expect(workspaceIdFromPath("/")).toBe("");
    expect(workspaceIdFromPath("/app")).toBe("");
    expect(workspaceIdFromPath("/u/did:plc:test")).toBe("");
    expect(workspaceIdFromPath("/w")).toBe("");
    expect(workspaceIdFromPath("/w/abc/extra")).toBe("");
  });

  it("allows only the app entry and one workspace segment", () => {
    expect(isWorkspaceLocation("/app")).toBe(true);
    expect(isWorkspaceLocation("/app/")).toBe(true);
    expect(isWorkspaceLocation("/")).toBe(false);
    expect(isWorkspaceLocation("/w/abc123")).toBe(true);
    expect(isWorkspaceLocation("/w/abc123/")).toBe(true);
    expect(isWorkspaceLocation("/w")).toBe(false);
    expect(isWorkspaceLocation("/w/abc123/extra")).toBe(false);
    expect(isWorkspaceLocation("/u/did:plc:test")).toBe(false);
  });

  it("survives a malformed escape", () => {
    expect(workspaceIdFromPath("/w/%E0%A4%A")).toBe("");
  });

  it("resolves a joined workspace by its space key", () => {
    const space = {
      uri: "at:space/did:plc:alice/at.typbase.workspace/work",
      ownerDid: "did:plc:alice",
      skey: "work",
    };
    const entries = [
      { id: "mine", name: "Mine", createdAt: 1, lastOpenedAt: 1 },
      { id: "local-id", name: "Shared", space, createdAt: 2, lastOpenedAt: 2 },
    ];

    expect(workspaceRouteId(entries[0]!)).toBe("mine");
    expect(workspaceRouteId(entries[1]!)).toBe("work");
    expect(workspaceEntryForRoute(entries, "work")?.id).toBe("local-id");
    expect(workspaceEntryForRoute(entries, "local-id")?.id).toBe("local-id");
    expect(workspaceEntryForRoute(entries, "missing")).toBeUndefined();
    expect(workspaceEntryForRoute(entries, "")).toBeUndefined();
  });
});

describe("returning app state", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(entries: Record<string, string>): void {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => entries[key] ?? null,
      },
    });
  }

  it("detects a saved workspace or legacy theme cache", () => {
    stubStorage({ "typbase:lastWorkspace": "work" });
    expect(hasReturningAppState()).toBe(true);

    stubStorage({ "typbase:themeCache": "{}" });
    expect(hasReturningAppState()).toBe(true);

    stubStorage({});
    expect(hasReturningAppState()).toBe(false);
  });

  it("keeps showing the landing after every workspace was deleted", () => {
    stubStorage({
      "typbase:lastWorkspace": "work",
      "typbase:themeCache": "{}",
      "typbase:workspacesEmpty": "1",
    });

    expect(hasReturningAppState()).toBe(false);
  });
});
