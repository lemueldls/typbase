import type { SiteCustomCardTemplate } from "@typbase/typing";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  filterRegistryCards,
  findInstalledRegistryCard,
  forkRegistryCardTemplate,
  installRegistryCardTemplate,
  listRegistryCards,
  registryCardUpdateAvailable,
  type RegistryCardEntry,
} from "../src/lib/site/cards/catalog";
import { editCustomCardTemplate } from "../src/lib/site/cards/local";

const entry: RegistryCardEntry = {
  uri: "at://did:plc:test/at.typbase.card/editorial",
  publisher: "did:plc:test",
  name: "Editorial card",
  description: "A quiet reading card",
  license: "MIT",
  homepage: "https://example.com",
  repository: "https://example.com/repo",
  tags: ["editorial", "serif"],
  forkedFrom: "",
  version: "1.0.0",
  schema: "typbase.card.v1",
  format: "typst",
  release: "at://did:plc:test/at.typbase.cardRelease/1.0.0-abc",
  sha256: "abc",
  size: 1200,
  error: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("card catalog", () => {
  it("parses catalog responses and ignores malformed entries", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        cards: [
          {
            uri: entry.uri,
            publisher: entry.publisher,
            name: entry.name,
            description: entry.description,
            tags: ["editorial"],
            version: "1.0.0",
            release: entry.release,
            sha256: "abc",
            size: 1200,
          },
          { name: "missing uri" },
        ],
        warnings: ["bad card", 7],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await listRegistryCards("https://registry.example/");
    expect(fetchMock).toHaveBeenCalledWith("https://registry.example/api/cards");
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]).toMatchObject({
      uri: entry.uri,
      name: entry.name,
      tags: ["editorial"],
      release: entry.release,
    });
    expect(result.warnings).toEqual(["bad card"]);
  });

  it("does not request a missing registry and surfaces HTTP failures", async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await listRegistryCards("")).toEqual({ cards: [], warnings: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(listRegistryCards("https://registry.example")).rejects.toThrow(/503/);
  });

  it("filters by names, descriptions, tags, and publishers", () => {
    expect(filterRegistryCards([entry], "serif")).toHaveLength(1);
    expect(filterRegistryCards([entry], "did:plc:test")).toHaveLength(1);
    expect(filterRegistryCards([entry], "missing")).toEqual([]);
  });

  it("installs, updates, detects updates, and preserves the local id", () => {
    const input = {
      id: "local1",
      listingUri: entry.uri,
      releaseUri: entry.release!,
      version: "1.0.0",
      sha256: "abc",
      name: entry.name,
      source: "#let render(card) = []",
    };
    const first = installRegistryCardTemplate({}, input);
    expect(first.id).toBe("local1");
    expect(first.updated).toBe(false);
    expect(first.templates.local1).toMatchObject({
      name: entry.name,
      source: input.source,
      modified: false,
      registry: {
        listingUri: entry.uri,
        releaseUri: entry.release,
        version: "1.0.0",
      },
    });
    expect(findInstalledRegistryCard(first.templates, entry.uri)?.id).toBe("local1");
    expect(registryCardUpdateAvailable(entry, first.templates.local1)).toBe(false);

    const edited = editCustomCardTemplate(first.templates.local1!, "Mine", "new source");
    expect(edited.modified).toBe(true);
    expect(edited.registry?.listingUri).toBe(entry.uri);

    const nextRelease = "at://did:plc:test/at.typbase.cardRelease/1.1.0-def";
    const updated = installRegistryCardTemplate(
      { ...first.templates, local1: edited },
      {
        ...input,
        id: "ignored",
        releaseUri: nextRelease,
        version: "1.1.0",
        sha256: "def",
        source: "updated source",
      },
    );
    expect(updated.id).toBe("local1");
    expect(updated.updated).toBe(true);
    expect(updated.templates.local1).toMatchObject({
      source: "updated source",
      modified: false,
      registry: { releaseUri: nextRelease, version: "1.1.0", sha256: "def" },
    });
    expect(registryCardUpdateAvailable({ release: nextRelease }, updated.templates.local1)).toBe(
      false,
    );
    expect(registryCardUpdateAvailable({ release: entry.release }, updated.templates.local1)).toBe(
      true,
    );
  });

  it("forks into a detached editable template", () => {
    const original: SiteCustomCardTemplate = {
      name: "Installed",
      source: "old",
      registry: {
        listingUri: entry.uri,
        releaseUri: entry.release!,
        version: "1.0.0",
        sha256: "abc",
      },
    };
    const templates = forkRegistryCardTemplate(
      { original },
      {
        id: "fork1",
        listingUri: entry.uri,
        name: "Editorial card (fork)",
        source: "fork source",
      },
    );
    expect(templates.original).toEqual(original);
    expect(templates.fork1).toEqual({
      name: "Editorial card (fork)",
      source: "fork source",
      forkedFrom: entry.uri,
    });
    expect(findInstalledRegistryCard(templates, entry.uri)?.id).toBe("original");
    expect(editCustomCardTemplate(templates.fork1!, "Renamed", "edited")).toEqual({
      name: "Renamed",
      source: "edited",
      forkedFrom: entry.uri,
    });
  });
});
