import type { SocialCardInput } from "./types";

import { cssFamily, escapeAttribute, escapeHtml } from "./html";

export function classicCardHtml(input: SocialCardInput): string {
  const palette = input.palette;
  const fontFamily = cssFamily(input.fontFamily || "Iosevka Concrete Text");
  const icon = input.iconGlyph
    ? `<span class="mark-glyph">${escapeHtml(input.iconGlyph)}</span>`
    : input.icon
      ? `<img class="mark-image" src="${escapeAttribute(input.icon)}" alt="">`
      : `<span class="mark-letter">T</span>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; }
  body { background: ${palette.surface}; }
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 1200px;
    height: 630px;
    padding: 64px 72px 52px;
    overflow: hidden;
    color: ${palette.text};
    background: ${palette.surface};
    font-family: ${fontFamily}, Geist, monospace;
  }
  .grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(${alpha(palette.border, ".28")} 1px, transparent 1px),
      linear-gradient(90deg, ${alpha(palette.border, ".28")} 1px, transparent 1px);
    background-size: 30px 30px;
  }
  .glow {
    position: absolute;
    width: 760px;
    height: 760px;
    top: -390px;
    right: -170px;
    border-radius: 50%;
    background: radial-gradient(circle, ${alpha(palette.accent, ".24")}, ${alpha(palette.accent, "0")} 68%);
  }
  .accent {
    position: absolute;
    inset: 0 auto 0 0;
    width: 10px;
    background: ${palette.accent};
  }
  .content { position: relative; z-index: 1; display: flex; flex-direction: column; flex: 1; }
  .brand { display: flex; align-items: center; gap: 20px; }
  .mark {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 68px;
    height: 68px;
    overflow: hidden;
    border: 1px solid ${palette.border};
    border-radius: 18px;
    background: ${palette.surface2};
  }
  .mark-image { display: block; width: 68px; height: 68px; border-radius: 13px; object-fit: contain; }
  .mark-letter { color: ${palette.accent}; font-size: 42px; font-weight: 700; line-height: 1; }
  .mark-glyph {
    color: ${palette.accent};
    font-family: "Material Symbols Rounded";
    font-size: 46px;
    font-weight: normal;
    font-style: normal;
    font-feature-settings: "liga";
    font-variant-ligatures: normal;
    line-height: 1;
  }
  .wordmark { margin-top: 5px; font-size: 38px; font-weight: 700; letter-spacing: -.04em; }
  h1 {
    max-width: 1000px;
    max-height: 215px;
    margin: 50px 0 0;
    color: ${palette.text};
    font-size: 68px;
    font-weight: 700;
    line-height: 1.03;
    letter-spacing: -.045em;
    white-space: pre-line;
  }
  p {
    max-width: 870px;
    max-height: 76px;
    margin: 22px 0 0;
    overflow: hidden;
    color: ${palette.textSecondary};
    font-size: 26px;
    font-weight: 400;
    line-height: 1.35;
  }
  .footer {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 14px;
    margin-top: auto;
    color: ${palette.textSecondary};
    font-size: 16px;
    line-height: 1.25;
  }
  .footer-line { width: 54px; height: 3px; background: ${palette.accent}; }
  .footer-right { margin-left: auto; }
</style>
</head>
<body>
  <main class="card">
    <div class="grid"></div>
    <div class="glow"></div>
    <div class="accent"></div>
    <section class="content">
      <div class="brand">
        <div class="mark">${icon}</div>
        <div class="wordmark">${escapeHtml(input.siteName)}</div>
      </div>
      <h1>${escapeHtml(input.title)}</h1>
      <p>${escapeHtml(input.description)}</p>
    </section>
    <footer class="footer">
      <span class="footer-line"></span>
      <span class="footer-right">${escapeHtml(input.host)}</span>
    </footer>
  </main>
</body>
</html>`;
}

/** Expand a six-digit color for the subtle grid and glow. */
function alpha(hex: string, opacity: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;

  const value = match[1]!;
  return `rgba(${parseInt(value.slice(0, 2), 16)},${parseInt(
    value.slice(2, 4),
    16,
  )},${parseInt(value.slice(4, 6), 16)},${opacity})`;
}
