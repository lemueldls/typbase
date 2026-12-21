import type { ThemePaletteTokens } from "@typbase/typing";

import { THEME_PALETTE_TOKEN_KEYS } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import { paletteCss, typstCalloutCss, typstHeadingCss } from "../src/lib/typstHtmlStyle";

function palette(): ThemePaletteTokens {
  return Object.fromEntries(
    THEME_PALETTE_TOKEN_KEYS.map((key) => [key, "#123456"]),
  ) as ThemePaletteTokens;
}

describe("HTML document styles", () => {
  it("exports every palette token as a CSS variable", () => {
    const css = paletteCss(palette());

    expect(css).toContain("--color-surface:#123456;");
    expect(css).toContain("--color-red:#123456;");
    expect(css).toContain("--color-violet:#123456;");
    expect(css).toContain("--color-on-accent:");
  });

  it("maps Typst heading levels to the shifted HTML tags", () => {
    const css = typstHeadingCss(".site-page");

    expect(css).toContain(
      ".site-page h2{font-size:2em;font-weight:400;line-height:1.25;color:var(--color-accent);}",
    );
    expect(css).toContain(
      '.site-page [role="heading"][aria-level="7"]{font-size:0.875em;font-weight:500;line-height:1.25;color:var(--color-red);}',
    );
  });

  it("scopes to the document root when no prefix is given", () => {
    expect(typstHeadingCss()).toContain("h2{font-size:2em;");
  });

  it("maps every callout kind to its palette tokens", () => {
    const css = typstCalloutCss(".site-page");

    expect(css).toContain(
      ".site-page .callout-info{border-inline-start-color:var(--color-info);background:var(--color-info-soft)}",
    );
    expect(css).toContain(
      ".site-page .callout-warning{border-inline-start-color:var(--color-warning);background:var(--color-warning-soft)}",
    );
    expect(css).toContain(
      ".site-page .callout-quote{border-inline-start-color:var(--color-text-secondary);background:var(--color-surface-2)}",
    );
  });
});
