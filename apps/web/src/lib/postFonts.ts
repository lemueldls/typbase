import type { WorkspaceStore } from "@typbase/storage";

import { fontFacesOf } from "~/lib/customFonts";
import { fontFiles } from "~/lib/exportPage";

/**
 * Inline `@font-face` rules for uploaded families. Bundled families come from
 * the app's `/fonts` URLs; uploaded bytes exist nowhere else, so they travel in
 * the post HTML itself.
 */
export async function customFontCss(store: WorkspaceStore): Promise<string> {
  const families = new Set(store.getSettings().customFonts.map((font) => font.family));
  if (!families.size) return "";

  const faces: string[] = [];
  for (const file of await fontFiles(store)) {
    const detected = fontFacesOf(file.bytes).filter((face) => families.has(face.family));
    if (!detected.length) continue;

    const extension = file.name.split(".").pop()?.toLowerCase();
    const format = extension === "otf" ? "opentype" : "truetype";
    const mime = extension === "otf" ? "font/otf" : "font/ttf";
    const source = `data:${mime};base64,${toBase64(file.bytes)}`;

    for (const face of detected) {
      faces.push(
        `@font-face{font-family:"${escapeCss(face.family)}";src:url(${source}) format("${format}");font-weight:${face.weight};font-style:${face.style};font-display:swap;}`,
      );
    }
  }

  return faces.join("\n");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;

  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }

  return btoa(binary);
}

function escapeCss(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
