import type {
  BackdropSettings,
  CustomThemePalettes,
  ThemeMode,
  ThemePaletteTokens,
  ThemeSeeds,
  TypographySettings,
  UiDensity,
  UiRadius,
  UiSize,
} from "@typbase/typing";

import {
  backdropCssVars,
  backdropFor,
  fontStacks,
  paletteCssVars,
  themeCssVar,
  uiScale as skinUiScale,
} from "@typbase/skin";
import { DEFAULT_BACKDROP } from "@typbase/typing";

import { expandSeeds, normalizeCssColor } from "./palette";
import { lastWorkspaceId, THEME_CACHE_KEY, workspaceIdFromLocation } from "./workspaceRoute";

export interface ThemeDefinition {
  id: string;
  label: string;
  /** Seeds per mode. `light` may be null for dark-only themes. */
  variants: { light: ThemeSeeds | null; dark: ThemeSeeds };
}

export const THEMES: ThemeDefinition[] = [
  {
    id: "default",
    label: "Default",
    variants: {
      light: {
        surface: "#f9f9f8",
        surface2: "#f1f3f2",
        surface3: "#e7eae8",
        border: "#dbe0dd",
        borderStrong: "#c6ccc8",
        text: "#293133",
        textSecondary: "#66716f",
        accent: "#1f6f6b",
        ok: "#3f704e",
        warning: "#85600e",
        danger: "#b3443e",
        info: "#2f6f9f",
        red: "#b3443e",
        orange: "#9f5520",
        yellow: "#85600e",
        green: "#3f704e",
        cyan: "#2d7582",
        blue: "#2f6f9f",
        violet: "#6b538f",
        code: "#f1f4f2",
        backdrop: "#fcfcfc",
      },
      dark: {
        surface: "#18191a",
        surface2: "#202223",
        surface3: "#292c2d",
        border: "#35393a",
        borderStrong: "#4a4f50",
        text: "#e8e9e8",
        textSecondary: "#a0a8a5",
        accent: "#7fc4bc",
        ok: "#a3c794",
        warning: "#d8b46b",
        danger: "#e28f87",
        info: "#8bb6e0",
        red: "#e28f87",
        orange: "#dc9d6d",
        yellow: "#d8b46b",
        green: "#a3c794",
        cyan: "#8ec9d1",
        blue: "#8bb6e0",
        violet: "#b99bc7",
        code: "#121414",
        backdrop: "#0d0e0f",
      },
    },
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    variants: {
      light: {
        surface: "#eff1f5",
        surface2: "#e6e9ef",
        surface3: "#dce0e8",
        border: "#ccd0da",
        borderStrong: "#bcc0cc",
        text: "#4c4f69",
        textSecondary: "#6c6f85",
        accent: "#8839ef",
        ok: "#40a02b",
        warning: "#df8e1d",
        danger: "#d20f39",
        info: "#04a5e5",
        red: "#d20f39",
        orange: "#fe640b",
        yellow: "#df8e1d",
        green: "#40a02b",
        cyan: "#179299",
        blue: "#1e66f5",
        violet: "#8839ef",
        code: "#e6e9ef",
        backdrop: "#f7f8fa",
      },
      dark: {
        surface: "#1e1e2e",
        surface2: "#262636",
        surface3: "#313244",
        border: "#45475a",
        borderStrong: "#585b70",
        text: "#cdd6f4",
        textSecondary: "#a6adc8",
        accent: "#cba6f7",
        ok: "#a6e3a1",
        warning: "#f9e2af",
        danger: "#f38ba8",
        info: "#74c7ec",
        red: "#f38ba8",
        orange: "#fab387",
        yellow: "#f9e2af",
        green: "#a6e3a1",
        cyan: "#94e2d5",
        blue: "#89b4fa",
        violet: "#cba6f7",
        code: "#181825",
        backdrop: "#11111b",
      },
    },
  },
  {
    id: "nord",
    label: "Nord",
    variants: {
      light: {
        surface: "#eceff4",
        surface2: "#e5e9f0",
        surface3: "#d8dee9",
        border: "#c9d1de",
        borderStrong: "#b3bdd0",
        text: "#2e3440",
        textSecondary: "#5c6675",
        accent: "#5e81ac",
        ok: "#5f8a6e",
        warning: "#a3813f",
        danger: "#bf616a",
        info: "#5e81ac",
        red: "#bf616a",
        orange: "#d08770",
        yellow: "#ebcb8b",
        green: "#a3be8c",
        cyan: "#88c0d0",
        blue: "#81a1c1",
        violet: "#b48ead",
        code: "#e5e9f0",
        backdrop: "#f6f7fa",
      },
      dark: {
        surface: "#2e3440",
        surface2: "#3b4252",
        surface3: "#434c5e",
        border: "#4c566a",
        borderStrong: "#5f6b82",
        text: "#eceff4",
        textSecondary: "#a3b1c6",
        accent: "#88c0d0",
        ok: "#a3be8c",
        warning: "#ebcb8b",
        danger: "#bf616a",
        info: "#81a1c1",
        red: "#bf616a",
        orange: "#d08770",
        yellow: "#ebcb8b",
        green: "#a3be8c",
        cyan: "#88c0d0",
        blue: "#81a1c1",
        violet: "#b48ead",
        code: "#272b34",
        backdrop: "#242933",
      },
    },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    variants: {
      light: {
        surface: "#fbf1c7",
        surface2: "#f2e5bc",
        surface3: "#ebdbb2",
        border: "#d5c4a1",
        borderStrong: "#bdae93",
        text: "#3c3836",
        textSecondary: "#7c6f64",
        accent: "#79740e",
        ok: "#79740e",
        warning: "#b57614",
        danger: "#9d0006",
        info: "#076678",
        red: "#9d0006",
        orange: "#af3a03",
        yellow: "#b57614",
        green: "#79740e",
        cyan: "#427b58",
        blue: "#076678",
        violet: "#8f3f71",
        code: "#f2e5bc",
        backdrop: "#fdf8e3",
      },
      dark: {
        surface: "#282828",
        surface2: "#32302f",
        surface3: "#3c3836",
        border: "#504945",
        borderStrong: "#665c54",
        text: "#ebdbb2",
        textSecondary: "#a89984",
        accent: "#83a598",
        ok: "#b8bb26",
        warning: "#fabd2f",
        danger: "#fb4934",
        info: "#83a598",
        red: "#fb4934",
        orange: "#fe8019",
        yellow: "#fabd2f",
        green: "#b8bb26",
        cyan: "#8ec07c",
        blue: "#83a598",
        violet: "#d3869b",
        code: "#1d2021",
        backdrop: "#1d2021",
      },
    },
  },
  {
    id: "melange",
    label: "Melange",
    variants: {
      light: {
        surface: "#f1f1f1",
        surface2: "#e9e1db",
        surface3: "#d9d3ce",
        border: "#c9c1ba",
        borderStrong: "#b0a69c",
        text: "#54433a",
        textSecondary: "#7d6658",
        accent: "#bc5c00",
        ok: "#3a684a",
        warning: "#a06d00",
        danger: "#bf0021",
        info: "#2d7f8a",
        red: "#bf0021",
        orange: "#bc5c00",
        yellow: "#a06d00",
        green: "#3a684a",
        cyan: "#3d6568",
        blue: "#465aa4",
        violet: "#904180",
        code: "#e9e1db",
        backdrop: "#f8f8f8",
      },
      dark: {
        surface: "#292522",
        surface2: "#34302c",
        surface3: "#403a36",
        border: "#4a433d",
        borderStrong: "#5a5248",
        text: "#ece1d7",
        textSecondary: "#c1a78e",
        accent: "#e49b5d",
        ok: "#85b695",
        warning: "#ebc06d",
        danger: "#d47766",
        info: "#6fc3c9",
        red: "#d47766",
        orange: "#e49b5d",
        yellow: "#ebc06d",
        green: "#85b695",
        cyan: "#89b3b6",
        blue: "#a3a9ce",
        violet: "#cf9bc2",
        code: "#211e1c",
        backdrop: "#211e1c",
      },
    },
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    variants: {
      light: {
        surface: "#fffaf3",
        surface2: "#faf4ed",
        surface3: "#f2e9e1",
        border: "#dfdad9",
        borderStrong: "#cecacd",
        text: "#575279",
        textSecondary: "#797593",
        accent: "#d7827e",
        ok: "#286983",
        warning: "#ea9d34",
        danger: "#b4637a",
        info: "#56949f",
        red: "#b4637a",
        orange: "#d7827e",
        yellow: "#ea9d34",
        green: "#6d8f89",
        cyan: "#56949f",
        blue: "#286983",
        violet: "#907aa9",
        code: "#f2e9e1",
        backdrop: "#fffdf9",
      },
      dark: {
        surface: "#191724",
        surface2: "#1f1d2e",
        surface3: "#26233a",
        border: "#403d52",
        borderStrong: "#524f67",
        text: "#e0def4",
        textSecondary: "#908caa",
        accent: "#ebbcba",
        ok: "#9ccfd8",
        warning: "#f6c177",
        danger: "#eb6f92",
        info: "#31748f",
        red: "#eb6f92",
        orange: "#ebbcba",
        yellow: "#f6c177",
        green: "#95b1ac",
        cyan: "#9ccfd8",
        blue: "#31748f",
        violet: "#c4a7e7",
        code: "#21202e",
        backdrop: "#0d0c13",
      },
    },
  },
  {
    id: "evergarden",
    label: "Evergarden",
    variants: {
      light: {
        surface: "#f5efe6",
        surface2: "#f2eae1",
        surface3: "#e8ded5",
        border: "#d9d0c0",
        borderStrong: "#c3baa9",
        text: "#2b3034",
        textSecondary: "#455355",
        accent: "#8294ad",
        ok: "#91a77a",
        warning: "#c4aa80",
        danger: "#c58687",
        info: "#4a7c8c",
        red: "#c58687",
        orange: "#c69883",
        yellow: "#c4aa80",
        green: "#91a77a",
        cyan: "#719f96",
        blue: "#8294ad",
        violet: "#a897b8",
        code: "#ede5da",
        backdrop: "#faf7f3",
      },
      dark: {
        surface: "#232a2e",
        surface2: "#2b3338",
        surface3: "#343e44",
        border: "#3d484d",
        borderStrong: "#4a585c",
        text: "#f8f9e8",
        textSecondary: "#adc9bc",
        accent: "#b3e6db",
        ok: "#cbe3b3",
        warning: "#f5d098",
        danger: "#f57f82",
        info: "#7fc4c9",
        red: "#f57f82",
        orange: "#f7a182",
        yellow: "#f5d098",
        green: "#cbe3b3",
        cyan: "#b3e6db",
        blue: "#b2caed",
        violet: "#d2bdf3",
        code: "#1c2226",
        backdrop: "#171c1f",
      },
    },
  },
];

/** The "custom" theme id: merges the workspace palette over the default. */
export const CUSTOM_THEME_ID = "custom";

export function themeById(id: string): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}

export interface ResolvedTheme {
  /** Effective token map (custom overrides merged in). */
  palette: ThemePaletteTokens;
  /** Which CSS variant / renderer palette applies. */
  mode: "light" | "dark";
  /** The underlying definition, null for pure-custom. */
  definition: ThemeDefinition | null;
}

/**
 * Light palette for documents meant to be read on white or printed: uses the
 * active theme's light variant when it has one, else the default theme's light
 * variant. Custom overrides still apply, so a custom palette keeps its colors
 * rather than silently reverting to the named theme.
 */
export function resolveLightTheme(settings: {
  theme: ThemeMode;
  themeName?: string;
  themeCustom?: CustomThemePalettes | null;
}): ResolvedTheme {
  const def = themeById(settings.themeName ?? "default") ?? null;
  const fallback = THEMES[0]!;
  const seeds = def?.variants.light ?? fallback.variants.light ?? fallback.variants.dark;
  const useCustom = settings.themeName === CUSTOM_THEME_ID || !def;
  const custom: Partial<ThemePaletteTokens> = useCustom ? (settings.themeCustom?.light ?? {}) : {};
  const palette = {
    ...expandSeeds(seeds, "light"),
    ...normalizeCustom(custom),
    surface: "#ffffff",
  };
  if (useCustom && !custom.backdrop) palette.backdrop = backdropFor(palette, "light");

  return {
    palette,
    mode: "light",
    definition: def,
  };
}

/**
 * Resolves a theme + mode into concrete tokens.
 * - "custom" merges settings.themeCustom over the default palette. Named
 *   themes ignore a leftover custom palette so switching back and forth does
 *   not silently mask them.
 * - a theme without a light variant stays dark even in light mode.
 * - "auto" follows the OS preference.
 */
export function resolveTheme(settings: {
  theme: ThemeMode;
  themeName?: string;
  themeCustom?: CustomThemePalettes | null;
}): ResolvedTheme {
  const preferDark =
    settings.theme === "dark" || (settings.theme === "auto" && prefersDarkScheme());

  const def = themeById(settings.themeName ?? "default") ?? null;
  let seeds: ThemeSeeds;
  let mode: "light" | "dark";

  if (!def) {
    // Pure custom (or unknown id): use the default palette, flipped by mode.
    const fallback = THEMES[0]!;
    mode = preferDark ? "dark" : "light";
    seeds =
      mode === "dark"
        ? fallback.variants.dark
        : (fallback.variants.light ?? fallback.variants.dark);
  } else if (preferDark || !def.variants.light) {
    seeds = def.variants.dark;
    mode = "dark";
  } else {
    seeds = def.variants.light;
    mode = "light";
  }

  const useCustom = settings.themeName === CUSTOM_THEME_ID || !def;
  const custom: Partial<ThemePaletteTokens> = useCustom ? (settings.themeCustom?.[mode] ?? {}) : {};
  const palette = { ...expandSeeds(seeds, mode), ...normalizeCustom(custom) };
  if (useCustom && !custom.backdrop) palette.backdrop = backdropFor(palette, mode);

  return {
    palette,
    mode,
    definition: def,
  };
}

function prefersDarkScheme(): boolean {
  return (
    typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches
  );
}

/**
 * Stored custom palettes can predate the current token set or contain syntax no
 * parser downstream understands. Normalize what we can. Unknown keys merge
 * over the base as usual.
 */
function normalizeCustom(custom: Partial<ThemePaletteTokens>): Partial<ThemePaletteTokens> {
  return Object.fromEntries(
    Object.entries(custom).map(([key, value]) => [
      key,
      typeof value === "string" ? normalizeCssColor(value) : value,
    ]),
  ) as Partial<ThemePaletteTokens>;
}

/** The workspace font settings that also style the app chrome. */
export interface AppFontSettings {
  font?: string | null;
  mathFont?: string | null;
  codeFont?: string | null;
}

/** Everything the chrome needs from the workspace: fonts and the size scale. */
export interface AppChromeSettings extends AppFontSettings {
  uiSize?: UiSize;
  uiDensity?: UiDensity;
  uiRadius?: UiRadius;
  /** Document text size in pt. The editor renders 1pt as 1px. */
  textSize?: number;
  /** Editor-side mirror of the engine's typographic features. */
  typography?: TypographySettings;
  /** Desktop backdrop texture. */
  backdrop?: BackdropSettings;
}

export { fontStacks, themeCssVar };

export function uiScale(settings?: Pick<AppChromeSettings, "uiSize" | "uiDensity">): {
  size: number;
  density: number;
} {
  const scale = skinUiScale({
    size: settings?.uiSize ?? "default",
    density: settings?.uiDensity ?? "default",
    radius: "default",
  });

  return { size: scale.size, density: scale.density };
}

/** Applies the resolved tokens to <html> (CSS custom properties + data attrs). */
/**
 * The custom properties a resolved theme writes to the document root. Cached
 * verbatim so the pre-paint script can apply them before the app loads.
 */
export function themeCssVars(
  resolved: ResolvedTheme,
  settings?: AppChromeSettings,
): Record<string, string> {
  // Token keys are camelCase (`surface2`). The stylesheets read kebab-case
  // (`--color-surface-2`). Without the conversion the multiword tokens never
  // reached the DOM and themes fell back to the default palette.
  const vars = paletteCssVars(resolved.palette);
  Object.assign(vars, backdropCssVars(settings?.backdrop));

  // The chrome follows the workspace's text/math/code fonts.
  if (settings?.font) {
    const stacks = fontStacks(settings);
    vars["--font-sans"] = stacks.sans;
    vars["--font-mono"] = stacks.mono;
    vars["--font-math"] = stacks.math;
  }

  // Size presets multiply the token scale. tokens.css defines the fallbacks.
  const scale = skinUiScale({
    size: settings?.uiSize ?? "default",
    density: settings?.uiDensity ?? "default",
    radius: settings?.uiRadius ?? "default",
  });
  vars["--ui-size"] = String(scale.size);
  vars["--ui-density"] = String(scale.density);
  vars["--ui-radius"] = String(scale.radius);
  // The editor and the rendered headings follow the document text size. The
  // engine gets the same number for compiled output.
  vars["--doc-text-size"] = `${settings?.textSize ?? 16}px`;
  // The source text uses the same OpenType features the engine applies, so
  // toggling ligatures does not make the source and the render disagree.
  vars["--doc-font-features"] = fontFeatureSettings(settings?.typography);

  return vars;
}

/**
 * The `font-feature-settings` value matching Typst's `ligatures` and `kerning`
 * parameters. Typst maps `ligatures` onto `liga` and `clig`, so both tags go
 * off together.
 */
function fontFeatureSettings(typography: TypographySettings | undefined): string {
  if (!typography) return "normal";

  const features: string[] = [];
  if (!typography.ligatures) features.push('"liga" 0', '"clig" 0');
  if (!typography.kerning) features.push('"kern" 0');

  return features.length ? features.join(", ") : "normal";
}

export function applyThemeToDom(resolved: ResolvedTheme, settings?: AppChromeSettings): void {
  const root = document.documentElement;
  root.dataset.theme = resolved.mode;
  root.dataset.themeName = resolved.definition?.id ?? "custom";
  root.style.colorScheme = resolved.mode;

  for (const [key, value] of Object.entries(themeCssVars(resolved, settings))) {
    root.style.setProperty(key, value);
  }
}

// Last-applied settings cache. Workspace theme settings live in a Loro doc,
// which is async and boot-time-slow. Painting the correct palette on page
// load needs it earlier. Every apply writes the workspace's copy, and a client
// plugin restores it before the first app frame.

const THEME_CACHE_PREFIX = `${THEME_CACHE_KEY}:`;

type CachedThemeSettings = Parameters<typeof resolveTheme>[0] &
  AppChromeSettings & {
    vars?: Record<string, string>;
    mode?: "light" | "dark";
    /** Per-mode token maps so landing routes can switch modes without the store. */
    modes?: Partial<Record<"light" | "dark", Record<string, string>>>;
  };

/** Storage key for one workspace's pre-paint theme. */
function themeCacheKey(workspaceId: string): string {
  return `${THEME_CACHE_PREFIX}${workspaceId}`;
}

function cachedThemeModes(
  settings: Parameters<typeof resolveTheme>[0] & AppChromeSettings,
): Partial<Record<"light" | "dark", Record<string, string>>> {
  const modes: Partial<Record<"light" | "dark", Record<string, string>>> = {};
  const light = resolveTheme({ ...settings, theme: "light" });
  if (light.mode === "light") modes.light = themeCssVars(light, settings);
  const dark = resolveTheme({ ...settings, theme: "dark" });
  if (dark.mode === "dark") modes.dark = themeCssVars(dark, settings);

  return modes;
}

/**
 * Writes the applied settings for pre-paint. The workspace copy is what a
 * direct `/w/<id>` link reads, so two tabs on different workspaces cannot
 * overwrite each other's first frame. The global key stays as the fallback
 * for older builds and for `/app` before a workspace opens.
 */
export function cacheThemeSettings(settings: CachedThemeSettings, workspaceId = ""): void {
  try {
    const resolved = resolveTheme(settings);
    const payload = JSON.stringify({
      theme: settings.theme ?? "auto",
      themeName: settings.themeName ?? "default",
      themeCustom: settings.themeCustom ?? null,
      font: settings.font ?? null,
      mathFont: settings.mathFont ?? null,
      codeFont: settings.codeFont ?? null,
      uiSize: settings.uiSize ?? "default",
      uiDensity: settings.uiDensity ?? "default",
      uiRadius: settings.uiRadius ?? "default",
      textSize: settings.textSize ?? 16,
      backdrop: settings.backdrop ?? DEFAULT_BACKDROP,
      mode: resolved.mode,
      vars: themeCssVars(resolved, settings),
      modes: cachedThemeModes(settings),
    } satisfies CachedThemeSettings);

    localStorage.setItem(THEME_CACHE_KEY, payload);
    if (workspaceId) localStorage.setItem(themeCacheKey(workspaceId), payload);
  } catch {
    // Storage can be unavailable. The workspace apply still runs later.
  }
}

/** Pre-paint restore: tokens land before the first app frame. */
export function restoreCachedTheme(workspaceId = ""): void {
  try {
    const last = lastWorkspaceId();
    const id = workspaceId || workspaceIdFromLocation() || last;
    const keyed = id ? localStorage.getItem(themeCacheKey(id)) : null;
    // A keyed miss on a different workspace must not paint the last one.
    const raw = keyed ?? (id && last !== id ? null : localStorage.getItem(THEME_CACHE_KEY));
    if (!raw) return;

    const cached = JSON.parse(raw) as CachedThemeSettings;
    if (!cached.theme) return;

    applyThemeToDom(resolveTheme(cached), cached);
  } catch {
    // Corrupt cache: fall back to the defaults in main.css.
  }
}

/** Drops one workspace's pre-paint theme when that workspace is deleted. */
export function clearCachedTheme(workspaceId: string): void {
  try {
    localStorage.removeItem(themeCacheKey(workspaceId));
  } catch {
    // Storage can be unavailable. A stale key is only a flash.
  }
}

/** Drops every workspace's pre-paint theme when local storage is wiped. */
export function clearThemeCaches(): void {
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(THEME_CACHE_PREFIX));
    for (const key of keys) localStorage.removeItem(key);
    localStorage.removeItem(THEME_CACHE_KEY);
  } catch {
    // Storage can be unavailable. A stale key is only a flash.
  }
}
