import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  initCard,
  loadCardPackage,
  publishCardTarget,
  verifyCard,
} from "../../../packages/cli/src/card";

const dirs: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("card CLI local flow", () => {
  it("scaffolds and verifies a card package", async () => {
    const dir = await tempDir("typbase-card-");
    await initCard(dir, "Test card", true);

    const pkg = await loadCardPackage(dir);
    expect(pkg.metadata).toMatchObject({
      name: "Test card",
      source: "card.typ",
      license: "MIT",
    });
    expect(pkg.source).toContain("#let render(card)");

    const verification = await verifyCard(dir);
    expect(verification).toMatchObject({
      ok: true,
      name: "Test card",
      schema: "typbase.card.v1",
      format: "typst",
    });
    expect(verification.errors).toEqual([]);
    expect(verification.warnings).toEqual([]);
    expect(verification.size).toBeGreaterThan(0);
    expect(verification.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reports invalid packages and oversized source", async () => {
    const dir = await tempDir("typbase-card-bad-");
    await writeFile(path.join(dir, "card.json"), "{not json");
    const invalid = await verifyCard(dir);
    expect(invalid.ok).toBe(false);
    expect(invalid.errors[0]).toMatch(/card.json/);

    await writeFile(
      path.join(dir, "card.json"),
      JSON.stringify({ name: "Too big", source: "card.typ" }),
    );
    await writeFile(path.join(dir, "card.typ"), "x".repeat(64 * 1024 + 1));
    const oversized = await verifyCard(dir);
    expect(oversized.ok).toBe(false);
    expect(oversized.errors[0]).toMatch(/over 65536/);
    await expect(publishCardTarget(dir, { identifier: "you.example" })).rejects.toThrow(
      /over 65536/,
    );
  });

  it("verifies a bare .typ file", async () => {
    const dir = await tempDir("typbase-card-file-");
    const file = path.join(dir, "card.typ");
    await writeFile(file, "#let render(card) = { place(card.title) }\n");

    const result = await verifyCard(file);
    expect(result.ok).toBe(true);
    expect(result.sourcePath).toBe(file);
    const pkg = await loadCardPackage(file);
    expect(pkg.metadata).toEqual({});
    expect(await readFile(pkg.sourcePath, "utf8")).toContain("render(card)");
  });
});
