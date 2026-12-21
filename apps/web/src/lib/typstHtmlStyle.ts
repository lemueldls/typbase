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

/**
 * Callout styles shared by the published site and standalone HTML exports.
 * Classes match the HTML emitted by `typbase.callout`.
 */
export function typstCalloutCss(scope = ""): string {
  const prefix = scope ? `${scope} ` : "";
  const rules = [
    [
      ".callout",
      "display:block;padding:.65rem .9rem;border-inline-start:3px solid var(--color-accent);border-radius:.25rem;background:var(--color-accent-soft);color:var(--color-text)",
    ],
    [".callout-title", "font-weight:600;margin-block-end:.35rem;color:inherit"],
    [
      ".callout-info",
      "border-inline-start-color:var(--color-info);background:var(--color-info-soft)",
    ],
    [
      ".callout-warning",
      "border-inline-start-color:var(--color-warning);background:var(--color-warning-soft)",
    ],
    [
      ".callout-danger",
      "border-inline-start-color:var(--color-danger);background:var(--color-danger-soft)",
    ],
    [
      ".callout-tip,.callout-success",
      "border-inline-start-color:var(--color-ok);background:var(--color-ok-soft)",
    ],
    [
      ".callout-question",
      "border-inline-start-color:var(--color-violet);background:var(--color-surface-2)",
    ],
    [
      ".callout-quote",
      "border-inline-start-color:var(--color-text-secondary);background:var(--color-surface-2)",
    ],
  ] as const;

  return rules.map(([selector, css]) => `${prefix}${selector}{${css}}`).join("\n");
}
