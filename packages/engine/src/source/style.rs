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

/// Minimum contrast between a source color and the editor surface.
const MIN_SOURCE_CONTRAST: f64 = 3.0;

/// Steps used when blending a low-contrast color toward the editor text color.
const CONTRAST_STEPS: u8 = 20;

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
    surface: [u8; 3],
    fallback: [u8; 3],
) -> SourceStyleSpan {
    let color = match fill {
        Paint::Solid(color) if color == baseline => None,
        Paint::Solid(color) => Some(adjust_source_color(&color.to_hex(), surface, fallback)),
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

/// Keep a compiled source color readable against the editor surface. Colors
/// from boxes or fills intended for another background would otherwise vanish
/// into the editor. Low-contrast colors blend toward the editor text color.
pub(crate) fn adjust_source_color(value: &str, surface: [u8; 3], fallback: [u8; 3]) -> String {
    let Some((rgb, alpha)) = parse_css_color(value) else {
        return value.to_string();
    };

    let foreground = composite(rgb, alpha, surface);
    if contrast_ratio(foreground, surface) >= MIN_SOURCE_CONTRAST {
        return value.to_string();
    }

    let target = if contrast_ratio(fallback, surface) >= MIN_SOURCE_CONTRAST {
        fallback
    } else if contrast_ratio([0, 0, 0], surface) > contrast_ratio([255, 255, 255], surface) {
        [0, 0, 0]
    } else {
        [255, 255, 255]
    };

    for step in 1..=CONTRAST_STEPS {
        let candidate = mix(
            foreground,
            target,
            f64::from(step) / f64::from(CONTRAST_STEPS),
        );
        if contrast_ratio(candidate, surface) >= MIN_SOURCE_CONTRAST {
            return to_hex(candidate);
        }
    }

    to_hex(target)
}

fn parse_css_color(value: &str) -> Option<([u8; 3], f64)> {
    let value = value.trim();
    if let Some(hex) = value.strip_prefix('#') {
        let nibble = |byte: u8| -> Option<u8> {
            match byte {
                b'0'..=b'9' => Some(byte - b'0'),
                b'a'..=b'f' => Some(byte - b'a' + 10),
                b'A'..=b'F' => Some(byte - b'A' + 10),
                _ => None,
            }
        };
        let byte = |pair: &[u8]| -> Option<u8> {
            Some(nibble(*pair.first()?)? * 16 + nibble(*pair.get(1)?)?)
        };

        let bytes = hex.as_bytes();
        return match bytes.len() {
            3 => {
                Some((
                    [
                        nibble(bytes[0])? * 17,
                        nibble(bytes[1])? * 17,
                        nibble(bytes[2])? * 17,
                    ],
                    1.0,
                ))
            }
            6 => {
                Some((
                    [
                        byte(&bytes[0..2])?,
                        byte(&bytes[2..4])?,
                        byte(&bytes[4..6])?,
                    ],
                    1.0,
                ))
            }
            8 => {
                Some((
                    [
                        byte(&bytes[0..2])?,
                        byte(&bytes[2..4])?,
                        byte(&bytes[4..6])?,
                    ],
                    f64::from(byte(&bytes[6..8])?) / 255.0,
                ))
            }
            _ => None,
        };
    }

    let (inner, alpha_default) = if let Some(inner) = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("RGBA("))
    {
        (inner, false)
    } else if let Some(inner) = value
        .strip_prefix("rgb(")
        .or_else(|| value.strip_prefix("RGB("))
    {
        (inner, true)
    } else {
        return None;
    };
    let inner = inner.strip_suffix(')')?;
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    if parts.len() < 3 || (alpha_default && parts.len() > 3) {
        return None;
    }

    let channel = |part: &str| -> Option<u8> {
        part.parse::<f64>()
            .ok()
            .filter(|value| value.is_finite())
            .map(|value| value.round().clamp(0.0, 255.0) as u8)
    };
    let alpha = if parts.len() == 4 {
        parts[3]
            .parse::<f64>()
            .ok()
            .filter(|value| value.is_finite())?
            .clamp(0.0, 1.0)
    } else {
        1.0
    };

    Some((
        [channel(parts[0])?, channel(parts[1])?, channel(parts[2])?],
        alpha,
    ))
}

fn composite(foreground: [u8; 3], alpha: f64, background: [u8; 3]) -> [u8; 3] {
    let mix_channel = |index: usize| {
        (f64::from(foreground[index]) * alpha + f64::from(background[index]) * (1.0 - alpha))
            .round()
            .clamp(0.0, 255.0) as u8
    };

    [mix_channel(0), mix_channel(1), mix_channel(2)]
}

fn mix(from: [u8; 3], to: [u8; 3], amount: f64) -> [u8; 3] {
    let channel = |index: usize| {
        (f64::from(from[index]) + (f64::from(to[index]) - f64::from(from[index])) * amount)
            .round()
            .clamp(0.0, 255.0) as u8
    };

    [channel(0), channel(1), channel(2)]
}

fn contrast_ratio(first: [u8; 3], second: [u8; 3]) -> f64 {
    let first = relative_luminance(first);
    let second = relative_luminance(second);
    let (lighter, darker) = if first > second {
        (first, second)
    } else {
        (second, first)
    };

    (lighter + 0.05) / (darker + 0.05)
}

fn relative_luminance(rgb: [u8; 3]) -> f64 {
    let linear = |value: u8| {
        let value = f64::from(value) / 255.0;
        if value <= 0.03928 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    };

    0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
}

fn to_hex(rgb: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2])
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

#[cfg(test)]
mod tests {
    use super::*;

    const SURFACE: [u8; 3] = [249, 249, 248];
    const TEXT: [u8; 3] = [41, 49, 51];

    fn contrast(value: &str) -> f64 {
        let (rgb, alpha) = parse_css_color(value).expect("test color parses");
        contrast_ratio(composite(rgb, alpha, SURFACE), SURFACE)
    }

    #[test]
    fn low_contrast_source_colors_blend_until_readable() {
        let adjusted = adjust_source_color("#f9f9f8", SURFACE, TEXT);

        assert_ne!(adjusted, "#f9f9f8");
        assert!(contrast(&adjusted) >= MIN_SOURCE_CONTRAST - 1e-9);
    }

    #[test]
    fn high_contrast_source_colors_keep_their_value() {
        assert_eq!(adjust_source_color("#123456", SURFACE, TEXT), "#123456");
    }

    #[test]
    fn translucent_colors_are_composited_for_contrast() {
        let adjusted = adjust_source_color("rgba(249, 249, 248, 0.2)", SURFACE, TEXT);

        assert_ne!(adjusted, "rgba(249, 249, 248, 0.2)");
        assert!(contrast(&adjusted) >= MIN_SOURCE_CONTRAST - 1e-9);
    }
}
