export type LandingTheme = "light" | "dark";

export const LANDING_THEME_KEY = "theme";

const THEME_CACHE_KEY = "typbase:themeCache";

interface CachedTheme {
  theme?: string;
  modes?: Partial<Record<LandingTheme, Record<string, string>>>;
}

function readCachedTheme(): CachedTheme | null {
  try {
    const raw = localStorage.getItem(THEME_CACHE_KEY);

    return raw ? (JSON.parse(raw) as CachedTheme) : null;
  } catch {
    return null;
  }
}

function removeColorVars(root: HTMLElement): void {
  const style = root.style;
  for (let index = style.length - 1; index >= 0; index--) {
    const key = style[index];
    if (key?.startsWith("--color-")) style.removeProperty(key);
  }
}

function applyThemePalette(theme: LandingTheme): void {
  const root = document.documentElement;
  const vars = readCachedTheme()?.modes?.[theme];
  if (!vars) {
    removeColorVars(root);
    return;
  }
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
}

export function readLandingTheme(): LandingTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function applyLandingTheme(theme: LandingTheme, palette = true): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  if (palette) applyThemePalette(theme);
}

export function toggleLandingTheme(): LandingTheme {
  const next: LandingTheme = readLandingTheme() === "dark" ? "light" : "dark";
  applyLandingTheme(next);
  try {
    localStorage.setItem(LANDING_THEME_KEY, next);
  } catch {
    // The toggle still works for this page view.
  }
  return next;
}

export function watchLandingTheme(onChange: (theme: LandingTheme) => void): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const initial = readLandingTheme();
  applyLandingTheme(initial, false);
  onChange(initial);
  const onSystemChange = () => {
    try {
      if (localStorage.getItem(LANDING_THEME_KEY)) return;
    } catch {
      // Follow the system preference when storage is unavailable.
    }
    const cached = readCachedTheme();
    if (cached && (cached.theme === "light" || cached.theme === "dark")) return;
    const next: LandingTheme = media.matches ? "dark" : "light";
    applyLandingTheme(next);
    onChange(next);
  };
  media.addEventListener("change", onSystemChange);

  return () => {
    media.removeEventListener("change", onSystemChange);
  };
}
