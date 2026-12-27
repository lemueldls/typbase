import type { ThemePaletteTokens } from "@typbase/typing";

import { DEFAULT_SITE_SETTINGS } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import type { SocialCardInput } from "../src/lib/site/cards";

import {
  resolveSocialCardTemplate,
  SOCIAL_CARD_TEMPLATES,
  socialCardPalette,
  socialCardTemplateKey,
} from "../src/lib/site/cards";

const palette = {
  backdrop: "#fcfcfc",
  surface: "#f9f9f8",
  surface2: "#f1f3f2",
  surface3: "#e7eae8",
  border: "#dbe0dd",
  borderStrong: "#c6ccc8",
  text: "#293133",
  textSecondary: "#66716f",
  accent: "#1f6f6b",
  accentSoft: "#e3e8e7",
  ok: "#3f704e",
  okSoft: "#e3e8e7",
  warning: "#85600e",
  warningSoft: "#ebe7dc",
  danger: "#b3443e",
  dangerSoft: "#f1e3e2",
  info: "#2f6f9f",
  infoSoft: "#e1e8ed",
  red: "#b3443e",
  orange: "#9f5520",
  yellow: "#85600e",
  green: "#3f704e",
  cyan: "#2d7582",
  blue: "#2f6f9f",
  violet: "#6b538f",
  code: "#f1f4f2",
  overlay: "#000000cc",
} satisfies ThemePaletteTokens;

function input(overrides: Partial<SocialCardInput> = {}): SocialCardInput {
  return {
    title: "Daily note",
    description: "A short summary",
    siteName: "Field notes",
    kind: "Field notes",
    author: "notes.example.com",
    host: "notes.example.com",
    theme: "light",
    palette: socialCardPalette(palette),
    ...overrides,
  };
}

describe("social card templates", () => {
  it("defaults sites to page cards with the notebook template", () => {
    expect(DEFAULT_SITE_SETTINGS.socialImages).toBe("page");
    expect(DEFAULT_SITE_SETTINGS.cardTemplate).toBe("notebook");
  });

  it("resolves built-ins and falls back from unknown ids", () => {
    expect(resolveSocialCardTemplate("notebook").id).toBe("notebook");
    expect(resolveSocialCardTemplate("classic").id).toBe("classic");
    expect(resolveSocialCardTemplate("removed").id).toBe("notebook");
    expect(resolveSocialCardTemplate(undefined).id).toBe("notebook");
  });

  it("includes the template revision in cache keys", () => {
    expect(socialCardTemplateKey(SOCIAL_CARD_TEMPLATES.notebook)).toBe("notebook:1");
    expect(socialCardTemplateKey({ ...SOCIAL_CARD_TEMPLATES.notebook, revision: 2 })).not.toBe(
      socialCardTemplateKey(SOCIAL_CARD_TEMPLATES.notebook),
    );
  });

  it("renders the notebook card with all content escaped", () => {
    const html = SOCIAL_CARD_TEMPLATES.notebook.renderHtml(
      input({
        title: "<script>alert(1)</script>",
        description: "Fish & chips > soup",
        kind: "<b>Field notes</b>",
        author: 'notes" onmouseover="x',
        icon: '/icon.svg" onerror="alert(1)',
        fontFamily: "Bad</style><script>face",
      }),
    );

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Fish &amp; chips &gt; soup");
    expect(html).toContain("&lt;b&gt;Field notes&lt;/b&gt;");
    expect(html).toContain("notes&quot; onmouseover=&quot;x");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('" onerror="');
    expect(html.match(/<circle /g)).toHaveLength(7);
    expect(html.match(/<line /g)).toHaveLength(6);
  });

  it("shrinks long titles and titles with descriptions", () => {
    const fontSize = (value: SocialCardInput) => {
      const html = SOCIAL_CARD_TEMPLATES.notebook.renderHtml(value);
      return /\.copy \{[^}]*font-size: (\d+)px/.exec(html)?.[1];
    };

    expect(fontSize(input({ title: "Daily note", description: "" }))).toBe("76");
    expect(fontSize(input({ title: "a".repeat(40), description: "" }))).toBe("76");
    expect(fontSize(input({ title: "a".repeat(41), description: "" }))).toBe("58");
    expect(fontSize(input({ title: "a".repeat(20), description: "Summary" }))).toBe("76");
    expect(fontSize(input({ title: "a".repeat(21), description: "Summary" }))).toBe("58");
  });

  it("keeps the classic card fields and escapes them", () => {
    const html = SOCIAL_CARD_TEMPLATES.classic.renderHtml(
      input({
        title: "<Title>",
        description: "A & B",
        siteName: "<Site>",
        host: "host.example",
        iconGlyph: "folder",
      }),
    );

    expect(html).toContain("&lt;Title&gt;");
    expect(html).toContain("&lt;Site&gt;");
    expect(html).toContain("A &amp; B");
    expect(html).toContain("host.example");
    expect(html).toContain("mark-glyph");
  });
});
