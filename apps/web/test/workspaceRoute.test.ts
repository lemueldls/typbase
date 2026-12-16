import { describe, expect, it } from "vitest";

import {
  isWorkspaceLocation,
  workspaceEntryForRoute,
  workspaceIdFromPath,
  workspacePath,
  workspaceRouteId,
} from "../src/lib/workspaceRoute";

describe("workspaceRoute", () => {
  it("formats the canonical workspace path", () => {
    expect(workspacePath("abc123")).toBe("/w/abc123");
    expect(workspacePath("local")).toBe("/w/local");
  });

  it("reads a workspace id from the path", () => {
    expect(workspaceIdFromPath("/w/abc123")).toBe("abc123");
    expect(workspaceIdFromPath("/w/abc123/")).toBe("abc123");
    expect(workspaceIdFromPath("/w/local")).toBe("local");
  });

  it("returns no id for the root alias and unrelated paths", () => {
    expect(workspaceIdFromPath("/")).toBe("");
    expect(workspaceIdFromPath("/u/did:plc:test")).toBe("");
    expect(workspaceIdFromPath("/w")).toBe("");
    expect(workspaceIdFromPath("/w/abc/extra")).toBe("");
  });

  it("allows only the root alias and one workspace segment", () => {
    expect(isWorkspaceLocation("/")).toBe(true);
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
