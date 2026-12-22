import type { SiteSettings, ThemePaletteTokens, WorkspaceSettings } from "@typbase/typing";

import { uiScale } from "@typbase/skin";
import graphScriptCode from "virtual:typbase-graph-script";
import siteCss from "virtual:typbase-site-css";
import siteScriptCode from "virtual:typbase-site-script";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

import { paletteCss, typstCalloutCss, typstHeadingCss } from "~/lib/typstHtmlStyle";

import type { SiteBuildNavigationGroup, SiteBuildPage } from "./build";

import SiteDocument from "../../components/site/SiteDocument.vue";
import { siteSlug } from "./slug";
import { absoluteUrl, relativeUrl } from "./urls";

export { absoluteUrl, relativeUrl };

interface ShellInput {
  site: SiteSettings;
  settings: WorkspaceSettings;
  name: string;
  title: string;
  description: string;
  url: string;
  baseUrl: string;
  root: string;
  body: string;
  headCss: string;
  navigation: SiteBuildNavigationGroup[];
  currentPageId: string;
  /** Palette the site opens with before a reader toggles it. */
  defaultTheme: "light" | "dark";
  /** Page language. Defaults to the workspace locale. */
  lang?: string;
  createdAt?: number;
  updatedAt?: number;
  ogImage?: string;
  ogImageAlt?: string;
  ogImageType?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  ogType?: "article" | "website";
  noindex?: boolean;
  standalone?: boolean;
}

/**
 * Renders one static site document. Vue's SSR renderer gives the templates a
 * real component model, so the site shell is markup rather than a long HTML
 * string. The result is plain HTML: nothing hydrates on the published site.
 */
export async function renderShell(input: ShellInput): Promise<string> {
  const { body, toc } = decorateHeadings(input.body);
  const app = createSSRApp(SiteDocument, {
    site: input.site,
    lang: input.lang || (input.settings.locale === "auto" ? "en" : input.settings.locale),
    name: input.name,
    title: input.title,
    description: input.description,
    url: input.url,
    baseUrl: input.baseUrl,
    root: input.root,
    body,
    headCss: input.headCss,
    navigation: input.navigation,
    toc,
    currentPageId: input.currentPageId,
    defaultTheme: input.defaultTheme,
    themeKey: siteSlug(input.site.slug || input.name || "site"),
    workspaceIcon: (input.settings.icon || "folder").replaceAll("-", "_"),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    ogImage: input.ogImage,
    ogImageAlt: input.ogImageAlt,
    ogImageType: input.ogImageType,
    ogImageWidth: input.ogImageWidth,
    ogImageHeight: input.ogImageHeight,
    ogType: input.ogType,
    noindex: input.noindex,
  });

  const html = await renderToString(app);

  // Vue's SSR output marks conditional and fragment boundaries with comments.
  // They are meaningful to a hydrating client and noise in a static site.
  return `<!doctype html>${html
    .replaceAll("<!--v-if-->", "")
    .replaceAll("<!--[-->", "")
    .replaceAll("<!--]-->", "")
    .replaceAll("<!---->", "")}`;
}

export async function renderHomeIndex(input: {
  site: SiteSettings;
  settings: WorkspaceSettings;
  name: string;
  baseUrl: string;
  navigation: SiteBuildNavigationGroup[];
  pages: SiteBuildPage[];
  defaultTheme: "light" | "dark";
  ogImage?: string;
  ogImageAlt?: string;
  ogImageType?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  standalone?: boolean;
}): Promise<string> {
  const { name, navigation, pages, site } = input;
  const groups = navigation
    .map(
      (group) => `<section class="site-index__group">
      <h2>${escapeHtml(group.name)}</h2>
      <ul>${group.pages
        .map(
          (page) =>
            `<li><a href="${relativeUrl("./", page.url)}">${escapeHtml(page.title)}</a></li>`,
        )
        .join("")}</ul>
    </section>`,
    )
    .join("");
  const body = `<h1>${escapeHtml(name)}</h1>
${site.description ? `<p>${escapeHtml(site.description)}</p>` : ""}
${groups || `<p>${pages.length} page${pages.length === 1 ? "" : "s"} published.</p>`}`;

  return renderShell({
    site,
    settings: input.settings,
    name,
    title: name,
    description: site.description,
    url: "/",
    baseUrl: input.baseUrl,
    root: "./",
    body,
    headCss: "",
    navigation,
    currentPageId: "",
    defaultTheme: input.defaultTheme,
    ogImage: input.ogImage,
    ogImageAlt: input.ogImageAlt,
    ogImageType: input.ogImageType,
    ogImageWidth: input.ogImageWidth,
    ogImageHeight: input.ogImageHeight,
    ogType: "website",
    standalone: input.standalone,
  });
}

export async function renderNotFound(input: {
  site: SiteSettings;
  settings: WorkspaceSettings;
  name: string;
  baseUrl: string;
  navigation: SiteBuildNavigationGroup[];
  defaultTheme: "light" | "dark";
  standalone?: boolean;
}): Promise<string> {
  return renderShell({
    ...input,
    site: { ...input.site, showSearch: false },
    title: "Page not found",
    description: "",
    url: "/404.html",
    root: "/",
    body: `<h1>Page not found</h1><p>This page does not exist or is no longer published.</p><p><a href="/">Back to ${escapeHtml(input.name)}</a></p>`,
    headCss: "",
    currentPageId: "",
  });
}

function decorateHeadings(body: string): {
  body: string;
  toc: Array<{ id: string; text: string; level: number }>;
} {
  const used = new Set<string>();
  const toc: Array<{ id: string; text: string; level: number }> = [];
  const output = body.replace(
    /<h([2-4])([^>]*)>([\s\S]*?)<\/h\1>/gi,
    (match, level: string, attrs: string, inner: string) => {
      const text = htmlToText(inner);
      if (!text) return match;
      const existing = /\bid=(["'])([^"']+)\1/i.exec(attrs)?.[2];
      const base = siteSlug(text);
      let id = existing ?? base;
      let suffix = 2;
      while (used.has(id)) id = `${base}-${suffix++}`;
      used.add(id);
      toc.push({ id, text, level: Number(level) });
      const nextAttrs = /\bid=/.test(attrs) ? attrs : `${attrs} id="${id}"`;

      return `<h${level}${nextAttrs}>${inner}</h${level}>`;
    },
  );

  return { body: output, toc };
}

export interface SiteFontFace {
  family: string;
  file: string;
  weight: number;
  style: "normal" | "italic" | "oblique";
}

export function siteStyles(input: {
  site: SiteSettings;
  settings: WorkspaceSettings;
  palettes: { light: ThemePaletteTokens; dark: ThemePaletteTokens };
  fonts: SiteFontFace[];
  inline?: boolean;
}): string {
  const { palettes, settings, fonts } = input;
  const radiusScale = uiScale({
    size: "default",
    density: "default",
    radius: settings.uiRadius ?? "default",
  }).radius;
  const fontFaces = fonts
    .map(
      (face) =>
        `@font-face{font-family:"${face.family.replace(/"/g, '\\"')}";src:url("../${face.file}") format("${face.file.endsWith(".otf") ? "opentype" : "truetype"}");font-weight:${face.weight};font-style:${face.style};font-display:swap;}`,
    )
    .join("\n");
  const textFont = settings.font || "Iosevka Concrete Text";
  const codeFont = settings.codeFont || "Iosevka Concrete Code";
  const mathFont = settings.mathFont || "Concrete Math";
  const iconFont = input.site.showIcons
    ? `@font-face{font-family:"Material Symbols Rounded";src:url("../fonts/MaterialSymbolsRounded.woff2") format("woff2");font-weight:100 700;font-style:normal;font-display:block;}`
    : "";

  return `${fontFaces}
${iconFont}
:root{
  color-scheme:light;
  ${paletteCss(palettes.light)}
  --site-bg:var(--color-surface);
  --site-surface:var(--color-surface-2);
  --site-surface-3:var(--color-surface-3);
  --site-text:var(--color-text);
  --site-muted:var(--color-text-secondary);
  --site-border:var(--color-border);
  --site-border-strong:var(--color-border-strong);
  --site-accent:var(--color-accent);
  --site-accent-soft:var(--color-accent-soft);
  --site-ok:var(--color-ok);
  --site-ok-soft:var(--color-ok-soft);
  --site-warning:var(--color-warning);
  --site-warning-soft:var(--color-warning-soft);
  --site-danger:var(--color-danger);
  --site-danger-soft:var(--color-danger-soft);
  --site-info:var(--color-info);
  --site-info-soft:var(--color-info-soft);
  --site-red:var(--color-red);
  --site-orange:var(--color-orange);
  --site-yellow:var(--color-yellow);
  --site-green:var(--color-green);
  --site-cyan:var(--color-cyan);
  --site-blue:var(--color-blue);
  --site-violet:var(--color-violet);
  --site-code:var(--color-code);
  --site-radius-scale:${radiusScale};
  --site-radius-xs:calc(0.25rem * var(--site-radius-scale));
  --site-radius-sm:calc(0.375rem * var(--site-radius-scale));
  --site-radius-md:calc(0.5rem * var(--site-radius-scale));
  --site-radius-lg:calc(0.75rem * var(--site-radius-scale));
  --site-control-radius:var(--site-radius-sm);
  --site-text-font:"${textFont}",ui-sans-serif,system-ui,sans-serif;
  --site-code-font:"${codeFont}",ui-monospace,SFMono-Regular,monospace;
  --site-math-font:"${mathFont}",serif;
}
html[data-theme="dark"]{
  color-scheme:dark;
  ${paletteCss(palettes.dark)}
}
${typstHeadingCss(".site-page")}
${typstCalloutCss(".site-page")}
${siteCss}`;
}

export function siteScript(): string {
  return siteScriptCode;
}

export function graphScript(): string {
  return graphScriptCode;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function sitemap(pages: SiteBuildPage[], baseUrl: string): string {
  const entries = pages
    .filter((page) => page.visibility === "public")
    .map(
      (page) =>
        `  <url><loc>${escapeHtml(absoluteUrl(baseUrl, page.url))}</loc><lastmod>${new Date(page.updatedAt).toISOString()}</lastmod></url>`,
    );
  if (!pages.some((page) => page.url === "/")) {
    entries.unshift(`  <url><loc>${escapeHtml(absoluteUrl(baseUrl, "/"))}</loc></url>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`;
}

export function robots(baseUrl: string): string {
  return `User-agent: *\nAllow: /\nSitemap: ${absoluteUrl(baseUrl, "/sitemap.xml")}\n`;
}

export function feed(name: string, pages: SiteBuildPage[], baseUrl: string): string {
  const items = pages
    .filter((page) => page.visibility === "public" && page.includeInFeed)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 50)
    .map(
      (page) => `    <item>
      <title>${escapeHtml(page.title)}</title>
      <link>${escapeHtml(absoluteUrl(baseUrl, page.url))}</link>
      <guid>${escapeHtml(absoluteUrl(baseUrl, page.url))}</guid>
      <pubDate>${new Date(page.createdAt).toUTCString()}</pubDate>
      <description>${escapeHtml(page.description)}</description>
    </item>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeHtml(name)}</title>
    <link>${escapeHtml(baseUrl)}</link>
    <description>${escapeHtml(name)}</description>
${items}
  </channel>
</rss>
`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
