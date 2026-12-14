//! Text paint for raw source ranges.
//!
//! The compile resolves show and set rules to concrete glyph paint. This module
//! turns that paint into spans keyed by raw UTF-16 offsets so the editor can
//! style the source text it is showing for an active block.

use serde::{Deserialize, Serialize};
use tsify::Tsify;
use typst::{
    text::{FontInstance, FontStyle, FontWeight, StandardAxes},
    visualize::{Color, Paint},
};

/// Weight the editor treats as unstyled source text.
pub(crate) const DEFAULT_WEIGHT: u16 = 400;

/// One raw source span whose resolved text paint differs from the editor
/// baseline (theme body color, regular weight, upright).
#[derive(Tsify, Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct SourceStyleSpan {
    pub from: usize,
    pub to: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
}

impl SourceStyleSpan {
    fn same_paint(&self, other: &Self) -> bool {
        self.color == other.color && self.weight == other.weight && self.italic == other.italic
    }
}

/// Sort spans, drop empty ones, and merge touching spans with the same paint.
pub(crate) fn normalize_source_styles(mut spans: Vec<SourceStyleSpan>) -> Vec<SourceStyleSpan> {
    spans.retain(|span| span.from < span.to && span.has_paint());
    spans.sort_by_key(|span| (span.from, span.to));

    let mut out: Vec<SourceStyleSpan> = Vec::with_capacity(spans.len());

    for span in spans {
        if let Some(last) = out.last_mut()
            && span.from <= last.to
            && last.same_paint(&span)
        {
            last.to = last.to.max(span.to);
            continue;
        }

        out.push(span);
    }

    out
}

impl SourceStyleSpan {
    fn has_paint(&self) -> bool {
        self.color.is_some() || self.weight.is_some() || self.italic.is_some()
    }
}

/// True when this span carries at least one property to apply.
pub(crate) fn has_paint(span: &SourceStyleSpan) -> bool {
    span.has_paint()
}

/// Build a span from resolved text paint, relative to the baseline color.
///
/// Non-solid paints have no single color to mirror, so they only contribute
/// weight and slant.
pub(crate) fn paged_style(
    from: usize,
    to: usize,
    fill: &Paint,
    font: &FontInstance,
    baseline: &Color,
) -> SourceStyleSpan {
    let color = match fill {
        Paint::Solid(color) if color == baseline => None,
        Paint::Solid(color) => Some(color.to_hex().into()),
        Paint::Gradient(_) | Paint::Tiling(_) => None,
    };

    let weight = resolved_weight(font);
    let italic = resolved_italic(font);

    SourceStyleSpan {
        from,
        to,
        color,
        weight: (weight != DEFAULT_WEIGHT).then_some(weight),
        italic: italic.then_some(true),
    }
}

/// Weight after variable-font axes are applied, falling back to the face's own
/// variant.
fn resolved_weight(font: &FontInstance) -> u16 {
    for (tag, value) in &font.variations().0 {
        if *tag == StandardAxes::WGHT {
            return FontWeight::from_wght(*value).to_number();
        }
    }

    font.font().info().variant.weight.to_number()
}

/// True when the shaped face is italic or oblique.
fn resolved_italic(font: &FontInstance) -> bool {
    for (tag, value) in &font.variations().0 {
        if *tag == StandardAxes::ITAL && value.0 >= 0.5 {
            return true;
        }
        if *tag == StandardAxes::SLNT && value.0 != 0.0 {
            return true;
        }
    }

    !matches!(font.font().info().variant.style, FontStyle::Normal)
}
