use std::{
    cmp,
    collections::{HashSet, VecDeque},
    hash::BuildHasher,
    ops::Range,
};

use comemo::{Prehashed, Track, Tracked};
use ecow::EcoString;
use rustc_hash::FxBuildHasher;
use serde::{Deserialize, Serialize};
use tsify::Tsify;
use typst::{
    layout::{Abs, Frame, Point, Size},
    model::LateLinkResolver,
};
use typst_svg::svg_in_html;

use super::{BoundFrameItem, FrameItemsChunk, PagedTooltipCache};
use crate::{
    bindings::{TypstDiagnostic, TypstFileId},
    renderer::paged::{
        PagedRender,
        items::{TooltipFocus, chunk_by_items_ctx},
    },
    source::{FrameText, RenderTarget, layout_hash, source_hash},
    state::{RenderContext, TypstState},
};

/// Renders SVG frames for each chunked item in a Typst document.
pub fn render_svgs_by_items(
    id: &TypstFileId,
    text: &str,
    prelude: &str,
    focus: TooltipFocus,
    state: &mut TypstState,
) -> SvgRender {
    render_svgs_by_items_with_options(id, text, prelude, focus, true, state)
}

/// [`render_svgs_by_items`] with control over the equation tooltip pass.
/// Previews that never open the math popup can skip it entirely.
pub fn render_svgs_by_items_with_options(
    id: &TypstFileId,
    text: &str,
    prelude: &str,
    focus: TooltipFocus,
    include_tooltips: bool,
    state: &mut TypstState,
) -> SvgRender {
    render_svgs_by_items_with_known(id, text, prelude, focus, include_tooltips, None, state)
}

/// [`render_svgs_by_items_with_options`] where the caller already has some
/// frames' SVG.
///
/// Their `svg` comes back empty and the caller fills it from its cache.
/// Definitions still cover them, so they share one block with the rest.
pub fn render_svgs_by_items_with_known(
    id: &TypstFileId,
    text: &str,
    prelude: &str,
    focus: TooltipFocus,
    include_tooltips: bool,
    known: Option<&HashSet<u32, FxBuildHasher>>,
    state: &mut TypstState,
) -> SvgRender {
    let line_height_ratio = state.get_space_context(id).line_height_ratio;
    let prelude = state.prelude(id, RenderTarget::Svg) + prelude + "\n";
    let mut ctx = state.render_context(id).unwrap();

    render_svgs_by_items_ctx(
        &mut ctx,
        text,
        &prelude,
        focus,
        include_tooltips,
        known,
        line_height_ratio,
    )
}

/// [`render_svgs_by_items`] over an explicit render context.
#[typst_macros::time]
pub fn render_svgs_by_items_ctx(
    ctx: &mut RenderContext<'_>,
    text: &str,
    prelude: &str,
    focus: TooltipFocus,
    include_tooltips: bool,
    known: Option<&HashSet<u32, FxBuildHasher>>,
    line_height_ratio: f64,
) -> SvgRender {
    let PagedRender {
        chunks,
        tooltips,
        overlays,
        diagnostics,
        document,
        text: frame_text,
        source_styles,
    } = chunk_by_items_ctx(
        ctx,
        text,
        prelude,
        focus,
        include_tooltips,
        line_height_ratio,
    );

    ctx.note.frame_text = if ctx.note.find_text {
        FrameText {
            layout_hash: layout_hash(&frame_text),
            frames: frame_text.into(),
            source_hash: source_hash(text),
        }
    } else {
        FrameText::default()
    };

    let equation_ranges = equation_ranges_utf16(ctx);

    let (frames, tooltips) = if let Some(document) = &document {
        let link_resolver = LateLinkResolver::new(None, document.introspector().as_ref());
        let link_resolver = link_resolver.track();

        let document_width = document
            .pages()
            .iter()
            .map(|page| page.frame.width())
            .max()
            .unwrap_or_default();

        let mut tooltips = Some(tooltips);
        let focused_tooltips: Vec<SvgRangedFrame> = if include_tooltips && focus.is_some() {
            tooltips
                .as_ref()
                .unwrap()
                .iter()
                .map(|chunk| render_tooltip_svg(chunk, &link_resolver))
                .collect()
        } else {
            Vec::new()
        };

        let cache_all = include_tooltips && (focus.is_none() || !focused_tooltips.is_empty());

        if cache_all {
            let (prelude_hash, layout, eq_ranges) = ctx.note.last_sync.as_ref().map_or(
                (0, crate::source::SynthLayout::Blocks, Vec::new()),
                |last| {
                    (
                        source_hash(&last.prelude),
                        last.layout,
                        last.equation_ranges.clone(),
                    )
                },
            );
            let chunks = if focus.is_none() {
                tooltips.take().unwrap_or_default()
            } else {
                crate::renderer::paged::items::equation_tooltips(
                    &chunks, &overlays, &eq_ranges, None, ctx.note, ctx.world,
                )
            };
            ctx.note.paged_tooltip_cache = Some(PagedTooltipCache {
                source_revision: ctx.note.source_revision(),
                width: ctx.note.width.clone(),
                prelude_hash,
                layout,
                chunks,
            });
        }

        let frames = chunks
            .into_iter()
            .map(|chunk| {
                let items = Prehashed::new(chunk.items);

                let width = Abs::pt(chunk.width);
                let height = Abs::pt(chunk.height);
                let x_offset = Abs::pt(chunk.x_offset);
                let y_offset = Abs::pt(chunk.y_offset);

                render_svg(
                    items,
                    chunk.range,
                    width,
                    height,
                    x_offset,
                    y_offset,
                    Abs::pt(chunk.text_top),
                    document_width,
                    link_resolver,
                    true,
                )
            })
            .collect();

        let tooltips = if include_tooltips && focus.is_none() {
            ctx.note
                .paged_tooltip_cache
                .as_ref()
                .map(|cache| {
                    cache
                        .chunks
                        .iter()
                        .map(|chunk| render_tooltip_svg(chunk, &link_resolver))
                        .collect()
                })
                .unwrap_or_default()
        } else {
            focused_tooltips
        };

        (frames, tooltips)
    } else {
        (Vec::new(), Vec::new())
    };

    let document_revision = ctx.note.source_revision();
    ctx.note.paged_document = document;
    ctx.note.paged_document_revision = ctx.note.paged_document.as_ref().map(|_| document_revision);

    let mut frames = frames;
    let defs = share_frame_defs(&mut frames);
    let mut frames: Vec<SvgRangedFrame> = frames.into_iter().map(|frame| frame.frame).collect();

    if let Some(known) = known {
        // Cleared after sharing, so the definitions still include what these
        // frames reference. An empty string is not valid frame markup, and only
        // hashes the caller listed are cleared.
        for frame in &mut frames {
            if known.contains(&frame.render.hash) {
                frame.render.svg = EcoString::new();
            }
        }
    }

    // Tooltips keep their own definitions, and no tooltip path asks for their
    // metadata, so the scan that `render_svg` did for them is dropped here.
    let tooltips: Vec<SvgRangedFrame> = tooltips;

    SvgRender {
        frames,
        tooltips,
        defs,
        equation_ranges,
        source_styles,
        diagnostics,
    }
}

/// Every equation's range in the editor's raw UTF-16 coordinates.
///
/// The overlays are only built for the equation under the cursor, so the editor
/// cannot learn where the rest of the note's math is from them. It needs the
/// ranges to notice that the cursor has moved into an equation whose overlay the
/// last render skipped.
pub(crate) fn equation_ranges_utf16(ctx: &RenderContext<'_>) -> Vec<[usize; 2]> {
    let RenderContext { world, note, .. } = ctx;

    let Some(raw_source) = note.raw_source(world) else {
        return Vec::new();
    };

    let ranges = note.last_equation_ranges();
    let lines = raw_source.lines();
    let len = raw_source.text().len();

    ranges
        .iter()
        .filter_map(|range| {
            let start = note.map_repaired_to_raw(range.start).min(len);
            let end = note.map_repaired_to_raw(range.end).min(len);
            Some([lines.byte_to_utf16(start)?, lines.byte_to_utf16(end)?])
        })
        .collect()
}

/// Close tags of the elements the SVG exporter writes inside a `<defs>` block.
const DEFS_CLOSE_TAGS: [&str; 5] = [
    "</symbol>",
    "</clipPath>",
    "</linearGradient>",
    "</radialGradient>",
    "</pattern>",
];

/// The exporter writes `<defs>` with no attributes, so the literal tags match.
/// A test pins that too, since a mismatch would either leave the duplicated
/// defs in place or cut into a frame's own markup.
const DEFS_OPEN: &str = "<defs>";
const DEFS_CLOSE: &str = "</defs>";

/// The span of every `<defs>` block in `svg`, tags included, in document order.
///
/// An unterminated block, which the exporter does not produce, ends the scan and
/// leaves the rest of the string in place.
fn defs_block_spans(svg: &str) -> Vec<Range<usize>> {
    let mut spans = Vec::new();
    let mut from = 0;

    while let Some(open) = svg[from..].find(DEFS_OPEN) {
        let after_open = open + DEFS_OPEN.len();
        let Some(close) = svg[after_open..].find(DEFS_CLOSE) else {
            break;
        };

        spans.push(open..after_open + close + DEFS_CLOSE.len());
        from = after_open + close + DEFS_CLOSE.len();
    }

    spans
}

/// The SVG with the given `<defs>` blocks removed.
///
/// The spans are the blocks whole, so an empty block disappears rather than
/// leaving `<defs></defs>` behind in every frame.
fn strip_defs(svg: &str, blocks: &[Range<usize>]) -> String {
    let mut stripped = String::with_capacity(svg.len());
    let mut rest = 0;

    for block in blocks {
        if block.start < rest || block.end > svg.len() {
            continue;
        }

        stripped.push_str(&svg[rest..block.start]);
        rest = block.end;
    }

    stripped.push_str(&svg[rest..]);
    stripped
}

/// Splits the concatenated contents of `<defs>` blocks into whole elements.
///
/// One scan for the next close and then a name match. Asking `find` for each tag
/// instead would rescan everything after the current element once per element,
/// and a frame's definitions contain twenty-odd of them, which cost more than the
/// deduplication saves on a short note.
fn split_def_elements(inner: &str) -> Vec<Range<usize>> {
    let mut elements = Vec::new();
    let mut start = 0;
    let mut from = 0;

    while let Some(offset) = inner[from..].find("</") {
        let at = from + offset;

        let Some(tag) = DEFS_CLOSE_TAGS
            .iter()
            .find(|tag| inner[at..].starts_with(**tag))
        else {
            // A close this build does not know ends nothing. Skip it and keep
            // looking. The element it belonged to rides along with the next one,
            // which is harmless because the union is a plain concatenation.
            from = at + 2;
            continue;
        };

        let end = at + tag.len();
        elements.push(start..end);
        start = end;
        from = end;
    }

    elements
}

/// The `id` of one definition element.
fn def_id(element: &str) -> Option<&str> {
    let at = element.find("id=\"")? + "id=\"".len();
    let end = element[at..].find('"')? + at;

    Some(&element[at..end])
}

/// Scans one rendered SVG's definitions once, so sharing a frame set later
/// does not rescan the same markup.
fn frame_defs(svg: &str) -> FrameDefs {
    let blocks = defs_block_spans(svg);
    let mut elements = Vec::new();

    for block in &blocks {
        let inner_start = block.start + DEFS_OPEN.len();
        let inner_end = block.end - DEFS_CLOSE.len();
        let inner = &svg[inner_start..inner_end];

        for element in split_def_elements(inner) {
            let start = inner_start + element.start;
            let end = inner_start + element.end;
            let markup = &svg[start..end];
            let key = def_id(markup).map_or_else(|| EcoString::from(markup), EcoString::from);

            elements.push(DefElement {
                key,
                element: start..end,
            });
        }
    }

    let refs = referenced_ids(svg)
        .into_iter()
        .map(EcoString::from)
        .collect();

    FrameDefs {
        blocks,
        elements,
        refs,
    }
}

/// The ids a block of SVG markup references through `href="#…"`.
fn referenced_ids(svg: &str) -> HashSet<&str> {
    let mut ids = HashSet::new();
    let mut rest = svg;

    while let Some(at) = rest.find("href=\"#") {
        rest = &rest[at + "href=\"#".len()..];
        if let Some(end) = rest.find('"') {
            ids.insert(&rest[..end]);
            rest = &rest[end..];
        }
    }

    ids
}

/// Moves a frame set's glyph, gradient, and clip-path definitions into one
/// shared block.
///
/// Every frame gets a private `<defs>` from the exporter, so a prose note writes
/// the same outline once per block that uses the character. Measured on a
/// six-block note: 78 symbol copies, 18 unique, so 77% of the SVG payload is
/// duplicated, and a 3000-block note costs 45 MB of markup where roughly 8 MB is
/// real content.
///
/// The soundness rests on the exporter naming a definition `hash128` of
/// `(font, glyph, scale)`, so an id names one outline no matter which frame wrote
/// it. Two frames that agree on an id cannot disagree about its contents, which
/// is also why a single shared block is safe for the whole app rather than per
/// document.
///
/// Tooltip frames are left alone: they render for whichever equation the caret is
/// in, so their glyphs need not be in this frame set, and a frame set from an
/// earlier compile would leave them blank.
fn share_frame_defs(frames: &mut [RenderedFrame]) -> Option<String> {
    // Collect first, strip second: the element slices borrow the frame markup,
    // which the second pass rewrites.
    let mut shared: Vec<&str> = Vec::new();
    let mut keys: HashSet<EcoString> = HashSet::new();

    for frame in frames.iter() {
        for element in &frame.defs.elements {
            // Keyed on the id rather than the element. A glyph outline runs to
            // a few hundred bytes and a frame set has one per frame, so hashing
            // the whole thing cost more than the deduplication saved. Same id
            // means the same outline (see above), so this is the same test. An
            // element without an id falls back to its own text.
            if keys.insert(element.key.clone()) {
                shared.push(&frame.frame.render.svg[element.element.clone()]);
            }
        }
    }

    if shared.is_empty() {
        return None;
    }

    let defs = shared.concat();
    drop(shared);

    for frame in frames.iter_mut() {
        if frame.defs.blocks.is_empty() {
            continue;
        }

        // A frame keeps its own defs when the union does not cover what it
        // references, which is what makes a wrong split a lost saving instead of
        // missing glyphs.
        if frame.defs.refs.iter().all(|id| keys.contains(id)) {
            let stripped = frame.stripped_svg.clone();
            frame.frame.render.svg = stripped;
        }
    }

    Some(defs)
}

/// Renders one tooltip chunk to an SVG frame. Tooltips keep their own
/// definitions because they render independently of the page frames.
fn render_tooltip_svg(
    chunk: &FrameItemsChunk,
    link_resolver: &Tracked<LateLinkResolver>,
) -> SvgRangedFrame {
    let width = Abs::pt(chunk.width);
    let height = Abs::pt(chunk.height);
    let x_offset = Abs::pt(chunk.x_offset);
    let y_offset = Abs::pt(chunk.y_offset);

    render_svg(
        Prehashed::new(chunk.items.clone()),
        chunk.range.clone(),
        width,
        height,
        x_offset,
        y_offset,
        Abs::zero(),
        width,
        *link_resolver,
        false,
    )
    .frame
}

/// Renders the tooltip chunk under `caret` from the last paged render.
/// `None` means the cache is stale and the caller must recompile.
pub(crate) fn paged_tooltip_at_ctx(
    ctx: &RenderContext<'_>,
    caret: usize,
) -> Option<Vec<SvgRangedFrame>> {
    let cache = ctx.note.paged_tooltip_cache.as_ref()?;
    let Some(last) = ctx.note.last_sync.as_ref() else {
        return None;
    };
    if cache.source_revision != ctx.note.source_revision()
        || cache.width != ctx.note.width
        || cache.prelude_hash != source_hash(&last.prelude)
        || cache.layout != last.layout
    {
        return None;
    }

    let document = ctx.note.paged_document.as_ref()?;
    let link_resolver = LateLinkResolver::new(None, document.introspector().as_ref());
    let link_resolver = link_resolver.track();

    let tooltips = tooltip_chunk_at(&cache.chunks, caret)
        .into_iter()
        .map(|chunk| render_tooltip_svg(chunk, &link_resolver))
        .collect();

    Some(tooltips)
}

/// The equation tooltip under `caret`. Ranges are disjoint; on a boundary
/// between two equations this matches the old `equation_of` search and picks
/// the later one.
fn tooltip_chunk_at(chunks: &[FrameItemsChunk], caret: usize) -> Option<&FrameItemsChunk> {
    chunks
        .iter()
        .rev()
        .find(|chunk| caret >= chunk.range.start && caret <= chunk.range.end)
}

/// Renders a single SVG frame from a set of frame items and metadata.
#[allow(clippy::too_many_arguments)]
#[comemo::memoize]
#[typst_macros::time]
fn render_svg(
    items: Prehashed<VecDeque<BoundFrameItem>>,
    range: Range<usize>,
    width: Abs,
    height: Abs,
    x_offset: Abs,
    y_offset: Abs,
    text_top: Abs,
    document_width: Abs,
    link_resolver: Tracked<LateLinkResolver>,
    pad_glyph: bool,
) -> RenderedFrame {
    let item_hash = FxBuildHasher.hash_one(&items);
    // The cache key includes geometry, not just item content: the same items at
    // another page width produce different SVG.
    #[allow(clippy::cast_possible_truncation)]
    let hash = FxBuildHasher.hash_one((
        item_hash,
        width.to_pt().to_bits(),
        height.to_pt().to_bits(),
        x_offset.to_pt().to_bits(),
        y_offset.to_pt().to_bits(),
        text_top.to_pt().to_bits(),
        document_width.to_pt().to_bits(),
        pad_glyph,
    )) as u32;

    // WebKit clips a root SVG to its viewport even with overflow: visible.
    let bounds = items.iter().fold(None, |bounds, block| {
        Some(match bounds {
            Some((min, max)) => {
                (
                    cmp::min(min, block.bounds.min.y),
                    cmp::max(max, block.bounds.max.y),
                )
            }
            None => (block.bounds.min.y, block.bounds.max.y),
        })
    });
    let (pad_top, pad_bottom) = if pad_glyph {
        bounds.map_or((Abs::zero(), Abs::zero()), |(min, max)| {
            (
                (y_offset - min).max(Abs::zero()),
                (max - y_offset - height).max(Abs::zero()),
            )
        })
    } else {
        (Abs::zero(), Abs::zero())
    };
    let height = height + pad_top + pad_bottom;

    let mut frame = Frame::soft(Size::new(document_width, height));
    frame.push_multiple(items.into_inner().into_iter().map(|block| {
        let point = block.point - Point::new(Abs::zero(), y_offset - pad_top);

        (point, block.item)
    }));

    let svg: EcoString =
        svg_in_html(&frame, Abs::pt(1.0), false, None, "", &[], link_resolver).into();
    let defs = frame_defs(&svg);
    let stripped_svg = if pad_glyph {
        strip_defs(&svg, &defs.blocks).into()
    } else {
        EcoString::new()
    };

    let width = width.to_pt();
    let height = height.to_pt();
    let x_offset = x_offset.to_pt();
    let y_offset = (y_offset - pad_top).to_pt();
    let text_top = (text_top + pad_top).to_pt();

    let render = SvgFrameRender {
        svg,
        width,
        height,
        x_offset,
        y_offset,
        text_top,
        hash,
    };

    RenderedFrame {
        frame: SvgRangedFrame { range, render },
        defs,
        stripped_svg,
    }
}

/// Result of SVG rendering, containing SVG frames and diagnostics.
#[derive(Debug, Tsify, Serialize, Deserialize)]
pub struct SvgRender {
    /// Rendered SVG frames for each chunk.
    pub frames: Vec<SvgRangedFrame>,
    /// Rendered SVG frames for tooltips. These keep their own definitions.
    pub tooltips: Vec<SvgRangedFrame>,
    /// The definitions [`frames`](Self::frames) reference, which the host has to
    /// place in the document. `None` when the frames drew nothing that needed
    /// any.
    pub defs: Option<String>,
    /// UTF-16 ranges of every equation, rendered or not.
    pub equation_ranges: Vec<[usize; 2]>,
    /// Resolved text paint for source ranges that differ from the editor
    /// baseline, in raw UTF-16 offsets.
    pub source_styles: Vec<crate::source::SourceStyleSpan>,
    /// Diagnostics and warnings produced during rendering.
    pub diagnostics: Vec<TypstDiagnostic>,
}

/// An SVG frame with its corresponding source range.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct SvgRangedFrame {
    /// UTF-16 range in the source for this frame.
    pub range: Range<usize>,
    /// The SVG render data.
    pub render: SvgFrameRender,
}

impl SvgRangedFrame {
    #[must_use]
    pub const fn new(range: Range<usize>, render: SvgFrameRender) -> Self {
        Self { range, render }
    }
}

/// One definition element, with the key used to deduplicate it.
#[derive(Debug, Clone)]
struct DefElement {
    key: EcoString,
    element: Range<usize>,
}

/// Cached definition metadata for one rendered SVG frame.
#[derive(Debug, Clone, Default)]
struct FrameDefs {
    blocks: Vec<Range<usize>>,
    elements: Vec<DefElement>,
    refs: Vec<EcoString>,
}

/// A rendered frame plus the definition metadata computed with it.
#[derive(Debug, Clone)]
struct RenderedFrame {
    frame: SvgRangedFrame,
    defs: FrameDefs,
    /// The frame SVG with its own `<defs>` removed, cached so warm compiles
    /// do not re-strip every frame.
    stripped_svg: EcoString,
}

/// Rendered SVG data for a frame, including metadata.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct SvgFrameRender {
    /// SVG markup as a string.
    #[tsify(type = "string")]
    pub svg: EcoString,
    /// Width of the frame in points.
    pub width: f64,
    /// Height of the frame in points.
    pub height: f64,
    /// Offset from the left of the page in points.
    #[serde(rename = "xOffset")]
    pub x_offset: f64,
    /// Offset from the top of the page in points.
    #[serde(rename = "yOffset")]
    pub y_offset: f64,
    /// Distance from the frame's top to the topmost prose line box's top, in
    /// points. The editor pads the first source line by this much while the
    /// block is being edited, so the text stays where the render put it.
    #[serde(rename = "textTop")]
    pub text_top: f64,
    /// Hash of the frame items for change detection.
    pub hash: u32,
}
