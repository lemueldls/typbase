import type { SiteCardTemplateRef, ThemePaletteTokens } from "@typbase/typing";

export interface SocialCardInput {
  title: string;
  description: string;
  siteName: string;
  /** Kicker above the title. Empty hides it. */
  kind: string;
  /** Bottom-left attribution. Empty hides it. */
  author: string;
  /** Public host for templates that show it. */
  host: string;
  /** Palette mode selected for this card. */
  theme: "light" | "dark";
  /** Full resolved palette for the selected mode. */
  palette: ThemePaletteTokens;
  /** Both resolved variants, for templates that choose their own mode. */
  palettes: {
    light: ThemePaletteTokens;
    dark: ThemePaletteTokens;
  };
  icon?: string;
  fontFamily?: string;
}

export interface SocialCardTemplate {
  id: SiteCardTemplateRef;
  /** Bump when template behavior changes; generated image paths hash this. */
  revision: number;
  source: string;
}
