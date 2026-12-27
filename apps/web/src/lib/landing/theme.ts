export type LandingTheme = "light" | "dark";

export const LANDING_THEME_KEY = "theme";

export function readLandingTheme(): LandingTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function applyLandingTheme(theme: LandingTheme): void {
  const root = document.documentElement;
  const style = root.style;
  for (let index = style.length - 1; index >= 0; index--) {
    const key = style[index];
    if (key?.startsWith("--")) style.removeProperty(key);
  }
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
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
  applyLandingTheme(initial);
  onChange(initial);
  const onSystemChange = () => {
    try {
      if (localStorage.getItem(LANDING_THEME_KEY)) return;
    } catch {
      // Follow the system preference when storage is unavailable.
    }
    const next: LandingTheme = media.matches ? "dark" : "light";
    applyLandingTheme(next);
    onChange(next);
  };
  media.addEventListener("change", onSystemChange);

  return () => {
    media.removeEventListener("change", onSystemChange);
  };
}
