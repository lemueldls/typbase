import type { SiteSettings, ThemePaletteTokens } from "@typbase/typing";

import { DEFAULT_SITE_SETTINGS } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  ogLocale,
  socialCardAuthor,
  socialCardHost,
  socialHost,
  socialImageAlt,
  socialImagePath,
} from "../src/lib/site/social";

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

const darkPalette = { ...palette, backdrop: "#0d0e0f", surface: "#18191a", text: "#e8e9e8" };
const cardTheme = {
  theme: "light" as const,
  palette,
  palettes: { light: palette, dark: darkPalette },
};

function site(overrides: Partial<SiteSettings["wisp"]> = {}): SiteSettings {
  return {
    ...DEFAULT_SITE_SETTINGS,
    wisp: { ...DEFAULT_SITE_SETTINGS.wisp, ...overrides },
  };
}

describe("social cards", () => {
  it("uses the standard card dimensions", () => {
    expect(OG_IMAGE_WIDTH).toBe(1200);
    expect(OG_IMAGE_HEIGHT).toBe(630);
  });

  it("builds readable alt text", () => {
    expect(socialImageAlt("Daily note", "My site")).toBe("Daily note · My site");
    expect(socialImageAlt("My site", "My site")).toBe("My site");
    expect(socialImageAlt("", "My site")).toBe("My site");
  });

  it("changes the image path when content, palette, variant, or template changes", () => {
    const first = socialImagePath(
      "page-1",
      "Daily note",
      "One",
      "My site",
      cardTheme,
      "notebook:3:12345678",
    );
    const second = socialImagePath(
      "page-1",
      "Daily note",
      "Two",
      "My site",
      cardTheme,
      "notebook:3:12345678",
    );
    const otherPalette = {
      ...cardTheme,
      palette: { ...palette, accent: "#ff0000" },
    };
    const otherVariant = {
      ...cardTheme,
      palettes: { light: palette, dark: { ...darkPalette, surface: "#000000" } },
    };
    const otherTemplate = socialImagePath(
      "page-1",
      "Daily note",
      "One",
      "My site",
      cardTheme,
      "other:1:12345678",
    );

    expect(first).toMatch(/^assets\/og\/daily-note-[0-9a-f]{8}\.png$/);
    expect(first).not.toBe(second);
    expect(first).not.toBe(
      socialImagePath(
        "page-1",
        "Daily note",
        "One",
        "My site",
        otherPalette,
        "notebook:3:12345678",
      ),
    );
    expect(first).not.toBe(
      socialImagePath(
        "page-1",
        "Daily note",
        "One",
        "My site",
        otherVariant,
        "notebook:3:12345678",
      ),
    );
    expect(first).not.toBe(otherTemplate);
  });

  it("derives the card host from the public URL", () => {
    expect(socialHost("https://notes.example.com")).toBe("notes.example.com");
    expect(socialHost("https://sites.wisp.place/did:plc:abc/notes")).toBe("sites.wisp.place");
    expect(socialHost()).toBe("typbase.at");
    expect(socialHost("not a url")).toBe("typbase.at");
  });

  it("keeps the explicit author separate from the verified host", () => {
    expect(socialCardAuthor({ author: "  @alice.example  " })).toBe("@alice.example");
    expect(socialCardAuthor({ author: "" })).toBe("");

    expect(
      socialCardHost(
        site({ domainStatus: "verified", customDomain: "notes.example.com" }),
        "https://notes.example.com",
      ),
    ).toBe("notes.example.com");
    expect(
      socialCardHost(
        site({ domainStatus: "verified", subdomain: "notes" }),
        "https://notes.wisp.place",
      ),
    ).toBe("notes.wisp.place");
    expect(socialCardHost(site(), "https://sites.wisp.place/did:plc:abc/notes")).toBe("");
    expect(
      socialCardHost(
        site({ domainStatus: "pending", customDomain: "notes.example.com" }),
        "https://notes.example.com",
      ),
    ).toBe("");
  });

  it("maps workspace locales to Open Graph locales", () => {
    expect(ogLocale("en")).toBe("en_US");
    expect(ogLocale("de")).toBe("de_DE");
    expect(ogLocale("pt-BR")).toBe("pt_BR");
  });
});
