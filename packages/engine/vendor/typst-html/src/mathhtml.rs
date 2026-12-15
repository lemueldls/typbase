//! Positioned HTML math for the HTML exporter.
//!
//! MathML leaves the layout to the browser. This backend lays the equation
//! out with Typst's paged math layout and emits positioned HTML spans instead,
//! so the browser only paints glyphs.

use std::fmt::Write as _;

use ecow::EcoString;
use ttf_parser::OutlineBuilder;
use typst_layout::layout_frame;
use typst_library::{
    diag::SourceResult,
    engine::Engine,
    foundations::{Content, NativeElement, Packed, StyleChain, Target, TargetElem},
    introspection::Locator,
    layout::{Abs, Axes, Frame, FrameItem, InlineElem, InlineItem, Point, Region, Size},
    math::EquationElem,
    routines::{Arenas, RealizationKind},
    text::FontStyle,
    visualize::{Geometry, Paint, Shape},
};
use typst_syntax::Span;

use crate::{HtmlElem, HtmlTag, MathTextElem, attr, convert::color_css, css, tag};

const SVG: HtmlTag = HtmlTag::constant("svg");
const PATH: HtmlTag = HtmlTag::constant("path");
const D: crate::HtmlAttr = crate::HtmlAttr::constant("d");
const FILL: crate::HtmlAttr = crate::HtmlAttr::constant("fill");

/// Width for block equations. Multiline equations and equation numbers use
/// this width instead of the current pane width.
const BLOCK_WIDTH: f64 = 600.0;
/// Measure inline pieces wide enough that the equation does not wrap inside a
/// breakable piece.
const WIDE_WIDTH: f64 = 10_000.0;

/// Lay out one block equation with the paged target.
pub(crate) fn layout_math(
    elem: &Packed<EquationElem>,
    engine: &mut Engine,
    styles: StyleChain,
) -> SourceResult<Frame> {
    let content = elem.clone().pack();
    let paged = TargetElem::target.set(Target::Paged).wrap();
    let styles = styles.chain(&paged);

    layout_frame(
        engine,
        &content,
        Locator::root(),
        styles,
        Region::new(
            Size::new(Abs::pt(BLOCK_WIDTH), Abs::pt(WIDE_WIDTH)),
            Axes::new(false, false),
        ),
    )
}

/// Lay out an inline equation into line-breakable pieces using Typst's
/// paragraph math layout.
pub(crate) fn layout_inline(
    elem: &Packed<EquationElem>,
    engine: &mut Engine,
    styles: StyleChain,
) -> SourceResult<Vec<InlineItem>> {
    let content = elem.clone().pack();
    let paged = TargetElem::target.set(Target::Paged).wrap();
    let styles = styles.chain(&paged);
    let arenas = Arenas::default();
    let location = elem.location().expect("equation has a location");
    let mut locator = Locator::synthesize(location).split();
    let realized = (engine.library.routines.realize)(
        RealizationKind::Par,
        engine,
        &mut locator,
        &arenas,
        &content,
        styles,
    )?;

    let region = Size::new(Abs::pt(WIDE_WIDTH), Abs::pt(WIDE_WIDTH));
    let mut items = Vec::new();
    for (child, child_styles) in realized {
        if let Some(inline) = child.to_packed::<InlineElem>() {
            items.extend(inline.layout(
                engine,
                locator.next(&inline.span()),
                child_styles,
                region,
            )?);
        }
    }
    Ok(items)
}

/// Encode a laid-out block equation as positioned HTML.
///
/// Returns `None` when a frame item cannot be represented safely. The caller
/// falls back to an SVG frame for the equation.
pub(crate) fn math_html_block(
    frame: &Frame,
    align: Option<&str>,
    alt: Option<&str>,
    math_body: Option<Vec<Content>>,
    span: Span,
) -> Option<Content> {
    let mut encoder = Encoder::default();
    encoder.frame(frame, Point::zero());
    if encoder.unsupported {
        return None;
    }

    let width = frame.width().to_pt();
    let height = frame.height().to_pt();

    let has_a11y = alt.is_some() || math_body.is_some();
    let visual = HtmlElem::new(tag::div)
        .with_attr(attr::class, "tb-math-html")
        .with_optional_attr(attr::aria_hidden, has_a11y.then_some("true"))
        .with_body(Some(Content::sequence(encoder.items)))
        .pack()
        .spanned(span);
    let body = math_with_accessibility(visual, math_body, true, span);

    let mut css = css::Properties::new()
        .with("display", "block")
        .with("width", format!("{width}px"))
        .with("height", format!("{height}px"));
    match align {
        Some("left") => css = css.with("margin-right", "auto"),
        Some("right") => css = css.with("margin-left", "auto"),
        _ => css = css.with("margin-left", "auto").with("margin-right", "auto"),
    }

    let math = HtmlElem::new(tag::div)
        .with_attr(attr::class, "tb-math")
        .with_attr(attr::role, "math")
        .with_optional_attr(attr::aria_label, alt.map(EcoString::from))
        .with_css(css)
        .with_body(Some(body))
        .pack()
        .spanned(span);

    Some(
        HtmlElem::new(tag::div)
            .with_attr(attr::class, "typst-math-scroll")
            .with_css(
                css::Properties::new()
                    .with("max-width", "100%")
                    .with("overflow-x", "auto")
                    .with("overflow-y", "hidden")
                    .with("padding-top", "0.35em")
                    .with("padding-bottom", "0.35em")
                    .with("overscroll-behavior-x", "contain")
                    .with("contain", "inline-size"),
            )
            .with_body(Some(math))
            .pack()
            .spanned(span),
    )
}

/// Encode an inline equation as breakable positioned HTML clips.
pub(crate) fn math_html_inline(
    items: &[InlineItem],
    alt: Option<&str>,
    math_body: Option<Vec<Content>>,
    span: Span,
) -> Option<Content> {
    let mut children = Vec::new();
    for item in items {
        match item {
            InlineItem::Frame(frame) => {
                let mut encoder = Encoder::default();
                encoder.frame(frame, Point::zero());
                if encoder.unsupported {
                    return None;
                }

                let css = css::Properties::new()
                    .with("display", "inline-block")
                    .with("position", "relative")
                    .with("width", format!("{}px", frame.width().to_pt()))
                    .with("height", format!("{}px", frame.height().to_pt()))
                    .with("vertical-align", format!("-{}px", frame.descent().to_pt()));

                children.push(
                    HtmlElem::new(tag::span)
                        .with_attr(attr::class, "tb-math-piece")
                        .with_css(css)
                        .with_body(Some(Content::sequence(encoder.items)))
                        .pack(),
                );
            }
            InlineItem::Space(width, _) => {
                if *width > Abs::zero() {
                    children.push(
                        HtmlElem::new(tag::span)
                            .with_attr(attr::class, "tb-math-space")
                            .with_css(
                                css::Properties::new()
                                    .with("display", "inline-block")
                                    .with("width", format!("{}px", width.to_pt())),
                            )
                            .pack(),
                    );
                }
                children.push(HtmlElem::new(tag::wbr).pack());
            }
        }
    }

    let has_a11y = alt.is_some() || math_body.is_some();
    let visual = HtmlElem::new(tag::span)
        .with_attr(attr::class, "tb-math-html")
        .with_optional_attr(attr::aria_hidden, has_a11y.then_some("true"))
        .with_body(Some(Content::sequence(children)))
        .pack()
        .spanned(span);
    let body = math_with_accessibility(visual, math_body, false, span);

    let math = HtmlElem::new(tag::span)
        .with_attr(attr::class, "tb-math tb-math-inline")
        .with_attr(attr::role, "math")
        .with_optional_attr(attr::aria_label, alt.map(EcoString::from))
        .with_css(css::Properties::new().with("display", "inline"))
        .with_body(Some(body))
        .pack()
        .spanned(span);

    Some(math)
}

fn math_with_accessibility(
    visual: Content,
    math_body: Option<Vec<Content>>,
    block: bool,
    span: Span,
) -> Content {
    let Some(math_body) = math_body else {
        return visual;
    };

    let math = HtmlElem::new(crate::tag::mathml::math)
        .with_optional_attr(crate::attr::mathml::display, block.then_some("block"))
        .with_body(Some(Content::sequence(math_body)))
        .pack()
        .spanned(span);

    let accessible = HtmlElem::new(tag::span)
        .with_attr(attr::class, "tb-math-mathml")
        .with_body(Some(math))
        .pack()
        .spanned(span);

    Content::sequence([visual, accessible])
}

/// Styles for positioned math markup, emitted once per document with math.
pub(crate) const MATH_CSS: &str = ".tb-math{position:relative;font-kerning:none;font-variant-ligatures:none;text-rendering:geometricPrecision}.tb-math-html{position:absolute;inset:0;display:block;line-height:0}.tb-math-inline{display:inline}.tb-math-inline>.tb-math-html{position:static;display:inline}.tb-math-piece{position:relative;display:inline-block;line-height:0}.tb-math-space{display:inline-block}.tb-math-g{position:absolute;line-height:0;white-space:pre}.tb-math-path{overflow:visible}.tb-math-rule{position:absolute}.tb-math-group{position:absolute;transform-origin:0 0}.tb-math-mathml{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;pointer-events:none;user-select:none}.tb-math-g:not(.tb-math-path)::before{content:\"\";display:inline-block;height:1em}";

#[derive(Default)]
struct Encoder {
    items: Vec<Content>,
    unsupported: bool,
}

impl Encoder {
    fn frame(&mut self, frame: &Frame, offset: Point) {
        for (point, item) in frame.items() {
            let point = offset + *point;
            match item {
                FrameItem::Group(group) => {
                    if group.clip.is_some() || group.parent.is_some() || group.label.is_some() {
                        self.unsupported = true;
                    } else if group.transform.is_identity() {
                        self.frame(&group.frame, point);
                    } else {
                        self.transformed_group(group, point);
                    }
                }
                FrameItem::Text(text) => self.text(text, point),
                FrameItem::Shape(shape, span) => self.shape(shape, point, *span),
                FrameItem::Image(..) | FrameItem::Link(..) => {
                    self.unsupported = true;
                }
                FrameItem::Tag(_) => {}
            }
        }
    }

    fn transformed_group(&mut self, group: &typst_library::layout::GroupItem, point: Point) {
        let mut child = Self::default();
        child.frame(&group.frame, Point::zero());
        if child.unsupported {
            self.unsupported = true;
            return;
        }

        let transform = group.transform;
        let css = css::Properties::new()
            .with("position", "absolute")
            .with("left", format!("{}px", point.x.to_pt()))
            .with("top", format!("{}px", point.y.to_pt()))
            .with("width", format!("{}px", group.frame.width().to_pt()))
            .with("height", format!("{}px", group.frame.height().to_pt()))
            .with("transform-origin", "0 0")
            .with(
                "transform",
                format!(
                    "matrix({}, {}, {}, {}, {}, {})",
                    transform.sx.get(),
                    transform.ky.get(),
                    transform.kx.get(),
                    transform.sy.get(),
                    transform.tx.to_pt(),
                    transform.ty.to_pt()
                ),
            );

        self.items.push(
            HtmlElem::new(tag::span)
                .with_attr(attr::class, "tb-math-group")
                .with_css(css)
                .with_body(Some(Content::sequence(child.items)))
                .pack(),
        );
    }

    fn text(&mut self, text: &typst_library::text::TextItem, point: Point) {
        if text.stroke.is_some() {
            self.unsupported = true;
            return;
        }

        let info = text.font.info();
        let family = css_family(&info.family);
        let weight = info.variant.weight.to_number();
        let text_is_safe =
            info.variant.style == FontStyle::Normal && matches!(text.fill, Paint::Solid(_));

        let mut x = point.x;
        let mut y = Abs::zero();
        for glyph in &text.glyphs {
            let baseline = point.y - y - glyph.y_offset.at(text.size);
            let left = x + glyph.x_offset.at(text.size);
            let glyph_id = ttf_parser::GlyphId(glyph.id);
            let cluster = text.text.get(glyph.range()).unwrap_or_default();
            let simple = cluster.chars().count() == 1
                && text.font.ttf().glyph_index(cluster.chars().next().unwrap()) == Some(glyph_id);

            if text_is_safe && simple {
                if let Paint::Solid(color) = &text.fill {
                    self.push_text(
                        left,
                        baseline,
                        text.size,
                        &family,
                        weight,
                        color,
                        cluster,
                        glyph.span.0,
                    );
                } else {
                    self.unsupported = true;
                }
            } else {
                self.push_glyph(
                    left,
                    baseline,
                    text.size,
                    &text.font,
                    glyph_id,
                    &text.fill,
                    glyph.span.0,
                );
            }

            x += glyph.x_advance.at(text.size);
            y += glyph.y_advance.at(text.size);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn push_text(
        &mut self,
        left: Abs,
        baseline: Abs,
        size: Abs,
        family: &str,
        weight: u16,
        color: &typst_library::visualize::Color,
        text: &str,
        span: Span,
    ) {
        let mut css = css::Properties::new()
            .with("left", format!("{}px", left.to_pt()))
            .with("top", format!("{}px", (baseline - size).to_pt()))
            .with("font-size", format!("{}px", size.to_pt()))
            .with("font-family", family)
            .with("font-weight", weight.to_string())
            .with("color", color_css(color.clone()));

        if weight == 400 {
            css = css.with("font-weight", "normal");
        }

        self.items.push(
            HtmlElem::new(tag::span)
                .with_attr(attr::class, "tb-math-g")
                .with_css(css)
                .with_body(Some(
                    MathTextElem::new(text.into())
                        .pack()
                        .spanned(Span::detached()),
                ))
                .pack()
                .spanned(span),
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn push_glyph(
        &mut self,
        left: Abs,
        baseline: Abs,
        size: Abs,
        font: &typst_library::text::FontInstance,
        glyph_id: ttf_parser::GlyphId,
        fill: &Paint,
        span: Span,
    ) {
        let Paint::Solid(color) = fill else {
            self.unsupported = true;
            return;
        };
        let Some(bbox) = font.ttf().glyph_bounding_box(glyph_id) else {
            self.unsupported = true;
            return;
        };

        let scale = size.to_pt() / font.units_per_em();
        let width = f64::from(bbox.width()) * scale;
        let height = f64::from(bbox.height()) * scale;
        if width <= 0.0 || height <= 0.0 {
            return;
        }

        let mut builder = PathBuilder::default();
        if font.ttf().outline_glyph(glyph_id, &mut builder).is_none() {
            self.unsupported = true;
            return;
        }

        let left = left + Abs::pt(f64::from(bbox.x_min) * scale);
        let top = baseline - Abs::pt(f64::from(bbox.y_max) * scale);

        let css = css::Properties::new()
            .with("left", format!("{}px", left.to_pt()))
            .with("top", format!("{}px", top.to_pt()))
            .with("width", format!("{width}px"))
            .with("height", format!("{height}px"))
            .with("color", color_css(color.clone()));

        let transform = crate::HtmlAttr::intern("transform").expect("valid attribute");
        let path = HtmlElem::new(PATH)
            .with_attr(D, builder.0)
            .with_attr(
                transform,
                format!(
                    "translate({} {}) scale(1 -1)",
                    -i32::from(bbox.x_min),
                    bbox.y_max
                ),
            )
            .with_attr(FILL, "currentColor")
            .pack();

        let view_box = crate::HtmlAttr::intern("viewBox").expect("valid attribute");
        let svg = HtmlElem::new(SVG)
            .with_attr(view_box, format!("0 0 {} {}", bbox.width(), bbox.height()))
            .with_css(
                css::Properties::new()
                    .with("display", "block")
                    .with("width", "100%")
                    .with("height", "100%")
                    .with("overflow", "visible"),
            )
            .with_body(Some(path))
            .pack()
            .spanned(Span::detached());

        self.items.push(
            HtmlElem::new(tag::span)
                .with_attr(attr::class, "tb-math-g tb-math-path")
                .with_css(css)
                .with_body(Some(svg))
                .pack()
                .spanned(span),
        );
    }

    fn shape(&mut self, shape: &Shape, point: Point, span: Span) {
        match &shape.geometry {
            Geometry::Rect(size) => {
                let fill = shape.fill.as_ref().and_then(paint_color);
                if shape.fill.is_some() && fill.is_none() {
                    self.unsupported = true;
                    return;
                }
                if fill.is_none() && shape.stroke.is_none() {
                    self.unsupported = true;
                    return;
                }
                let width = size.x.to_pt();
                let height = size.y.to_pt();
                let (x, y, width, height) = if width < 0.0 || height < 0.0 {
                    (
                        point.x + Abs::pt(width.min(0.0)),
                        point.y + Abs::pt(height.min(0.0)),
                        width.abs(),
                        height.abs(),
                    )
                } else {
                    (point.x, point.y, width, height)
                };

                let mut css = css::Properties::new()
                    .with("left", format!("{}px", x.to_pt()))
                    .with("top", format!("{}px", y.to_pt()))
                    .with("width", format!("{width}px"))
                    .with("height", format!("{height}px"))
                    .with("background-color", fill.as_deref().unwrap_or("transparent"))
                    .with("box-sizing", "border-box");

                if let Some(stroke) = &shape.stroke {
                    if let Some(color) = paint_color(&stroke.paint) {
                        css = css
                            .with(
                                "border",
                                format!("{}px solid {color}", stroke.thickness.to_pt()),
                            )
                            .with("background-clip", "padding-box");
                    } else {
                        self.unsupported = true;
                        return;
                    }
                }

                self.items.push(
                    HtmlElem::new(tag::span)
                        .with_attr(attr::class, "tb-math-rule")
                        .with_css(css)
                        .pack()
                        .spanned(span),
                );
            }
            Geometry::Line(end) => {
                let Some(stroke) = &shape.stroke else {
                    self.unsupported = true;
                    return;
                };
                let Some(color) = paint_color(&stroke.paint) else {
                    self.unsupported = true;
                    return;
                };
                if stroke.dash.is_some() {
                    self.unsupported = true;
                    return;
                }

                let x = point.x.to_pt();
                let y = point.y.to_pt();
                let dx = end.x.to_pt();
                let dy = end.y.to_pt();
                let length = dx.hypot(dy);
                let angle = dy.atan2(dx).to_degrees();
                let thickness = stroke.thickness.to_pt();

                let css = css::Properties::new()
                    .with("left", format!("{x}px"))
                    .with("top", format!("{}px", y - thickness / 2.0))
                    .with("width", format!("{length}px"))
                    .with("height", format!("{thickness}px"))
                    .with("background-color", color)
                    .with("transform", format!("rotate({angle}deg)"))
                    .with("transform-origin", "0 50%");

                self.items.push(
                    HtmlElem::new(tag::span)
                        .with_attr(attr::class, "tb-math-rule")
                        .with_css(css)
                        .pack()
                        .spanned(span),
                );
            }
            Geometry::Curve(_) => {
                self.unsupported = true;
            }
        }
    }
}

fn paint_color(paint: &Paint) -> Option<EcoString> {
    match paint {
        Paint::Solid(color) => Some(color_css(color.clone())),
        Paint::Gradient(_) | Paint::Tiling(_) => None,
    }
}

fn css_family(family: &str) -> String {
    let family = family.replace('"', "");
    format!("\"{family}\"")
}

#[derive(Default)]
struct PathBuilder(String);

impl OutlineBuilder for PathBuilder {
    fn move_to(&mut self, x: f32, y: f32) {
        let _ = write!(self.0, "M {x} {y} ");
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let _ = write!(self.0, "L {x} {y} ");
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let _ = write!(self.0, "Q {x1} {y1} {x} {y} ");
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let _ = write!(self.0, "C {x1} {y1} {x2} {y2} {x} {y} ");
    }

    fn close(&mut self) {
        self.0.push_str("Z ");
    }
}
