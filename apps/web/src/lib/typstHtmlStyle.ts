import type { ThemePaletteTokens } from "@typbase/typing";

import { paletteCssVars } from "@typbase/skin";

/**
 * Typst's HTML export shifts heading levels by one so `title` can own `<h1>`.
 * A Typst level 1 heading becomes `<h2>`, and level 6 becomes a `role=heading`
 * div at `aria-level=7`.
 */
const HEADING_RULES = [
  ["h1", "2.1em", 650, "text"],
  ["h2", "2em", 400, "accent"],
  ["h3", "1.75em", 400, "violet"],
  ["h4", "1.5em", 400, "cyan"],
  ["h5", "1.375em", 400, "green"],
  ["h6", "1em", 500, "yellow"],
  ['[role="heading"][aria-level="7"]', "0.875em", 500, "red"],
] as const;

/** `--color-*` declarations for one palette. */
export function paletteCss(palette: ThemePaletteTokens): string {
  return Object.entries(paletteCssVars(palette))
    .map(([name, value]) => `${name}:${value};`)
    .join("");
}

/**
 * Heading styles shared by the published site and standalone HTML exports.
 * The colors read `--color-*`, so a site can swap palettes without recompiling.
 */
export function typstHeadingCss(scope = ""): string {
  const prefix = scope ? `${scope} ` : "";

  return HEADING_RULES.map(
    ([selector, size, weight, color]) =>
      `${prefix}${selector}{font-size:${size};font-weight:${weight};line-height:1.25;color:var(--color-${color});}`,
  ).join("\n");
}
