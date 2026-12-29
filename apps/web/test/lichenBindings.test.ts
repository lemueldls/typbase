import { MemoryBackend, WorkspaceStore } from "@typbase/storage";
import { describe, expect, it } from "vitest";

describe("Lichen bindings", () => {
  it("stores targets and page bindings in the workspace doc", async () => {
    const store = await WorkspaceStore.open(new MemoryBackend(), "lichen-bindings");
    const account = "did:plc:me";
    const target = {
      uri: "at://did:plc:me/wiki.lichen.wiki/notes",
      did: account,
      slug: "notes",
      name: "Notes",
    };

    expect(store.getLichenBinding(account)).toBeUndefined();
    store.setLichenTarget(account, target);
    store.setLichenPageBinding(account, "page-a", {
      noteUri: "at://did:plc:me/wiki.lichen.note/n1",
      slug: "home",
      noteCreatedAt: "2026-01-01T00:00:00.000Z",
      title: "Home",
      contentHash: "abc",
      updatedAt: 1,
    });

    const binding = store.getLichenBinding(account);
    expect(binding?.wiki).toEqual(target);
    expect(binding?.pages["page-a"]).toMatchObject({
      noteUri: "at://did:plc:me/wiki.lichen.note/n1",
      slug: "home",
      contentHash: "abc",
    });

    store.setLichenPageBinding(account, "page-a", {
      noteUri: "at://did:plc:me/wiki.lichen.note/n1",
      slug: "home",
      pendingRevisionUri: "at://did:plc:me/wiki.lichen.noteRevision/r2",
      pendingContentHash: "def",
      pendingTitle: "Home 2",
      updatedAt: 2,
    });
    expect(store.getLichenBinding(account)?.pages["page-a"]?.pendingContentHash).toBe("def");

    store.deleteLichenPageBinding(account, "page-a");
    expect(store.getLichenBinding(account)?.pages["page-a"]).toBeUndefined();

    store.setLichenTarget(account, null);
    expect(store.getLichenBinding(account)?.wiki).toBeUndefined();
  });
});
