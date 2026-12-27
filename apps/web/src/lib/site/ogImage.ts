import type { ThemePaletteTokens } from "@typbase/typing";

import { renderCardInWorker } from "~/lib/renderWorker";

import type { SocialCardInput, SocialCardTemplate } from "./cards";
import type { CardIconFormat } from "./cards/typst";

import { defaultSocialCardTemplate, socialCardTemplateKey } from "./cards";
import { rasterizeCardSvg } from "./cards/raster";
import { assertCardSvg, typstCardSource } from "./cards/typst";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "./social";

/** Renders a social card from the resolved site palette through the Typst worker. */
export interface SiteSocialImageInput {
  title: string;
  description: string;
  siteName: string;
  /** Kicker above the title. Defaults to the site name. */
  kind?: string;
  /** Explicit card byline, usually a user handle. */
  author?: string;
  /** Verified public host, when the site has its own domain or subdomain. */
  host?: string;
  theme?: "light" | "dark";
  palette: ThemePaletteTokens;
  palettes: {
    light: ThemePaletteTokens;
    dark: ThemePaletteTokens;
  };
  /** Workspace Material Symbol rendered into the card icon asset. */
  iconGlyph?: string;
  /** Effective text family installed in the worker. */
  fontFamily?: string;
  /** Font faces that key cached cards. */
  fonts?: SiteSocialFont[];
  template: SocialCardTemplate;
  /** Fall back to the built-in notebook card when Typst compilation fails. */
  fallback?: boolean;
}

export interface SiteSocialFont {
  name: string;
  data: Uint8Array;
  weight: number;
  style?: string;
}

interface CardIcon {
  bytes: Uint8Array;
  format: CardIconFormat;
}

let iconPromise: Promise<CardIcon | null> | undefined;
const glyphIconCache = new Map<string, Promise<CardIcon | null>>();
const typstCardCache = new Map<string, Promise<Uint8Array>>();
const byteHashCache = new WeakMap<Uint8Array, string>();
const CARD_CACHE_LIMIT = 64;
const GLYPH_ICON_SIZE = 92;
const GLYPH_ICON_SCALE = 3;
const GLYPH_FONT_SIZE = 76;

export async function renderSiteSocialImage(
  input: SiteSocialImageInput,
): Promise<Uint8Array | null> {
  if (typeof window === "undefined") return null;

  const template = input.template;
  const icon = await loadCardIcon(input.iconGlyph, input.palette.accent);
  const host = input.host ?? "";
  const card: SocialCardInput = {
    title: input.title,
    description: input.description,
    siteName: input.siteName,
    kind: input.kind ?? input.siteName,
    author: input.author ?? "",
    host,
    theme: input.theme ?? "light",
    palette: input.palette,
    palettes: input.palettes,
    fontFamily: input.fontFamily || "Iosevka Concrete Text",
  };

  try {
    return await renderTypstCard(template, card, icon, input.fonts);
  } catch (cause) {
    const fallback = defaultSocialCardTemplate();
    if (input.fallback === false || fallback.id === template.id) throw cause;
    console.warn("[site] Card template failed; using fallback:", cause);
    return renderTypstCard(fallback, card, icon, input.fonts);
  }
}

function renderTypstCard(
  template: SocialCardTemplate,
  card: SocialCardInput,
  icon: CardIcon | null,
  fonts: SiteSocialFont[] | undefined,
): Promise<Uint8Array> {
  const cacheKey = [
    socialCardTemplateKey(template),
    JSON.stringify(card),
    icon ? `${icon.format}:${byteHash(icon.bytes)}` : "",
    fontSignature(fonts),
  ].join("\u0000");
  const cached = typstCardCache.get(cacheKey);
  if (cached) {
    typstCardCache.delete(cacheKey);
    typstCardCache.set(cacheKey, cached);
    return cached;
  }

  const source = typstCardSource(card, icon?.format);
  const pending = (async () => {
    const { svg } = await renderCardInWorker({
      template: template.source,
      source,
      icon: icon?.bytes,
      iconFormat: icon?.format,
    });
    assertCardSvg(svg);
    return rasterizeCardSvg(svg, OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT);
  })().catch((error: unknown) => {
    if (typstCardCache.get(cacheKey) === pending) typstCardCache.delete(cacheKey);
    throw error;
  });
  typstCardCache.set(cacheKey, pending);
  while (typstCardCache.size > CARD_CACHE_LIMIT) {
    const oldest = typstCardCache.keys().next().value;
    if (oldest === undefined) break;
    typstCardCache.delete(oldest);
  }

  return pending;
}

async function loadCardIcon(glyph: string | undefined, accent: string): Promise<CardIcon | null> {
  if (glyph) {
    const key = `${glyph}\u0000${accent}`;
    let pending = glyphIconCache.get(key);
    if (!pending) {
      pending = renderGlyphIcon(glyph, accent).catch(() => null);
      glyphIconCache.set(key, pending);
      while (glyphIconCache.size > CARD_CACHE_LIMIT) {
        const oldest = glyphIconCache.keys().next().value;
        if (oldest === undefined) break;
        glyphIconCache.delete(oldest);
      }
    }
    const rendered = await pending;
    if (rendered) return rendered;
    glyphIconCache.delete(key);
  }

  return loadIcon();
}

async function renderGlyphIcon(glyph: string, accent: string): Promise<CardIcon | null> {
  if (!document.fonts?.load) return null;
  const pixelSize = GLYPH_ICON_SIZE * GLYPH_ICON_SCALE;
  const fontSize = GLYPH_FONT_SIZE * GLYPH_ICON_SCALE;
  const faces = await document.fonts.load(`400 ${fontSize}px "Material Symbols Rounded"`, glyph);
  if (!faces.length) return null;

  const canvas = document.createElement("canvas");
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.font = `400 ${fontSize}px "Material Symbols Rounded"`;
  context.fillStyle = accent;
  context.textBaseline = "alphabetic";
  const metrics = context.measureText(glyph);
  const boundsWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  const boundsHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  const x = (pixelSize - boundsWidth) / 2 + metrics.actualBoundingBoxLeft;
  const y = (pixelSize - boundsHeight) / 2 + metrics.actualBoundingBoxAscent;
  context.fillText(glyph, x, y);

  const blob = await canvasToBlob(canvas);
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), format: "png" };
}

async function loadIcon(): Promise<CardIcon | null> {
  if (iconPromise) return iconPromise;

  iconPromise = (async () => {
    const response = await fetch(new URL("/icon.svg", window.location.origin));
    if (!response.ok) return null;

    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      format: "svg" as const,
    };
  })().catch(() => null);

  return iconPromise;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function fontSignature(fonts: SiteSocialFont[] | undefined): string {
  if (!fonts?.length) return "default";

  return fonts
    .map((font) => `${font.name}:${font.weight}:${font.style ?? "normal"}:${byteHash(font.data)}`)
    .join("|");
}

function byteHash(bytes: Uint8Array): string {
  const cached = byteHashCache.get(bytes);
  if (cached) return cached;

  let hash = 0x811c9dc5;
  for (let index = 0; index < bytes.length; index++) {
    hash ^= bytes[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  const value = (hash >>> 0).toString(16).padStart(8, "0");
  byteHashCache.set(bytes, value);

  return value;
}
