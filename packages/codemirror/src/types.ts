import type { SvgRangedFrame } from "@typbase/engine";

/**
 * A minimal readable text handle.
 */
export interface TextRef {
  value: string;
}

/** Resolves the files a compile asked for (query JSON, embedded pages). */
export type TypstRequestHandler = (
  requests: import("@typbase/engine").TypstRequest[],
  spaceId: string,
) => Promise<boolean> | boolean;

export interface SourceRange {
  start: number;
  end: number;
}

/** How the editor renders frames. */
export type RendererKind = "svg" | "html";

/** One text or math node inside an HTML item. */
export interface HtmlTextSegment {
  segment: number;
  range: SourceRange;
  /** The rendered text length equals the source range length. */
  exact: boolean;
}

/** Markup and source mapping for one HTML item. */
export interface HtmlItemRender {
  hash: number;
  html: string;
  kind: "html" | "frame";
  segments: HtmlTextSegment[];
  inline: boolean;
}

/** One rendered flow item. */
export interface HtmlItemFrame {
  range: SourceRange;
  render: HtmlItemRender;
}

/** A MathML tooltip extracted from the compiled document. */
export interface HtmlMathTooltip {
  range: SourceRange;
  html: string;
  kind: "mathml";
}

/** Positioned HTML math extracted from the editor renderer. */
export interface HtmlPositionedTooltip {
  range: SourceRange;
  html: string;
  kind: "html";
}

/** An SVG tooltip for an equation laid out through `html.frame`. */
export interface HtmlSvgTooltip {
  range: SourceRange;
  render: SvgRangedFrame["render"];
  kind: "svg";
}

export type HtmlTooltip = HtmlMathTooltip | HtmlPositionedTooltip | HtmlSvgTooltip;

export type RenderedFrame = SvgRangedFrame | HtmlItemFrame;
export type RenderedTooltip = SvgRangedFrame | HtmlTooltip;

export function isSvgFrame(frame: RenderedFrame): frame is SvgRangedFrame {
  return "svg" in frame.render;
}

export function isHtmlFrame(frame: RenderedFrame): frame is HtmlItemFrame {
  return "html" in frame.render;
}

export function isMathmlTooltip(tooltip: RenderedTooltip): tooltip is HtmlMathTooltip {
  return "kind" in tooltip && tooltip.kind === "mathml";
}

export function isPositionedMathTooltip(
  tooltip: RenderedTooltip,
): tooltip is HtmlPositionedTooltip {
  return "kind" in tooltip && tooltip.kind === "html";
}
