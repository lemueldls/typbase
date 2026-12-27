import type { SiteSettings, ThemePaletteTokens } from "@typbase/typing";

import { siteSlug } from "./slug";

/** Open Graph and Twitter cards use the same 1.91:1 image. */
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export interface SocialCardTheme {
  theme: "light" | "dark";
  palette: ThemePaletteTokens;
  palettes: {
    light: ThemePaletteTokens;
    dark: ThemePaletteTokens;
  };
}

/** A deterministic bundle path for a generated site card. */
export function socialImagePath(
  key: string,
  title: string,
  description: string,
  siteName: string,
  cardTheme: SocialCardTheme,
  templateKey: string,
): string {
  const hash = shortHash(
    [key, title, description, siteName, JSON.stringify(cardTheme), templateKey].join("\u0000"),
  );

  return `assets/og/${siteSlug(title)}-${hash}.png`;
}

export function socialImageAlt(title: string, siteName: string): string {
  const cleanTitle = title.trim();
  const cleanSite = siteName.trim();
  if (!cleanTitle) return cleanSite;
  if (!cleanSite || cleanTitle === cleanSite) return cleanTitle;

  return `${cleanTitle} · ${cleanSite}`;
}

/** Host shown on a card; the product host covers missing or malformed URLs. */
export function socialHost(baseUrl?: string): string {
  if (!baseUrl) return "typbase.at";

  try {
    return new URL(baseUrl).host;
  } catch {
    return "typbase.at";
  }
}

/** Explicit card byline, such as @alice.example. */
export function socialCardAuthor(site: Pick<SiteSettings, "author">): string {
  return typeof site.author === "string" ? site.author.trim() : "";
}

/** Display host: only a verified custom domain or subdomain, never the shared host. */
export function socialCardHost(site: SiteSettings, baseUrl?: string): string {
  if (site.wisp.domainStatus !== "verified") return "";
  if (!site.wisp.customDomain.trim() && !site.wisp.subdomain.trim()) return "";
  if (!baseUrl) return "";

  try {
    return new URL(baseUrl).host;
  } catch {
    return "";
  }
}

/** Open Graph locale codes use an underscore, unlike the workspace locale. */
export function ogLocale(locale: string): string {
  const languages: Record<string, string> = {
    en: "en_US",
    de: "de_DE",
    es: "es_ES",
    fr: "fr_FR",
    zh: "zh_CN",
  };

  return languages[locale] ?? locale.replaceAll("-", "_");
}

function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}
