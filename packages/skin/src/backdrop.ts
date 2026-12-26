import {
  DEFAULT_BACKDROP,
  isBackdropIntensity,
  isBackdropPattern,
  type BackdropIntensity,
  type BackdropPattern,
  type BackdropSettings,
} from "@typbase/typing";

export interface BackdropPatternStyle {
  /** CSS `mask-image` value. `none` paints nothing. */
  mask: string;
  maskSize: string;
}

function maskUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

// Tiles are white on transparent so the mask alpha carries the pattern.
const GRAIN_POINTS = [
  "23.4 86.9",
  "88.1 5.6",
  "34.9 6.0",
  "93.5 92.4",
  "43.5 52.5",
  "74.1 74.3",
  "45.6 81.1",
  "46.3 9.6",
  "79.4 34.7",
  "93.3 12.5",
  "43.9 11.2",
  "59.4 73.6",
  "57.9 88.1",
  "56.5 34.2",
  "49.2 67.9",
  "15.9 83.2",
  "36.7 94.7",
  "17.7 24.8",
  "56.3 47.3",
  "41.8 17.8",
  "66.0 72.4",
  "52.0 70.7",
  "35.9 39.2",
  "78.9 48.3",
  "90.3 68.2",
  "5.9 28.6",
  "72.4 20.8",
  "72.1 40.2",
  "34.1 20.3",
  "20.2 64.8",
  "42.4 26.2",
  "32.7 10.4",
  "44.8 71.6",
  "73.7 22.8",
  "56.0 8.2",
  "6.3 71.2",
  "94.5 86.6",
  "27.5 80.7",
  "93.6 90.5",
];

const GRAIN_MASK = maskUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><path d="${GRAIN_POINTS.map(
    (point) => `M${point}h.01`,
  ).join("")}" fill="none" stroke="white" stroke-width="1.1" stroke-linecap="round"/></svg>`,
);

const DOTS_MASK = maskUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="1" fill="white"/></svg>`,
);

const GRID_MASK = maskUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M16 0V32M0 16H32" fill="none" stroke="white" stroke-width="1"/></svg>`,
);

const HATCH_MASK = maskUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M-2 18L18 -2" fill="none" stroke="white" stroke-width="1"/></svg>`,
);

const CONTOUR_MASK = maskUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><path d="M0 15C30 5 90 25 120 15M0 45C30 35 90 55 120 45" fill="none" stroke="white" stroke-width="1"/></svg>`,
);

export const BACKDROP_PATTERN_STYLES: Record<BackdropPattern, BackdropPatternStyle> = {
  none: { mask: "none", maskSize: "auto" },
  grain: { mask: GRAIN_MASK, maskSize: "96px 96px" },
  dots: { mask: DOTS_MASK, maskSize: "20px 20px" },
  grid: { mask: GRID_MASK, maskSize: "32px 32px" },
  hatch: { mask: HATCH_MASK, maskSize: "16px 16px" },
  contour: { mask: CONTOUR_MASK, maskSize: "120px 60px" },
};

const BACKDROP_INTENSITY_OPACITY: Record<BackdropIntensity, number> = {
  subtle: 0.035,
  medium: 0.06,
  strong: 0.095,
};

/** CSS custom properties for the backdrop layer. Unknown input falls back to none. */
export function backdropCssVars(backdrop: BackdropSettings | undefined): Record<string, string> {
  const rawPattern = backdrop?.pattern;
  const pattern = isBackdropPattern(rawPattern) ? rawPattern : DEFAULT_BACKDROP.pattern;
  const rawIntensity = backdrop?.intensity;
  const intensity = isBackdropIntensity(rawIntensity) ? rawIntensity : DEFAULT_BACKDROP.intensity;
  const style = BACKDROP_PATTERN_STYLES[pattern];

  return {
    "--backdrop-mask": style.mask,
    "--backdrop-mask-size": style.maskSize,
    "--backdrop-opacity": pattern === "none" ? "0" : String(BACKDROP_INTENSITY_OPACITY[intensity]),
  };
}
