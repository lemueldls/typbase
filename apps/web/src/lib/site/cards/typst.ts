import type { ThemePaletteTokens } from "@typbase/typing";

import { MAX_CARD_TEMPLATE_BYTES, THEME_PALETTE_TOKEN_KEYS } from "@typbase/typing";

export { MAX_CARD_TEMPLATE_BYTES };

import type { SocialCardInput } from "./types";

import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "../social";

export const CARD_MAIN_FILE = "card/main.typ";
export const CARD_SPACE_ID = "card";
export const CARD_TEMPLATE_FILE = "card/template.typ";
export const CARD_TEMPLATE_IMPORT = "/card/template.typ";
export const CARD_ICON_FILES = {
  svg: "card/icon.svg",
  png: "card/icon.png",
} as const;
export const CARD_ICON_IMPORTS = {
  svg: "/card/icon.svg",
  png: "/card/icon.png",
} as const;
export type CardIconFormat = keyof typeof CARD_ICON_FILES;

export const MAX_CARD_TEXT_LENGTH = 2000;
export const MAX_CARD_ICON_BYTES = 1024 * 1024;
export const MAX_CARD_SVG_BYTES = 2 * 1024 * 1024;
export const MAX_CARD_PNG_BYTES = 8 * 1024 * 1024;

/** Host-owned page shell around the template's exported `render(card)` function. */
export function typstCardSource(
  input: SocialCardInput,
  iconFormat?: CardIconFormat | null,
): string {
  assertCardInput(input);
  const surface = typstColor(input.palette.surface);

  return `#import "${CARD_TEMPLATE_IMPORT}": render

#set page(width: ${OG_IMAGE_WIDTH}pt, height: ${OG_IMAGE_HEIGHT}pt, margin: 0pt, fill: ${surface})

#let card = (
  title: ${typstString(input.title)},
  description: ${typstString(input.description)},
  siteName: ${typstString(input.siteName)},
  kind: ${typstString(input.kind)},
  author: ${typstString(input.author)},
  host: ${typstString(input.host)},
  theme: ${typstString(input.theme)},
  fontFamily: ${typstString(input.fontFamily || "Iosevka Concrete Text")},
  icon: ${typstString(iconFormat ? CARD_ICON_IMPORTS[iconFormat] : "")},
  palette: ${typstPalette(input.palette, "  ")},
  palettes: (
    light: ${typstPalette(input.palettes.light, "    ")},
    dark: ${typstPalette(input.palettes.dark, "    ")},
  ),
)

#render(card)
`;
}

export function assertCardTemplateSource(source: string): void {
  if (byteLength(source) > MAX_CARD_TEMPLATE_BYTES) {
    throw new Error(`Card template is too large (limit ${MAX_CARD_TEMPLATE_BYTES / 1024} KB).`);
  }
}

export function assertCardSvg(svg: string): void {
  if (byteLength(svg) > MAX_CARD_SVG_BYTES) {
    throw new Error("Card SVG output is too large.");
  }

  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? "";
  const viewBox = /\bviewBox="([^"]+)"/.exec(root)?.[1]?.trim().split(/\s+/).map(Number);
  if (
    !viewBox ||
    viewBox.length !== 4 ||
    viewBox[0] !== 0 ||
    viewBox[1] !== 0 ||
    viewBox[2] !== OG_IMAGE_WIDTH ||
    viewBox[3] !== OG_IMAGE_HEIGHT
  ) {
    throw new Error(`Card template must render one ${OG_IMAGE_WIDTH} x ${OG_IMAGE_HEIGHT} page.`);
  }
}

function assertCardInput(input: SocialCardInput): void {
  const values = [
    input.title,
    input.description,
    input.siteName,
    input.kind,
    input.author,
    input.host,
    input.theme,
    input.fontFamily ?? "",
  ];
  if (values.some((value) => value.length > MAX_CARD_TEXT_LENGTH)) {
    throw new Error(`Card text is too long (limit ${MAX_CARD_TEXT_LENGTH} characters).`);
  }
}

function typstPalette(palette: ThemePaletteTokens, indent: string): string {
  const inner = `${indent}  `;
  const entries = THEME_PALETTE_TOKEN_KEYS.map(
    (token) => `${inner}${token}: ${typstColor(palette[token])},`,
  );

  return `(\n${entries.join("\n")}\n${indent})`;
}

function typstString(value: string): string {
  let output = '"';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === "\\") output += "\\\\";
    else if (character === '"') output += '\\"';
    else if (character === "\n") output += "\\n";
    else if (character === "\r") output += "\\r";
    else if (character === "\t") output += "\\t";
    else if (code < 0x20) output += `\\u{${code.toString(16)}}`;
    else output += character;
  }

  return `${output}"`;
}

function typstColor(value: string): string {
  const color = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  const hex = short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : color;
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return `rgb(${typstString(hex)})`;

  throw new Error(`Unsupported card color: ${value}`);
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}
