import type { SiteCardTemplateId, ThemePaletteTokens } from "@typbase/typing";

export interface SocialCardPalette {
  surface: string;
  surface2: string;
  border: string;
  text: string;
  textSecondary: string;
  accent: string;
  orange: string;
  yellow: string;
}

export interface SocialCardInput {
  title: string;
  description: string;
  /** Site or product name. Classic renders it beside the icon. */
  siteName: string;
  /** Kicker above the title. Empty hides it. */
  kind: string;
  /** Bottom-left attribution, usually the public host. */
  author: string;
  /** Public host. Classic shows it in the footer. */
  host: string;
  theme: "light" | "dark";
  palette: SocialCardPalette;
  icon?: string;
  iconGlyph?: string;
  fontFamily?: string;
}

export interface SocialCardTemplate {
  id: SiteCardTemplateId;
  /** Bump when template output changes; generated image paths hash this. */
  revision: number;
  renderHtml: (input: SocialCardInput) => string;
}

export function socialCardPalette(palette: ThemePaletteTokens): SocialCardPalette {
  return {
    surface: palette.surface,
    surface2: palette.surface2,
    border: palette.border,
    text: palette.text,
    textSecondary: palette.textSecondary,
    accent: palette.accent,
    orange: palette.orange,
    yellow: palette.yellow,
  };
}
