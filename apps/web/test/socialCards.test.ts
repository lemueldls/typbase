import type { ThemePaletteTokens } from "@typbase/typing";

import { DEFAULT_SITE_SETTINGS } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import type { SocialCardInput, SocialCardTemplate } from "../src/lib/site/cards";

import {
  customCardTemplateId,
  customCardTemplateRef,
  findCustomCardTemplate,
  resolveSocialCardTemplate,
  socialCardTemplateKey,
  STARTER_CARD_TEMPLATE,
} from "../src/lib/site/cards";
import {
  assertCardSvg,
  assertCardTemplateSource,
  CARD_TEMPLATE_IMPORT,
  MAX_CARD_SVG_BYTES,
  MAX_CARD_TEMPLATE_BYTES,
  typstCardSource,
} from "../src/lib/site/cards/typst";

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
  accentSoft: "#dee8e7",
  ok: "#3f704e",
  okSoft: "#e3e9e4",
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

const darkPalette: ThemePaletteTokens = {
  ...palette,
  backdrop: "#0d0e0f",
  surface: "#18191a",
  text: "#e8e9e8",
};

function input(overrides: Partial<SocialCardInput> = {}): SocialCardInput {
  return {
    title: "Daily note",
    description: "A short summary",
    siteName: "Field notes",
    kind: "Field notes",
    author: "",
    host: "notes.example.com",
    theme: "light",
    palette,
    palettes: { light: palette, dark: darkPalette },
    ...overrides,
  };
}

describe("social card templates", () => {
  it("defaults sites to page cards with the notebook template", () => {
    expect(DEFAULT_SITE_SETTINGS.socialImages).toBe("page");
    expect(DEFAULT_SITE_SETTINGS.cardTemplate).toBe("notebook");
    expect(DEFAULT_SITE_SETTINGS.cardTheme).toBe("match");
  });

  it("resolves the notebook template and falls back from unknown ids", () => {
    expect(resolveSocialCardTemplate(DEFAULT_SITE_SETTINGS, "notebook").id).toBe("notebook");
    expect(resolveSocialCardTemplate(DEFAULT_SITE_SETTINGS, "classic").id).toBe("notebook");
    expect(resolveSocialCardTemplate(DEFAULT_SITE_SETTINGS, "removed").id).toBe("notebook");
    expect(resolveSocialCardTemplate(DEFAULT_SITE_SETTINGS, undefined).id).toBe("notebook");
  });

  it("resolves local templates and falls back to the site template", () => {
    const custom = STARTER_CARD_TEMPLATE;
    const site = {
      ...DEFAULT_SITE_SETTINGS,
      cardTemplate: "notebook" as const,
      cardTemplates: { abc: { name: "Custom", source: custom } },
    };
    const ref = customCardTemplateRef("abc");

    expect(customCardTemplateId(ref)).toBe("abc");
    expect(customCardTemplateId("notebook")).toBeNull();
    expect(findCustomCardTemplate(site, ref)?.template.source).toBe(custom);
    expect(resolveSocialCardTemplate(site, ref)).toMatchObject({ id: ref, source: custom });
    expect(resolveSocialCardTemplate(site, "custom:missing").id).toBe("notebook");
    expect(resolveSocialCardTemplate({ ...site, cardTemplate: ref }, "custom:missing").id).toBe(
      ref,
    );
  });

  it("includes template revisions and source hashes in cache keys", () => {
    const notebook = resolveSocialCardTemplate(DEFAULT_SITE_SETTINGS);
    expect(notebook.source).toContain("#let render(card)");
    expect(socialCardTemplateKey(notebook)).toMatch(/^notebook:6:[0-9a-f]{8}$/);
    const changed: SocialCardTemplate = { ...notebook, revision: 7 };
    expect(socialCardTemplateKey(changed)).not.toBe(socialCardTemplateKey(notebook));
    expect(socialCardTemplateKey({ ...notebook, source: `${notebook.source}\n// edit` })).not.toBe(
      socialCardTemplateKey(notebook),
    );
  });

  it("keeps the starter template within the source cap", () => {
    expect(() => assertCardTemplateSource(STARTER_CARD_TEMPLATE)).not.toThrow();
    expect(STARTER_CARD_TEMPLATE).toContain("#let render(card)");
  });
});

describe("Typst card source", () => {
  it("wraps the template in the host page shell and passes the full palette context", () => {
    const source = typstCardSource(
      input({
        title: 'Line "one"\\two\nthree',
        description: "Tab\there",
        theme: "dark",
        palette: darkPalette,
      }),
      "svg",
    );

    expect(source).toContain(`#import "${CARD_TEMPLATE_IMPORT}": render`);
    expect(source).toContain(
      '#set page(width: 1200pt, height: 630pt, margin: 0pt, fill: rgb("#18191a"))',
    );
    expect(source).toContain('title: "Line \\"one\\"\\\\two\\nthree"');
    expect(source).toContain('description: "Tab\\there"');
    expect(source).toContain('theme: "dark"');
    expect(source).toContain('host: "notes.example.com"');
    expect(source).toContain('icon: "/card/icon.svg"');
    expect(source).toContain('backdrop: rgb("#0d0e0f")');
    expect(source).toContain('surface3: rgb("#e7eae8")');
    expect(source).toContain('accentSoft: rgb("#dee8e7")');
    expect(source).toContain('overlay: rgb("#000000cc")');
    expect(source).toContain("palettes: (");
    expect(source).toContain('light: (\n      backdrop: rgb("#fcfcfc"),');
    expect(source).toContain('dark: (\n      backdrop: rgb("#0d0e0f"),');
    expect(source).toContain("#render(card)");
  });

  it("uses the image extension for the icon path and omits a missing icon", () => {
    expect(typstCardSource(input(), "png")).toContain('icon: "/card/icon.png"');
    expect(typstCardSource(input(), null)).toContain('icon: ""');
  });

  it("rejects oversized or malformed input", () => {
    expect(() => typstCardSource(input({ description: "a".repeat(2001) }), null)).toThrow(
      /too long/,
    );
    expect(() => typstCardSource(input({ palette: { ...palette, accent: "red" } }), null)).toThrow(
      /Unsupported card color/,
    );
    expect(() => assertCardTemplateSource("a".repeat(MAX_CARD_TEMPLATE_BYTES + 1))).toThrow(
      /too large/,
    );
  });
});

describe("Typst card SVG guard", () => {
  it("accepts one 1200 x 630 page and rejects other dimensions", () => {
    expect(() =>
      assertCardSvg('<svg viewBox="0 0 1200 630" width="1200pt" height="630pt"></svg>'),
    ).not.toThrow();
    expect(() => assertCardSvg('<svg viewBox="0 0 800 600"></svg>')).toThrow(/1200 x 630/);
    expect(() => assertCardSvg("<div></div>")).toThrow(/1200 x 630/);
  });

  it("rejects oversized SVG output", () => {
    const svg = `<svg viewBox="0 0 1200 630">${"x".repeat(MAX_CARD_SVG_BYTES)}</svg>`;
    expect(() => assertCardSvg(svg)).toThrow(/too large/);
  });
});
