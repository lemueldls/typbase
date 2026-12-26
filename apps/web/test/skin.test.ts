import type { ThemeSeeds } from "@typbase/typing";

import {
  backdropCssVars,
  backdropFor,
  canonicalJson,
  contrastRatio,
  expandSeeds,
  parseThemeFile,
  settingsFromSkin,
  skinFromSettings,
  skinHash,
  skinToCssVars,
  validateSkin,
  validateThemeFile,
  type Skin,
} from "@typbase/skin";
import { DEFAULT_BACKDROP, DEFAULT_SETTINGS, THEME_SEED_KEYS } from "@typbase/typing";
import { describe, expect, it } from "vitest";

const seeds: ThemeSeeds = Object.fromEntries(
  THEME_SEED_KEYS.map((key) => [
    key,
    key === "surface"
      ? "#ffffff"
      : key === "text"
        ? "#111111"
        : key === "backdrop"
          ? "#dddddd"
          : "#777777",
  ]),
) as ThemeSeeds;

function fixtureSkin(): Skin {
  return {
    schema: "typbase.skin.v1",
    palette: {
      light: expandSeeds(seeds, "light"),
      dark: expandSeeds({ ...seeds, surface: "#111111", text: "#eeeeee" }, "dark"),
    },
    geometry: { size: "default", density: "default", radius: "default" },
    typography: {
      font: "Iosevka Concrete Text",
      mathFont: null,
      codeFont: null,
      textSize: 16,
      ligatures: true,
      kerning: true,
    },
    backdrop: { pattern: "dots", intensity: "medium" },
  };
}

describe("skin schema", () => {
  it("accepts a complete skin", () => {
    const result = validateSkin(fixtureSkin());
    expect(result.ok).toBe(true);
    expect(result.value?.palette.light.surface).toBe("#ffffff");
  });

  it("rejects unknown fields and missing tokens", () => {
    const skin = fixtureSkin() as unknown as Record<string, unknown>;
    skin.extra = true;
    const palette = skin.palette as { light: Record<string, string> };
    delete palette.light.accent;

    const result = validateSkin(skin);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.path === "extra")).toBe(true);
    expect(result.errors.some((error) => error.path.includes("accent"))).toBe(true);
  });

  it("rejects a color the renderer cannot read", () => {
    const skin = fixtureSkin();
    skin.palette.light.accent = "hsl(180 50% 40%)";
    const result = validateSkin(skin);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.path.endsWith("accent"))).toBe(true);
  });

  it("warns when text contrast is too low", () => {
    const skin = fixtureSkin();
    skin.palette.light.text = "#fefefe";
    const result = validateSkin(skin);
    expect(result.ok).toBe(true);
    expect(result.warnings.some((warning) => warning.pair.includes("text on surface"))).toBe(true);
  });

  it("hashes canonically", async () => {
    const skin = fixtureSkin();
    const a = await skinHash(skin);
    const b = await skinHash(JSON.parse(JSON.stringify(skin)) as Skin);
    expect(a).toBe(b);
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it("writes CSS variables used by the app", () => {
    const vars = skinToCssVars(fixtureSkin(), "light");
    expect(vars["--color-surface"]).toBe("#ffffff");
    expect(vars["--ui-density"]).toBe("1");
    expect(vars["--color-backdrop"]).toBe("#dddddd");
    expect(vars["--backdrop-mask"]).toContain("data:image/svg+xml");
    expect(vars["--backdrop-mask-size"]).toBe("20px 20px");
    expect(Number(vars["--backdrop-opacity"])).toBeGreaterThan(0);
    // A mid-gray solid is past the AA threshold for white, so black wins.
    expect(vars["--color-on-accent"]).toBe("#000000");
    expect(vars["--color-on-danger"]).toBe("#000000");
    expect(vars["--font-sans"]).toContain("Iosevka Concrete Text");
  });

  it("uses the page background for on-colors when it has enough contrast", () => {
    const skin = fixtureSkin();
    skin.palette.dark.danger = "#e28f87";

    const vars = skinToCssVars(skin, "dark");
    expect(vars["--color-on-danger"]).toBe("#111111");
  });

  it("derives a backdrop for skins written before the token", () => {
    const skin = fixtureSkin() as unknown as Record<string, unknown>;
    const palette = skin.palette as { light: Record<string, string> };
    delete palette.light.backdrop;

    const result = validateSkin(skin);
    expect(result.ok).toBe(true);
    expect(result.value?.palette.light.backdrop).toBe(backdropFor({ surface: "#ffffff" }, "light"));
    expect(result.value?.palette.light.backdrop).toBe("#ffffff");
    expect(backdropFor({ surface: "#cccccc" }, "light")).toBe("#e6e6e6");
  });

  it("defaults and validates the backdrop pattern", () => {
    const missing = fixtureSkin() as unknown as Record<string, unknown>;
    delete missing.backdrop;
    const defaults = validateSkin(missing);
    expect(defaults.ok).toBe(true);
    expect(defaults.value?.backdrop).toEqual(DEFAULT_BACKDROP);

    const badPattern = fixtureSkin();
    badPattern.backdrop.pattern = "unknown" as never;
    const patternResult = validateSkin(badPattern);
    expect(patternResult.ok).toBe(false);
    expect(patternResult.errors.some((error) => error.path === "backdrop.pattern")).toBe(true);

    const badIntensity = fixtureSkin();
    badIntensity.backdrop.intensity = "max" as never;
    const intensityResult = validateSkin(badIntensity);
    expect(intensityResult.ok).toBe(false);
    expect(intensityResult.errors.some((error) => error.path === "backdrop.intensity")).toBe(true);
  });

  it("hides the backdrop layer for none and unknown values", () => {
    expect(backdropCssVars(undefined)["--backdrop-opacity"]).toBe("0");
    expect(backdropCssVars(undefined)["--backdrop-mask"]).toBe("none");
    const none = backdropCssVars({ pattern: "none", intensity: "strong" });
    expect(none["--backdrop-opacity"]).toBe("0");
    const strong = backdropCssVars({ pattern: "grid", intensity: "strong" });
    const subtle = backdropCssVars({ pattern: "grid", intensity: "subtle" });
    expect(Number(strong["--backdrop-opacity"])).toBeGreaterThan(
      Number(subtle["--backdrop-opacity"]),
    );
  });

  it("maps a skin into workspace settings", () => {
    const patch = settingsFromSkin(fixtureSkin(), {
      source: "at://did/at.typbase.theme/test",
      version: "1.0.0",
    });
    expect(patch.themeName).toBe("custom");
    expect(patch.themeCustom?.light.surface).toBe("#ffffff");
    expect(patch.backdrop).toEqual({ pattern: "dots", intensity: "medium" });
    expect(patch.themeProvenance?.source).toBe("at://did/at.typbase.theme/test");
    expect(patch.themeProvenance?.modified).toBe(false);
  });

  it("round-trips the authoring file", () => {
    const file = {
      schema: "typbase.theme.v1",
      name: "Test",
      skin: fixtureSkin(),
    } as const;
    const verified = validateThemeFile(file);
    expect(verified.ok).toBe(true);
    expect(parseThemeFile(file).name).toBe("Test");
    expect(parseThemeFile(file).skin.backdrop.pattern).toBe("dots");

    const settings = { ...DEFAULT_SETTINGS, ...settingsFromSkin(fixtureSkin()) };
    expect(skinFromSettings(settings, fixtureSkin().palette).backdrop).toEqual({
      pattern: "dots",
      intensity: "medium",
    });
  });

  it("keeps the contrast helper honest", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 1);
  });
});

describe("workspace defaults", () => {
  it("has the provenance defaults", () => {
    expect(DEFAULT_SETTINGS.themeProvenance.source).toBeNull();
  });
});
