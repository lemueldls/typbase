import { describe, expect, it } from "vitest";

import { fuzzyScore, fuzzySearch } from "../src/lib/fuzzy";

describe("fuzzyScore", () => {
  it("ignores case and accents", () => {
    expect(fuzzyScore("parametres", ["Paramètres"])).toBeGreaterThan(0);
    expect(fuzzyScore("FONT", ["Text font"])).toBeGreaterThan(0);
  });

  it("matches subsequences in order", () => {
    expect(fuzzyScore("sttngs", ["Settings"])).toBeGreaterThan(0);
    expect(fuzzyScore("sngs", ["Settings"])).toBeGreaterThan(0);
    expect(fuzzyScore("sgns", ["Settings"])).toBe(0);
  });

  it("requires every whitespace-separated token", () => {
    expect(fuzzyScore("text size", ["Text size"])).toBeGreaterThan(0);
    expect(fuzzyScore("size text", ["Text size"])).toBeGreaterThan(0);
    expect(fuzzyScore("text missing", ["Text size"])).toBe(0);
  });

  it("lets tokens match across fields", () => {
    expect(
      fuzzyScore("daily prelude", [
        { text: "Daily notes", weight: 3 },
        { text: "Page prelude", weight: 1 },
      ]),
    ).toBeGreaterThan(0);
  });

  it("returns zero for an empty query", () => {
    expect(fuzzyScore("   ", ["Settings"])).toBe(0);
  });
});

describe("fuzzySearch", () => {
  const items = ["Theme", "Color theme", "The mean", "Appearance", "Keyboard"];

  it("ranks exact, boundary, contiguous, and sparse matches in that order", () => {
    const found = fuzzySearch(items, "theme", (item) => [item]);

    expect(found.slice(0, 3)).toEqual(["Theme", "Color theme", "The mean"]);
    expect(found).not.toContain("Keyboard");
  });

  it("weights fields so label matches beat hint matches", () => {
    const entries = [
      { label: "Appearance", hint: "Pick a theme" },
      { label: "Theme", hint: "" },
      { label: "Keyboard", hint: "Shortcuts" },
    ];

    const found = fuzzySearch(entries, "theme", (entry) => [
      { text: entry.label, weight: 3 },
      { text: entry.hint, weight: 1 },
    ]);

    expect(found.map((entry) => entry.label)).toEqual(["Theme", "Appearance"]);
  });

  it("keeps input order on ties and for an empty query", () => {
    const dates = ["2026-01-05", "2026-01-06", "2026-01-07"];
    const fields = (iso: string) => [iso];

    expect(fuzzySearch(dates, "", fields)).toEqual(dates);
    expect(fuzzySearch(dates, "2026-01", fields)).toEqual(dates);
  });

  it("matches daily note labels with partial tokens", () => {
    const notes = [
      { id: "jan5", iso: "2026-01-05", label: "Monday, January 5, 2026" },
      { id: "feb5", iso: "2026-02-05", label: "Thursday, February 5, 2026" },
      { id: "jan6", iso: "2026-01-06", label: "Tuesday, January 6, 2026" },
    ];

    const found = fuzzySearch(notes, "jan 5", (note) => [
      { text: note.iso, weight: 2 },
      { text: note.label, weight: 4 },
    ]);

    expect(found.map((note) => note.id)).toEqual(["jan5"]);
  });
});
