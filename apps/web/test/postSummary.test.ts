import { describe, expect, it } from "vitest";

import { summarize } from "../src/lib/postSummary";

describe("post summary", () => {
  it("joins wrapped prose after a heading", () => {
    expect(summarize("= Title\n\nFirst line of the summary\nand its continuation.\n")).toBe(
      "First line of the summary and its continuation.",
    );
  });

  it("skips comments and directives before the first prose paragraph", () => {
    expect(summarize("// note\n#set text(size: 12pt)\n\nA useful paragraph.\n")).toBe(
      "A useful paragraph.",
    );
  });

  it("keeps a longer summary than the old first-line cap", () => {
    const paragraph = Array.from({ length: 120 }, (_, index) => `word${index}`).join(" ");
    const result = summarize(paragraph);

    expect(result.length).toBeGreaterThan(400);
    expect(result.length).toBeLessThanOrEqual(800);
  });
});
