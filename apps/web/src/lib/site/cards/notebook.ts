import type { SocialCardInput } from "./types";

import { cssFamily, escapeAttribute, escapeHtml } from "./html";

/** Matches the shared Typst template in `notebook.typ`. */
export function notebookCardHtml(input: SocialCardInput): string {
  const palette = input.palette;
  const fontFamily = cssFamily(input.fontFamily || "Iosevka Concrete Text");
  const titleLength = Array.from(input.title).length;
  const titleSize =
    titleLength > 40 || (input.description.length > 0 && titleLength > 20) ? 58 : 76;
  const icon = input.iconGlyph
    ? `<span class="glyph">${escapeHtml(input.iconGlyph)}</span>`
    : input.icon
      ? `<img class="icon" src="${escapeAttribute(input.icon)}" alt="">`
      : `<span class="letter">T</span>`;
  const stitches = Array.from(
    { length: 11 },
    (_, index) => `<span class="stitch" style="top: ${26 + index * 55}px"></span>`,
  ).join("");
  const points = constellation(input.title);
  const links = points
    .slice(0, -1)
    .map(
      (point, index) =>
        `<line x1="${point.x}" y1="${point.y}" x2="${points[index + 1]!.x}" y2="${points[index + 1]!.y}"/>`,
    )
    .join("");
  const stars = points
    .map((point) => `<circle cx="${point.x}" cy="${point.y}" r="${point.radius}"/>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { width: 1200px; height: 630px; margin: 0; overflow: hidden; }
  body { background: ${palette.surface}; }
  .card {
    position: relative;
    width: 1200px;
    height: 630px;
    overflow: hidden;
    color: ${palette.text};
    background: ${palette.surface};
    font-family: ${fontFamily}, monospace;
  }
  .spine { position: absolute; top: 0; left: 0; width: 44px; height: 630px; background: ${palette.accent}; }
  .stitch { position: absolute; left: 16px; width: 12px; height: 28px; border-radius: 6px; background: ${palette.surface}; }
  .sky { position: absolute; top: 0; left: 0; }
  .icon, .glyph, .letter {
    position: absolute;
    top: 54px;
    left: 94px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 92px;
    height: 92px;
  }
  .icon { display: block; object-fit: contain; }
  .glyph {
    color: ${palette.accent};
    font-family: "Material Symbols Rounded";
    font-size: 76px;
    font-weight: normal;
    font-style: normal;
    font-feature-settings: "liga";
    font-variant-ligatures: normal;
    line-height: 1;
  }
  .letter { color: ${palette.accent}; font-size: 72px; font-weight: 700; line-height: 1; }
  .kind {
    position: absolute;
    top: 201px;
    left: 106px;
    color: ${palette.accent};
    font-size: 28px;
    line-height: 1;
    white-space: pre;
  }
  .copy {
    position: absolute;
    top: calc(262px - 0.196em);
    left: 106px;
    width: 980px;
    height: 235px;
    overflow: hidden;
    font-size: ${titleSize}px;
  }
  .title { font-weight: 700; line-height: 1.08; white-space: pre-line; }
  .description {
    margin-top: 20px;
    color: ${palette.textSecondary};
    font-size: 24px;
    font-weight: 400;
    line-height: 1.08;
    white-space: pre-line;
  }
  .author {
    position: absolute;
    top: 566px;
    left: 106px;
    color: ${palette.textSecondary};
    font-size: 28px;
    line-height: 1;
    white-space: pre;
  }
  .wordmark {
    position: absolute;
    top: 566px;
    left: 1052px;
    font-size: 28px;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
  }
  .wordmark span { color: ${palette.accent}; }
</style>
</head>
<body>
  <main class="card">
    <span class="spine"></span>${stitches}
    <svg class="sky" width="1200" height="630" viewBox="0 0 1200 630" aria-hidden="true">
      <g fill="none" stroke="${escapeAttribute(palette.yellow)}" stroke-width="2" stroke-dasharray="3 4">${links}</g>
      <g fill="${escapeAttribute(palette.yellow)}">${stars}</g>
      <path d="M 44 540 C 320 496 540 584 800 540 C 980 510 1100 528 1200 534" fill="none" stroke="${escapeAttribute(palette.orange)}" stroke-width="5" stroke-linecap="round" stroke-dasharray="12 9"/>
    </svg>
    ${icon}
    ${input.kind ? `<div class="kind">${escapeHtml(input.kind)}</div>` : ""}
    <div class="copy">
      <div class="title">${escapeHtml(input.title)}</div>
      ${input.description ? `<div class="description">${escapeHtml(input.description)}</div>` : ""}
    </div>
    ${input.author ? `<div class="author">${escapeHtml(input.author)}</div>` : ""}
    <div class="wordmark">Typ<span>base</span></div>
  </main>
</body>
</html>`;
}

function constellation(title: string): Array<{ x: number; y: number; radius: number }> {
  const points = Array.from(title, (char) => char.codePointAt(0) ?? 0);
  const seed = points.length ? points.reduce((sum, value) => sum + value, 0) : 1;

  return Array.from({ length: 7 }, (_, index) => ({
    x: 720 + index * 66,
    y: 56 + ((seed * 13 + index * index * 57 + index * 101) % 150),
    radius: 6 + ((seed + index * 5) % 7),
  }));
}
