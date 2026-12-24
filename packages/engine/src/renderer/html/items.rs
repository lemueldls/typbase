//! Item-based HTML rendering for the editor.
//!
//! The paged renderer partitions a document into source lines because SVG
//! frames are cropped rectangles. HTML has no such constraint. This renderer
//! compiles the note as ordinary Typst source, walks the resulting HTML DOM,
//! and groups it into flow items: paragraphs, headings, list items, term
//! pairs, tables, figures, and display math.
//!
//! Each item has the raw UTF-16 source range the editor replaces and a
//! table mapping text nodes inside the item back to source ranges. Items that
//! HTML cannot represent safely are wrapped in `html.frame` at the pane width,
//! which keeps paged layout without dropping content.

use std::{hash::BuildHasher, ops::Range};

use ecow::{EcoString, EcoVec};
use rustc_hash::{FxBuildHasher, FxHashMap, FxHashSet};
use serde::{Deserialize, Serialize};
use tsify::{Ts, Tsify};
use typst::{
    compile,
    introspection::Tag,
    layout::{Abs, Frame, FrameItem, Point, Rect, Size},
    model::LateLinkResolver,
    syntax::Span,
    text::{FontStyle, FontWeight},
    visualize::Color,
};
use typst_html::{
    HtmlDocument, HtmlElement, HtmlFrame, HtmlNode, HtmlTextBase, VisualHtmlDocument, attr, tag,
};
use typst_svg::svg_in_html;
use wasm_bindgen::prelude::*;

use crate::{
    bindings::{HtmlTooltipLookup, TypstDiagnostic},
    renderer::{
        paged::svg::{SvgFrameRender, equation_ranges_utf16},
        recovery::{
            PROBE_BUDGET, blamed_raw_range, remove_errornous_block, remove_unmappable_block,
            split_unmappable, try_mark_errornous,
        },
    },
    source::{
        DEFAULT_WEIGHT, RenderTarget, SegmentKind, Side, SourceContext, SourceStyleSpan,
        SynthBlock, SynthLayout, SynthResult, adjust_source_color, normalize_source_styles,
        sync_source_context_with_layout_host_blocks,
    },
    state::{RenderContext, TypstState},
    world::TypstWorld,
};

/// One rendered item in the editor.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct HtmlItemFrame {
    /// Raw UTF-16 range the editor replaces.
    pub range: Range<usize>,
    pub render: HtmlItemRender,
}

/// The markup and mapping for one item.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct HtmlItemRender {
    /// Hash of the visual markup. Callers may send it back to skip re-sending
    /// unchanged HTML.
    pub hash: u32,
    /// Fragment markup. Empty when the caller listed `hash` in `known`.
    pub html: String,
    pub kind: HtmlItemKind,
    /// Source ranges for text nodes and equations in this item.
    #[tsify(type = "HtmlTextSegment[]")]
    pub segments: Vec<HtmlTextSegment>,
    /// True when the item does not cover whole source lines. The editor keeps
    /// source visible for these instead of replacing a mid-line range.
    pub inline: bool,
}

/// How the item is drawn.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, Tsify, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HtmlItemKind {
    /// Flow HTML.
    Html,
    /// One `html.frame` SVG. The host treats clicks as frame points.
    Frame,
}

/// A source range attached to a `data-tb-seg` node.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct HtmlTextSegment {
    pub segment: u32,
    pub range: Range<usize>,
    /// True when the rendered text length equals the source range length, so
    /// a DOM character offset maps directly to a source offset.
    pub exact: bool,
}

/// A math tooltip extracted from the compiled HTML.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct HtmlTooltip {
    pub range: Range<usize>,
    pub kind: HtmlTooltipKind,
    /// `MathML` or positioned HTML for [`HtmlTooltipKind::Mathml`] and
    /// [`HtmlTooltipKind::Html`].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
    /// SVG render for [`HtmlTooltipKind::Svg`], used when the equation was
    /// laid out through `html.frame` and has no `MathML`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub render: Option<SvgFrameRender>,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Tsify, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HtmlTooltipKind {
    /// `MathML` markup from a semantic HTML document.
    Mathml,
    /// Positioned HTML math from the editor renderer.
    Html,
    /// Paged SVG from the `html.frame` renderer.
    Svg,
}

/// One item the renderer had to fall back from HTML for.
#[derive(Debug, Clone, Tsify, Serialize, Deserialize)]
pub struct HtmlFallback {
    pub range: Range<usize>,
    pub reason: String,
}

/// Result of an item-based HTML render.
#[derive(Tsify, Serialize, Deserialize)]
pub struct HtmlItemsRender {
    pub frames: Vec<HtmlItemFrame>,
    pub tooltips: Vec<HtmlTooltip>,
    /// Generated equation CSS from the document head, when the note has math.
    pub styles: Option<String>,
    /// Resolved text paint for source ranges that differ from the editor
    /// baseline, in raw UTF-16 offsets.
    pub source_styles: Vec<SourceStyleSpan>,
    /// UTF-16 ranges of every equation.
    pub equation_ranges: Vec<[usize; 2]>,
    pub diagnostics: Vec<TypstDiagnostic>,
    pub requests: Vec<crate::world::TypstRequest>,
    pub fallbacks: Vec<HtmlFallback>,
    /// Set when the page should be rendered by the paged SVG renderer instead.
    pub paged_fallback: Option<String>,
}

/// The sync key for the HTML render source. The editor's source sync must
/// compose the same string to reuse the synth build from the transaction.
#[must_use]
pub(crate) fn html_sync_prelude(prelude: &str, width: &str) -> String {
    format!("{prelude}\n// typbase-html-width: {width}\n")
}

/// Render one note as flow items.
#[typst_macros::time]
pub fn chunk_by_html_items(
    id: &crate::bindings::TypstFileId,
    text: &str,
    prelude: &str,
    focus: Option<usize>,
    include_tooltips: bool,
    known: Option<Vec<u32>>,
    state: &mut TypstState,
) -> HtmlItemsRender {
    chunk_by_html_items_with_layout(
        id,
        text,
        prelude,
        focus,
        include_tooltips,
        known,
        SynthLayout::Source,
        state,
    )
}

/// [`chunk_by_html_items`] with an explicit synth layout.
///
/// `SynthLayout::Blocks` keeps one block per source line, which the editor
/// offers as the "split lines" option. `Source` folds adjacent lines into
/// Typst paragraphs.
#[allow(clippy::too_many_arguments)]
pub fn chunk_by_html_items_with_layout(
    id: &crate::bindings::TypstFileId,
    text: &str,
    prelude: &str,
    focus: Option<usize>,
    include_tooltips: bool,
    known: Option<Vec<u32>>,
    layout: SynthLayout,
    state: &mut TypstState,
) -> HtmlItemsRender {
    let known = known.map(|hashes| hashes.into_iter().collect::<FxHashSet<_>>());
    let prelude = state.prelude(id, RenderTarget::Html) + prelude + "\n";
    let mut ctx = state.render_context(id).unwrap();

    chunk_by_html_items_ctx(
        &mut ctx,
        text,
        &prelude,
        focus,
        include_tooltips,
        known.as_ref(),
        layout,
    )
}

/// [`chunk_by_html_items`] over an explicit render context.
#[allow(clippy::too_many_arguments)]
pub fn chunk_by_html_items_ctx(
    ctx: &mut RenderContext<'_>,
    text: &str,
    prelude: &str,
    focus: Option<usize>,
    include_tooltips: bool,
    known: Option<&FxHashSet<u32>>,
    layout: SynthLayout,
) -> HtmlItemsRender {
    // Framed items embed the pane width in their generated wrapper. Including
    // the width in the sync key rebuilds the render source when the pane
    // resizes instead of reusing frames laid out for the old width.
    let sync_prelude = html_sync_prelude(&prelude, &ctx.note.width);

    let SynthResult {
        mut blocks,
        equation_ranges: repaired_equations,
        ..
    } = sync_source_context_with_layout_host_blocks(
        text,
        sync_prelude,
        ctx.note,
        ctx.world,
        layout,
    );

    ctx.world.main_id = Some(ctx.note.render_id);

    let mut diagnostics = Vec::new();
    #[allow(unused_assignments)]
    let mut warnings = EcoVec::new();
    let mut framed: Vec<Range<usize>> = Vec::new();
    let mut inline_framed: Vec<Range<usize>> = Vec::new();
    let mut fallback_reasons: Vec<HtmlFallback> = Vec::new();
    let mut paged_fallback = None;
    let mut probe_budget = PROBE_BUDGET;
    let mut frame_round = 0_u8;
    let mut marks_attempted = false;

    let document = loop {
        let compiled = compile::<VisualHtmlDocument>(ctx.world);
        let compiled_warnings = compiled.warnings;
        warnings = compiled_warnings.clone();

        match compiled.output {
            Ok(VisualHtmlDocument(document)) => {
                // Footnotes are moved to a document-end container whose spans
                // point back into the referencing blocks. The paged renderer
                // already places them correctly, so keep it for those pages.
                if has_endnotes(&document) {
                    paged_fallback = Some(String::from("footnotes need paged layout"));
                    break None;
                }

                let block_ranges = block_ranges(&blocks, ctx.note, ctx.world);
                let equations = equation_ranges_utf16(ctx);
                let positioned = positioned_math_ranges(&document, ctx.note, ctx.world);
                let mut inline_targets = Vec::new();
                let mut block_math_targets = Vec::new();
                let mut unmapped_mathml = false;

                for warning in compiled_warnings
                    .iter()
                    .filter(|warning| is_mathml_unsupported_warning(&warning.message))
                {
                    let range = crate::bindings::map_raw_span(
                        warning.span,
                        false,
                        &warning.trace,
                        ctx.note,
                        ctx.world,
                        None,
                    );

                    match range.and_then(|range| {
                        equations.iter().find(|equation| {
                            equation[0] <= range.start
                                && equation[1] >= range.end
                                && block_ranges.iter().any(|block| {
                                    !block.structural
                                        && block.range.start <= equation[0]
                                        && block.range.end >= equation[1]
                                })
                        })
                    }) {
                        Some(equation) => {
                            let target = equation[0]..equation[1];
                            if positioned
                                .iter()
                                .any(|range| range.start <= target.start && range.end >= target.end)
                            {
                                continue;
                            }
                            if is_block_equation(ctx.note, ctx.world, &target) {
                                block_math_targets.push(target);
                            } else {
                                inline_targets.push(target);
                            }
                        }
                        None => unmapped_mathml = true,
                    }
                }

                inline_targets.sort_by_key(|range| range.start);
                inline_targets.dedup();
                block_math_targets.sort_by_key(|range| range.start);
                block_math_targets.dedup();

                let new_inline_targets = inline_targets
                    .iter()
                    .filter(|range| !inline_framed.iter().any(|seen| seen == *range))
                    .cloned()
                    .collect::<Vec<_>>();
                let new_block_targets = block_math_targets
                    .iter()
                    .filter(|range| !framed.iter().any(|seen| seen == *range))
                    .cloned()
                    .collect::<Vec<_>>();

                if (!new_inline_targets.is_empty() || !new_block_targets.is_empty())
                    && frame_round < 6
                {
                    for range in new_block_targets.iter().chain(&new_inline_targets) {
                        fallback_reasons.push(HtmlFallback {
                            range: range.clone(),
                            reason: String::from("MathML export ignored unsupported math"),
                        });
                    }

                    // Block equations stay block-level so their alignment
                    // survives the SVG fallback.
                    apply_frames(ctx, &new_block_targets);
                    framed.extend(new_block_targets);
                    apply_inline_frames(ctx, &new_inline_targets);
                    inline_framed.extend(new_inline_targets);
                    frame_round += 1;
                    continue;
                }

                if unmapped_mathml || !inline_targets.is_empty() || !block_math_targets.is_empty() {
                    paged_fallback = Some(String::from(
                        "unsupported MathML content could not be framed",
                    ));
                    break None;
                }

                let span_map = SpanMap::build(&document, ctx.note, ctx.world);

                let mut items = build_items(&document, &span_map, &framed, &block_ranges);

                if let Some(raw_source) = ctx.note.raw_source(ctx.world) {
                    for item in &mut items {
                        item.inline = !line_aligned(raw_source, &item.range);
                    }
                }

                // Warnings that say something was dropped can be fixed by
                // framing the item that has the dropped content. Compile
                // again with those ranges wrapped.
                let mut warning_ranges = Vec::new();
                let mut unmapped_unsupported = false;

                for warning in compiled_warnings
                    .iter()
                    .filter(|warning| is_html_unsupported_warning(&warning.message))
                {
                    match crate::bindings::map_raw_span(
                        warning.span,
                        false,
                        &warning.trace,
                        ctx.note,
                        ctx.world,
                        None,
                    ) {
                        Some(range) => warning_ranges.push(range),
                        None => unmapped_unsupported = true,
                    }
                }

                let targets = frame_targets(&items, &warning_ranges, &block_ranges);
                if targets.unframeable {
                    paged_fallback = Some(String::from(
                        "content was dropped from a definition or rule and cannot be framed",
                    ));
                    break None;
                }

                let frame_targets = targets
                    .ranges
                    .into_iter()
                    .filter(|range| !framed.iter().any(|seen| seen == range))
                    .collect::<Vec<_>>();

                if !frame_targets.is_empty() && frame_round < 6 {
                    for range in &frame_targets {
                        fallback_reasons.push(HtmlFallback {
                            range: range.clone(),
                            reason: String::from("HTML export dropped content"),
                        });
                    }

                    apply_frames(ctx, &frame_targets);
                    framed.extend(frame_targets);
                    frame_round += 1;
                    continue;
                }

                // A package warning has no note range, but the host wrapper
                // still gives the item a correct block range. Frame host items
                // that produced no visible output, then recompile. This keeps
                // the rest of the page native HTML.
                if unmapped_unsupported && frame_round < 6 {
                    let empty_targets = items
                        .iter()
                        .filter(|item| item.host && !has_visible_html(&item.nodes))
                        .map(|item| item.range.clone())
                        .filter(|range| !framed.iter().any(|seen| seen == range))
                        .collect::<Vec<_>>();

                    if !empty_targets.is_empty() {
                        for range in &empty_targets {
                            fallback_reasons.push(HtmlFallback {
                                range: range.clone(),
                                reason: String::from("HTML dropped content in an empty host block"),
                            });
                        }

                        apply_frames(ctx, &empty_targets);
                        framed.extend(empty_targets);
                        frame_round += 1;
                        continue;
                    }
                }

                // Package code can drop content with a warning span that has
                // no trace back into the note. If no host item lost its
                // output, fall back to paged rather than render a blank block.
                if unmapped_unsupported {
                    paged_fallback = Some(String::from(
                        "content was dropped from HTML and has no source range to frame",
                    ));
                }

                if !warning_ranges.is_empty() {
                    paged_fallback = Some(String::from(
                        "content has no HTML representation and could not be framed safely",
                    ));
                }

                // A page that is mostly frames is cheaper and more predictable
                // as one paged render.
                if framed.len() > 64 || (items.len() > 1 && framed.len() * 2 > items.len()) {
                    paged_fallback = Some(String::from("too many items need paged fallback"));
                }

                if paged_fallback.is_some() {
                    break None;
                }

                let equation_ranges = equation_ranges_utf16(ctx);
                let baseline = ctx.theme.text_color();
                let surface = ctx.theme.surface_rgb();
                let fallback = ctx.theme.text_rgb();
                let base_text = document.text_base().cloned().unwrap_or(HtmlTextBase {
                    fill: Some(baseline.clone()),
                    weight: FontWeight::REGULAR,
                    style: FontStyle::Normal,
                });
                let mut source_styles = Vec::new();

                let frames = {
                    let resolver = LateLinkResolver::new(None, document.introspector().as_ref());
                    let resolver = comemo::Track::track(&resolver);
                    let mut frames = Vec::with_capacity(items.len());

                    for item in items {
                        if !has_visible_html(&item.nodes) {
                            continue;
                        }

                        let (html, segments, item_styles) = encode_item(
                            &item.nodes,
                            item.wrapper,
                            item.list_start,
                            &span_map,
                            resolver,
                            item.kind,
                            baseline.clone(),
                            surface,
                            fallback,
                            &base_text,
                        );
                        source_styles.extend(item_styles);

                        if item.inline {
                            continue;
                        }

                        let hash = FxBuildHasher.hash_one((&html, item.kind)) as u32;
                        let html = if known.is_some_and(|known| known.contains(&hash)) {
                            String::new()
                        } else {
                            html
                        };

                        frames.push(HtmlItemFrame {
                            range: item.range,
                            render: HtmlItemRender {
                                hash,
                                html,
                                kind: item.kind,
                                segments,
                                inline: false,
                            },
                        });
                    }

                    frames
                };

                let tooltips = if include_tooltips {
                    math_tooltips(&document, &span_map, &equation_ranges, focus)
                } else {
                    Vec::new()
                };

                let styles = equation_styles(&document);
                let revision = ctx.note.source_revision();
                let cache = HtmlTooltipCache {
                    span_map,
                    equation_ranges: equation_ranges.clone(),
                    revision,
                };
                ctx.note.html_document = Some(document);
                ctx.note.html_document_revision = Some(revision);
                ctx.note.html_tooltip_cache = Some(cache);

                break Some((
                    frames,
                    tooltips,
                    styles,
                    equation_ranges,
                    normalize_source_styles(source_styles),
                ));
            }
            Err(source_diagnostics) => {
                let (mapped, unmappable) =
                    split_unmappable(&source_diagnostics, ctx.note, ctx.world);

                diagnostics.extend(TypstDiagnostic::from_diagnostics(
                    mapped, ctx.note, ctx.world,
                ));

                // Prefer the paged renderer's inline red marks for errors
                // inside equations. Only fall back to blanking a block when
                // marking does not fix the compile.
                if !marks_attempted {
                    marks_attempted = true;
                    let marked = try_mark_errornous(
                        &source_diagnostics,
                        &repaired_equations,
                        ctx.note,
                        ctx.world,
                    );
                    if !marked.marks.is_empty() {
                        continue;
                    }
                }

                let indicies =
                    remove_errornous_block(&blocks, &source_diagnostics, ctx.note, ctx.world);

                let mut indicies = indicies;
                if indicies.is_empty() {
                    match remove_unmappable_block::<HtmlDocument>(
                        &blocks,
                        &source_diagnostics,
                        ctx.note,
                        ctx.world,
                        &mut probe_budget,
                    ) {
                        Some((index, blamed)) => {
                            let raw = blamed_raw_range(&blocks[index], ctx.note, ctx.world);
                            let (_, blamed_unmappable) =
                                split_unmappable(&blamed, ctx.note, ctx.world);

                            diagnostics.extend(TypstDiagnostic::from_diagnostics_with_fallback(
                                blamed_unmappable.into_iter().collect(),
                                ctx.note,
                                ctx.world,
                                Some(&raw),
                            ));

                            indicies.push(index);
                        }
                        None => {
                            diagnostics.extend(TypstDiagnostic::from_diagnostics_with_fallback(
                                unmappable.into_iter().collect(),
                                ctx.note,
                                ctx.world,
                                None,
                            ));

                            break None;
                        }
                    }
                }

                for index in indicies.into_iter().rev() {
                    blocks.remove(index);
                }
            }
        }
    };

    ctx.world.main_id = Some(ctx.note.synth_id);

    let (frames, tooltips, styles, equation_ranges, source_styles) = match document {
        Some((frames, tooltips, styles, equation_ranges, source_styles)) => {
            (frames, tooltips, styles, equation_ranges, source_styles)
        }
        None => {
            (
                Vec::new(),
                Vec::new(),
                None,
                equation_ranges_utf16(ctx),
                Vec::new(),
            )
        }
    };

    {
        let positioned = ctx
            .note
            .html_document
            .as_ref()
            .map(|document| positioned_math_ranges(document, ctx.note, ctx.world))
            .unwrap_or_default();

        for warning in warnings {
            if is_html_development_warning(&warning.message) {
                continue;
            }
            if is_html_unsupported_warning(&warning.message) && paged_fallback.is_none() {
                // Successfully framed items do not produce these.
                continue;
            }
            if is_mathml_unsupported_warning(&warning.message)
                && crate::bindings::map_raw_span(
                    warning.span,
                    false,
                    &warning.trace,
                    ctx.note,
                    ctx.world,
                    None,
                )
                .is_some_and(|range| {
                    positioned
                        .iter()
                        .any(|math| math.start <= range.start && math.end >= range.end)
                })
            {
                // Positioned HTML paints what MathML drops.
                continue;
            }

            diagnostics.extend(TypstDiagnostic::from_diagnostics(
                [warning].into_iter().collect(),
                ctx.note,
                ctx.world,
            ));
        }
    }

    HtmlItemsRender {
        frames,
        tooltips,
        styles,
        source_styles,
        equation_ranges,
        diagnostics,
        requests: Vec::new(),
        fallbacks: fallback_reasons,
        paged_fallback,
    }
}

#[derive(Debug)]
struct Item<'a> {
    nodes: Vec<&'a HtmlNode>,
    /// Content blocks this item replaces in the editor.
    range: Range<usize>,
    /// DOM span union, including any definition or rule body the rendered
    /// content came from. Warning targets match this. The editable range does
    /// not include those structural blocks.
    source_range: Range<usize>,
    kind: HtmlItemKind,
    inline: bool,
    /// List or definition-list parent whose attributes the item needs for
    /// markers and indentation.
    wrapper: Option<&'a HtmlElement>,
    /// Source range of the whole list or definition list. Framing one item of
    /// a list would reset numbering, so fallbacks use this range.
    wrapper_range: Option<Range<usize>>,
    /// First number for an ordered list item. Each item renders its own `<ol>`,
    /// so the wrapper has the ordinal.
    list_start: Option<usize>,
    /// True when the item came from the HTML target's host block wrapper.
    host: bool,
}

fn build_items<'a>(
    document: &'a HtmlDocument,
    span_map: &SpanMap,
    framed: &[Range<usize>],
    block_ranges: &[BlockRange],
) -> Vec<Item<'a>> {
    let Some(body) = body_of(document) else {
        return Vec::new();
    };

    let mut items = Vec::new();
    let mut pending_inline = Vec::new();
    let mut cursor = 0;

    for node in &body.children {
        match node {
            HtmlNode::Tag(_) => {}
            HtmlNode::Element(element) if element.tag == tag::ul || element.tag == tag::ol => {
                flush_inline(
                    &mut pending_inline,
                    &mut items,
                    span_map,
                    framed,
                    block_ranges,
                    &mut cursor,
                );
                let start = if element.tag == tag::ol {
                    element
                        .attrs
                        .0
                        .iter()
                        .find(|(attr, _)| attr.resolve().as_str() == "start")
                        .and_then(|(_, value)| value.parse::<usize>().ok())
                        .unwrap_or(1)
                } else {
                    1
                };

                let wrapper_range = element_range(element, span_map);
                let mut ordinal = 0;
                let mut group = Vec::new();
                let mut group_range = None;
                let mut group_value = None;

                for child in &element.children {
                    if let HtmlNode::Element(item) = child
                        && item.tag == tag::li
                    {
                        let own_value = item
                            .attrs
                            .0
                            .iter()
                            .find(|(attr, _)| attr.resolve().as_str() == "value")
                            .and_then(|(_, value)| value.parse::<usize>().ok());
                        let value = (element.tag == tag::ol)
                            .then_some(own_value.unwrap_or(start + ordinal));
                        ordinal += 1;

                        let item_range = node_range(child, span_map);

                        // A loop can emit several list items from one source
                        // item. Keep them together. Splitting would hand later
                        // generated items the source ranges of following
                        // blocks.
                        if !group.is_empty() && item_range != group_range {
                            push_item(
                                std::mem::take(&mut group),
                                &mut items,
                                span_map,
                                framed,
                                block_ranges,
                                Some(element),
                                wrapper_range.clone(),
                                group_value,
                                &mut cursor,
                            );
                            group_range = None;
                        }

                        if group.is_empty() {
                            group_range = item_range;
                            group_value = value;
                        }
                        group.push(child);
                    }
                }

                if !group.is_empty() {
                    push_item(
                        group,
                        &mut items,
                        span_map,
                        framed,
                        block_ranges,
                        Some(element),
                        wrapper_range,
                        group_value,
                        &mut cursor,
                    );
                }
            }
            HtmlNode::Element(element) if element.tag == tag::dl => {
                flush_inline(
                    &mut pending_inline,
                    &mut items,
                    span_map,
                    framed,
                    block_ranges,
                    &mut cursor,
                );
                let wrapper_range = element_range(element, span_map);
                let mut group = Vec::new();
                for child in &element.children {
                    let HtmlNode::Element(entry) = child else {
                        continue;
                    };
                    if entry.tag == tag::dt && !group.is_empty() {
                        push_item(
                            std::mem::take(&mut group),
                            &mut items,
                            span_map,
                            framed,
                            block_ranges,
                            Some(element),
                            wrapper_range.clone(),
                            None,
                            &mut cursor,
                        );
                    }
                    if entry.tag == tag::dt || entry.tag == tag::dd {
                        group.push(child);
                    }
                }
                if !group.is_empty() {
                    push_item(
                        group,
                        &mut items,
                        span_map,
                        framed,
                        block_ranges,
                        Some(element),
                        wrapper_range,
                        None,
                        &mut cursor,
                    );
                }
            }
            HtmlNode::Element(element) if is_block_element(element) => {
                flush_inline(
                    &mut pending_inline,
                    &mut items,
                    span_map,
                    framed,
                    block_ranges,
                    &mut cursor,
                );

                if is_host_block(element) {
                    let range = span_map
                        .ranges
                        .get(&element.span)
                        .cloned()
                        .or_else(|| element_range(element, span_map));
                    let before = items.len();
                    push_item_at(
                        element.children.iter().collect(),
                        &mut items,
                        span_map,
                        framed,
                        block_ranges,
                        None,
                        None,
                        None,
                        &mut cursor,
                        range,
                    );
                    if let Some(item) = items.get_mut(before) {
                        item.host = true;
                    }
                } else {
                    push_item(
                        vec![node],
                        &mut items,
                        span_map,
                        framed,
                        block_ranges,
                        None,
                        None,
                        None,
                        &mut cursor,
                    );
                }
            }
            HtmlNode::Element(_) | HtmlNode::Text(..) | HtmlNode::Frame(_) => {
                if node_range(node, span_map).is_some() {
                    pending_inline.push(node);
                }
            }
        }
    }

    flush_inline(
        &mut pending_inline,
        &mut items,
        span_map,
        framed,
        block_ranges,
        &mut cursor,
    );

    items.sort_by_key(|item| item.range.start);

    // One source block can compile to several DOM siblings. `a $ sum $ b` is a
    // paragraph, a display equation, and another paragraph, all inside the
    // same source line. They share the same expanded range and have to render
    // as one item. Dropping the later siblings hides content.
    let mut merged: Vec<Item<'a>> = Vec::with_capacity(items.len());
    for item in items {
        if let Some(last) = merged.last_mut()
            && last.range == item.range
        {
            last.nodes.extend(item.nodes);
            if item.kind == HtmlItemKind::Frame || last.kind == HtmlItemKind::Frame {
                last.kind = HtmlItemKind::Html;
            }
            continue;
        }
        merged.push(item);
    }

    let mut previous_end = 0;
    merged.retain(|item| {
        if item.range.start < previous_end || item.range.start >= item.range.end {
            return false;
        }
        previous_end = item.range.end;
        true
    });

    merged
}

fn flush_inline<'a>(
    pending: &mut Vec<&'a HtmlNode>,
    items: &mut Vec<Item<'a>>,
    span_map: &SpanMap,
    framed: &[Range<usize>],
    block_ranges: &[BlockRange],
    cursor: &mut usize,
) {
    if pending.is_empty() {
        return;
    }
    push_item(
        std::mem::take(pending),
        items,
        span_map,
        framed,
        block_ranges,
        None,
        None,
        None,
        cursor,
    );
}

fn push_item<'a>(
    nodes: Vec<&'a HtmlNode>,
    items: &mut Vec<Item<'a>>,
    span_map: &SpanMap,
    framed: &[Range<usize>],
    block_ranges: &[BlockRange],
    wrapper: Option<&'a HtmlElement>,
    wrapper_range: Option<Range<usize>>,
    list_start: Option<usize>,
    cursor: &mut usize,
) {
    push_item_at(
        nodes,
        items,
        span_map,
        framed,
        block_ranges,
        wrapper,
        wrapper_range,
        list_start,
        cursor,
        None,
    );
}

fn push_item_at<'a>(
    nodes: Vec<&'a HtmlNode>,
    items: &mut Vec<Item<'a>>,
    span_map: &SpanMap,
    framed: &[Range<usize>],
    block_ranges: &[BlockRange],
    wrapper: Option<&'a HtmlElement>,
    wrapper_range: Option<Range<usize>>,
    list_start: Option<usize>,
    cursor: &mut usize,
    forced_range: Option<Range<usize>>,
) {
    let mut source_range = forced_range.or_else(|| {
        nodes
            .iter()
            .filter_map(|node| node_range(node, span_map))
            .reduce(union)
    });

    // Content from another file, such as an embedded page, has no span in this
    // note. Attach it to the next content block, which is the call that pulled
    // it in. A definition or rule is never a content target.
    if source_range.is_none()
        && let Some(block) = next_content_block(block_ranges, *cursor)
    {
        source_range = Some(block.range.clone());
    }

    let Some(source_range) = source_range else {
        return;
    };

    let Some(mut range) = content_range(&source_range, block_ranges).or_else(|| {
        next_content_block(block_ranges, source_range.start).map(|block| block.range.clone())
    }) else {
        return;
    };

    // Content included from another file can carry the including call's span or
    // no useful span at all. If the mapped range runs behind DOM order, use the
    // next content block, which is the call that pulled the content in.
    if range.start < *cursor {
        if let Some(block) = next_content_block(block_ranges, *cursor) {
            range = block.range.clone();
        }
    }

    let kind = if nodes.len() == 1 && matches!(nodes[0], HtmlNode::Frame(_)) {
        HtmlItemKind::Frame
    } else {
        HtmlItemKind::Html
    };

    if kind == HtmlItemKind::Frame
        && let Some(tracked) = framed.iter().find(|tracked| {
            tracked.start == range.start
                || (tracked.start <= range.start && tracked.end > range.start)
        })
    {
        range = tracked.clone();
    } else {
        // DOM spans often cover only the rendered text, not the Typst call or
        // heading marker that produced it. Expand to the content blocks this
        // item came from so replacing it hides the whole expression. A
        // definition or rule between those blocks stays outside the item.
        let expanded = block_ranges
            .iter()
            .filter(|block| {
                !block.structural && block.range.start < range.end && block.range.end > range.start
            })
            .fold(range.clone(), |left, right| {
                union(left, right.range.clone())
            });
        range = expanded;
    }

    if range.start >= range.end {
        return;
    }

    *cursor = (*cursor).max(range.end);

    items.push(Item {
        nodes,
        range,
        source_range,
        kind,
        inline: false,
        wrapper,
        wrapper_range,
        list_start,
        host: false,
    });
}

fn next_content_block(blocks: &[BlockRange], at: usize) -> Option<&BlockRange> {
    blocks
        .iter()
        .find(|block| !block.structural && block.range.start >= at)
}

fn content_range(source: &Range<usize>, blocks: &[BlockRange]) -> Option<Range<usize>> {
    blocks
        .iter()
        .filter(|block| {
            !block.structural && block.range.start < source.end && block.range.end > source.start
        })
        .fold(None, |range, block| {
            Some(range.map_or_else(
                || block.range.clone(),
                |range: Range<usize>| union(range, block.range.clone()),
            ))
        })
}

fn union(left: Range<usize>, right: Range<usize>) -> Range<usize> {
    left.start.min(right.start)..left.end.max(right.end)
}

/// True when an item covers whole source lines, so a block widget can replace
/// it without cutting through neighbouring text.
fn line_aligned(source: &typst::syntax::Source, range: &Range<usize>) -> bool {
    let Some(start) = source.lines().utf16_to_byte(range.start) else {
        return false;
    };
    let Some(end) = source.lines().utf16_to_byte(range.end) else {
        return false;
    };
    let text = source.text();
    let start = start.min(text.len());
    let end = end.min(text.len());

    let line_start = text[..start].rfind('\n').map_or(0, |index| index + 1);
    let line_end = text[end..]
        .find('\n')
        .map_or(text.len(), |index| end + index);

    text[line_start..start].trim().is_empty() && text[end..line_end].trim().is_empty()
}

fn has_endnotes(document: &HtmlDocument) -> bool {
    let Some(body) = body_of(document) else {
        return false;
    };

    body.children.iter().any(|node| {
        let HtmlNode::Element(element) = node else {
            return false;
        };

        element.tag == tag::section
            && element.attrs.0.iter().any(|(attr, value)| {
                attr.resolve().as_str() == "role" && value.as_str() == "doc-endnotes"
            })
    })
}

fn body_of(document: &HtmlDocument) -> Option<&HtmlElement> {
    let root = document.root();
    for child in &root.children {
        if let HtmlNode::Element(element) = child
            && element.tag == tag::body
        {
            return Some(element);
        }
    }
    None
}

/// True when an item's encoded nodes contain something visible. Empty host
/// blocks are the signal that package code dropped its output.
fn has_visible_html(nodes: &[&HtmlNode]) -> bool {
    nodes.iter().any(|node| html_node_visible(node))
}

fn html_node_visible(node: &HtmlNode) -> bool {
    match node {
        HtmlNode::Text(text, _) => !text.trim().is_empty(),
        HtmlNode::Frame(frame) => html_frame_visible(frame),
        HtmlNode::Tag(_) => false,
        HtmlNode::Element(element) => {
            let tag = element.tag.resolve();
            if matches!(
                tag.as_str(),
                "img"
                    | "svg"
                    | "math"
                    | "table"
                    | "hr"
                    | "br"
                    | "iframe"
                    | "video"
                    | "audio"
                    | "canvas"
            ) {
                return true;
            }

            let styled = element.attrs.0.iter().any(|(attr, value)| {
                attr.resolve().as_str() == "style"
                    && (["background", "border", "box-shadow"]
                        .iter()
                        .any(|property| value.contains(property))
                        || has_positive_height(value))
            }) || element.css.iter().any(|property| {
                property.name.starts_with("background")
                    || property.name.starts_with("border")
                    || property.name == "box-shadow"
                    || (matches!(
                        property.name,
                        "height" | "min-height" | "padding-top" | "padding-bottom"
                    ) && css_number_positive(&property.value))
            });

            styled || element.children.iter().any(html_node_visible)
        }
    }
}

/// A frame with zero height after ink padding paints nothing visible.
fn html_frame_visible(frame: &typst_html::HtmlFrame) -> bool {
    let (padded, _) = pad_frame_to_ink(&frame.inner, &frame.anchors);
    padded.height() > Abs::zero()
}

/// Whitespace-only layout nodes, like a math space, can still declare height.
fn has_positive_height(style: &str) -> bool {
    style.split(';').any(|declaration| {
        let Some((name, value)) = declaration.split_once(':') else {
            return false;
        };
        matches!(
            name.trim(),
            "height" | "min-height" | "padding-top" | "padding-bottom"
        ) && css_number_positive(value)
    })
}

fn css_number_positive(value: &str) -> bool {
    let number = value
        .trim()
        .split(|character: char| {
            !character.is_ascii_digit() && character != '.' && character != '-' && character != '+'
        })
        .next()
        .and_then(|part| part.parse::<f64>().ok());

    number.is_some_and(|number| number > 0.0)
}

/// The HTML target's per-block wrapper emitted by the synth. It has the
/// note source span that package-generated DOM cannot provide.
fn is_host_block(element: &HtmlElement) -> bool {
    element.tag == tag::div
        && element.attrs.0.iter().any(|(attr, value)| {
            attr.resolve().as_str() == "data-tb-host" && value.as_str() == "block"
        })
}

fn is_block_element(element: &HtmlElement) -> bool {
    if is_block_tag(element.tag) {
        return true;
    }

    element.css.iter().any(|property| {
        property.name == "display"
            && matches!(
                property.value.as_str(),
                "block" | "block math" | "flow-root" | "list-item" | "table"
            )
    })
}

fn is_block_tag(tag: typst_html::HtmlTag) -> bool {
    matches!(
        tag,
        tag::p
            | tag::h1
            | tag::h2
            | tag::h3
            | tag::h4
            | tag::h5
            | tag::h6
            | tag::pre
            | tag::blockquote
            | tag::figure
            | tag::table
            | tag::div
            | tag::mathml::math
    )
}

/// Cached HTML tooltip inputs for the last item render. A caret move reuses
/// the compiled document and span map instead of recompiling the note.
#[derive(Debug)]
pub(crate) struct HtmlTooltipCache {
    span_map: SpanMap,
    equation_ranges: Vec<[usize; 2]>,
    revision: u64,
}

/// Raw UTF-16 ranges for every span in the DOM.
#[derive(Debug)]
pub(crate) struct SpanMap {
    ranges: FxHashMap<Span, Range<usize>>,
    /// Raw UTF-16 ranges recovery marked as bad math. MathML token elements
    /// in these ranges get `data-tb-error` so the host can color the token.
    marked: Vec<Range<usize>>,
}

impl SpanMap {
    fn build(document: &HtmlDocument, context: &SourceContext, world: &TypstWorld) -> Self {
        let mut map = Self {
            ranges: FxHashMap::default(),
            marked: Vec::new(),
        };

        let Some(raw_source) = context.raw_source(world) else {
            return map;
        };
        let raw_lines = raw_source.lines();
        let raw_len = raw_source.text().len();

        map.marked = context
            .marked_raw_ranges
            .iter()
            .filter_map(|range| {
                let start = raw_lines.byte_to_utf16(range.start)?;
                let end = raw_lines.byte_to_utf16(range.end)?;
                (start < end).then_some(start..end)
            })
            .collect();

        let mut stack = vec![document.root_node()];
        while let Some(node) = stack.pop() {
            if let HtmlNode::Text(text, _) = node
                && text.trim().is_empty()
            {
                continue;
            }

            let span = node.span();
            if span.id() == Some(context.render_id)
                && let Some(range) = context.span_range(world, span)
            {
                let start = context.map_render_to_raw(range.start).min(raw_len);
                let end = context.map_render_to_raw(range.end).min(raw_len);
                if let (Some(start), Some(end)) =
                    (raw_lines.byte_to_utf16(start), raw_lines.byte_to_utf16(end))
                    && start < end
                {
                    map.ranges.insert(span, start..end);
                }
            }

            match node {
                HtmlNode::Element(element) => stack.extend(element.children.iter()),
                HtmlNode::Frame(frame) => {
                    let _ = frame;
                }
                HtmlNode::Text(..) | HtmlNode::Tag(_) => {}
            }
        }

        map
    }

    fn is_marked(&self, range: &Range<usize>) -> bool {
        self.marked
            .iter()
            .any(|marked| range.start < marked.end && range.end > marked.start)
    }
}

fn element_range(element: &HtmlElement, map: &SpanMap) -> Option<Range<usize>> {
    let mut range = map.ranges.get(&element.span).cloned();

    for child in &element.children {
        if let Some(child) = node_range(child, map) {
            range = Some(range.map_or(child.clone(), |range| union(range, child)));
        }
    }

    range
}

fn node_range(node: &HtmlNode, map: &SpanMap) -> Option<Range<usize>> {
    match node {
        HtmlNode::Tag(_) => None,
        HtmlNode::Text(_, span) | HtmlNode::Frame(typst_html::HtmlFrame { span, .. }) => {
            map.ranges.get(span).cloned()
        }
        HtmlNode::Element(element) => {
            let mut range = map.ranges.get(&element.span).cloned();

            for child in &element.children {
                if let Some(child) = node_range(child, map) {
                    range = Some(range.map_or(child.clone(), |range| union(range, child)));
                }
            }

            range
        }
    }
}

/// Adds stable fragment IDs for headings and explicit labels before a full
/// HTML document is serialized. Typst only creates IDs for internal link
/// targets, so cross-page `typbase://page/id#anchor` URLs need their own pass.
pub(crate) fn apply_anchor_ids(
    document: &mut HtmlDocument,
    context: &SourceContext,
    world: &TypstWorld,
) {
    let Some(raw_source) = context.raw_source(world) else {
        return;
    };
    let anchors = crate::flatten::extract_anchors(raw_source.text());
    if anchors.is_empty() {
        return;
    }

    let span_map = SpanMap::build(document, context, world);
    let mut used = FxHashSet::default();
    let root = std::mem::take(&mut document.root_mut().children);
    document.root_mut().children = inject_anchors(root, &anchors, &span_map, &mut used);
}

fn inject_anchors(
    nodes: EcoVec<HtmlNode>,
    anchors: &[crate::flatten::AnchorSpan],
    span_map: &SpanMap,
    used: &mut FxHashSet<String>,
) -> EcoVec<HtmlNode> {
    let mut out = EcoVec::new();
    let mut pending: Option<String> = None;

    for mut node in nodes {
        match &mut node {
            HtmlNode::Tag(Tag::Start(elem, _)) => {
                if let Some(label) = elem.label() {
                    let id = label.resolve().as_str().to_string();
                    if anchors.iter().any(|anchor| anchor.id == id) && !used.contains(&id) {
                        pending = Some(id);
                    }
                }
                out.push(node);
            }
            HtmlNode::Tag(Tag::End(..)) => {
                if let Some(id) = pending.take() {
                    push_anchor_if_new(&mut out, &id, used);
                }
                out.push(node);
            }
            HtmlNode::Element(element) => {
                if let Some(id) = pending.take() {
                    let existing = element
                        .attrs
                        .0
                        .iter()
                        .find(|(key, _)| key.resolve().as_str() == "id")
                        .map(|(_, value)| value.clone());
                    match existing {
                        Some(value) if value.as_str() == id => {
                            used.insert(id);
                        }
                        None => {
                            element.attrs.push(attr::id, id.clone());
                            used.insert(id);
                        }
                        Some(_) => push_anchor_if_new(&mut out, &id, used),
                    }
                }

                let is_heading = matches!(
                    element.tag.resolve().as_str(),
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
                ) || element
                    .attrs
                    .0
                    .iter()
                    .any(|(key, value)| key.resolve().as_str() == "role" && value == "heading");
                let range = is_heading
                    .then(|| element_range(element, span_map))
                    .flatten();
                let children = std::mem::take(&mut element.children);
                element.children = inject_anchors(children, anchors, span_map, used);

                if let Some(range) = range
                    && let Some(anchor) = anchors.iter().find(|anchor| {
                        anchor.kind == "heading"
                            && !used.contains(&anchor.id)
                            && anchor.from < range.end
                            && anchor.to > range.start
                    })
                {
                    let id = anchor.id.clone();
                    let has_id = element
                        .attrs
                        .0
                        .iter()
                        .any(|(key, _)| key.resolve().as_str() == "id");
                    if has_id {
                        push_anchor_if_new(&mut out, &id, used);
                    } else {
                        element.attrs.push(attr::id, id.clone());
                        used.insert(id);
                    }
                }

                out.push(node);
            }
            _ => {
                if let Some(id) = pending.take() {
                    push_anchor_if_new(&mut out, &id, used);
                }
                out.push(node);
            }
        }
    }

    if let Some(id) = pending.take() {
        push_anchor_if_new(&mut out, &id, used);
    }
    out
}

fn push_anchor_if_new(out: &mut EcoVec<HtmlNode>, id: &str, used: &mut FxHashSet<String>) {
    if used.insert(id.to_string()) {
        out.push(anchor_node(id));
    }
}

fn anchor_node(id: &str) -> HtmlNode {
    HtmlNode::Element(HtmlElement::new(tag::span).with_attr(attr::id, id.to_string()))
}

#[derive(Debug, Clone)]
pub(crate) struct BlockRange {
    pub range: Range<usize>,
    pub structural: bool,
}

pub(crate) fn block_ranges(
    blocks: &[SynthBlock],
    context: &SourceContext,
    world: &TypstWorld,
) -> Vec<BlockRange> {
    let Some(raw_source) = context.raw_source(world) else {
        return Vec::new();
    };
    let lines = raw_source.lines();
    let len = raw_source.text().len();

    blocks
        .iter()
        .filter_map(|block| {
            let start = context.map_repaired_to_raw(block.range.start).min(len);
            let end = context.map_repaired_to_raw(block.range.end).min(len);
            Some(BlockRange {
                range: lines.byte_to_utf16(start)?..lines.byte_to_utf16(end)?,
                structural: block.structural,
            })
        })
        .collect()
}

#[derive(Debug, Default)]
pub(crate) struct BlockTargets {
    pub ranges: Vec<Range<usize>>,
    /// A warning lives in a definition, rule, import, or comment and no
    /// content block is left to frame for it. The caller must fall back to
    /// paged layout instead of wrapping the structural block.
    pub unframeable: bool,
}

/// Source blocks that own HTML export warnings, skipping ranges already
/// framed. Document HTML has no item wrappers, so the block range is the
/// smallest safe target. A warning inside a structural block is attributed to
/// the next content block, which is where the definition or rule is first
/// used. Structural blocks are never framed because a `#block` around them
/// changes their scope.
pub(crate) fn block_targets(
    warnings: &[Range<usize>],
    blocks: &[BlockRange],
    framed: &[Range<usize>],
) -> BlockTargets {
    let mut targets = BlockTargets::default();

    for warning in warnings {
        if let Some(block) = blocks.iter().find(|block| {
            !block.structural
                && block.range.start <= warning.start
                && block.range.end >= warning.end
        }) {
            if !framed.iter().any(|seen| seen == &block.range) {
                targets.ranges.push(block.range.clone());
            }
            continue;
        }

        let Some(block) = blocks.iter().find(|block| {
            block.structural && block.range.start <= warning.start && block.range.end >= warning.end
        }) else {
            continue;
        };

        let Some(next) = blocks.iter().find(|candidate| {
            !candidate.structural
                && candidate.range.start >= block.range.end
                && !framed.iter().any(|seen| seen == &candidate.range)
        }) else {
            targets.unframeable = true;
            continue;
        };

        targets.ranges.push(next.range.clone());
    }

    targets.ranges.sort_by_key(|range| range.start);
    targets.ranges.dedup();

    targets
}

#[derive(Debug, Default)]
struct FrameTargets {
    ranges: Vec<Range<usize>>,
    unframeable: bool,
}

fn frame_targets(
    items: &[Item<'_>],
    warnings: &[Range<usize>],
    block_ranges: &[BlockRange],
) -> FrameTargets {
    let mut targets = FrameTargets::default();

    for warning in warnings {
        // Match the warning against the DOM span union, which can include the
        // definition or rule body the rendered content came from. Frame the
        // item's content range, not the definition.
        if let Some(item) = items.iter().find(|item| {
            item.source_range.start <= warning.start && item.source_range.end >= warning.end
        }) {
            let range = item
                .wrapper_range
                .clone()
                .filter(|range| range.start <= warning.start && range.end >= warning.end)
                .unwrap_or_else(|| item.range.clone());
            if range.start < range.end {
                targets.ranges.push(range);
            } else {
                targets.unframeable = true;
            }
            continue;
        }

        if let Some(block) = block_ranges.iter().find(|block| {
            !block.structural
                && block.range.start <= warning.start
                && block.range.end >= warning.end
        }) {
            // A construct that HTML dropped may not produce a DOM node at all,
            // so there is no item to attach it to. Frame the content block that
            // has the warning span instead.
            targets.ranges.push(block.range.clone());
            continue;
        }

        // The warning belongs to a definition, rule, import, or comment. Never
        // frame that block. The caller falls back to paged layout.
        targets.unframeable = true;
    }

    targets.ranges.sort_by_key(|range| range.start);
    targets.ranges.dedup();

    targets
}

pub(crate) fn apply_frames(ctx: &mut RenderContext<'_>, targets: &[Range<usize>]) {
    let width = if ctx.note.width == "auto" {
        String::from("600pt")
    } else {
        ctx.note.width.clone()
    };

    let Some(raw_source) = ctx.note.raw_source(ctx.world) else {
        return;
    };
    let lines = raw_source.lines();

    let mut edits = Vec::<(usize, String)>::new();

    for target in targets.iter().rev() {
        let Some(start_byte) = lines.utf16_to_byte(target.start) else {
            continue;
        };
        let Some(end_byte) = lines.utf16_to_byte(target.end) else {
            continue;
        };

        // Frame inside the synth's host wrappers. A frame around the
        // wrappers would put `html.elem` inside paged layout, where it has no
        // box. Recovery uses the opposite sides to include the wrappers.
        let start = ctx.note.map_raw_to_render(start_byte, Side::After);
        let end = ctx.note.map_raw_to_render(end_byte, Side::Before);
        if start >= end {
            continue;
        }

        edits.push((end, String::from("]]")));
        edits.push((
            start,
            format!("#html.frame[#block(width: {width}, above: 0pt, below: 0pt, inset: 0pt)["),
        ));
    }

    for (position, text) in edits {
        if let Some(source) = ctx.note.render_source_mut(ctx.world) {
            source.edit(position..position, &text);
            ctx.note
                .render_map
                .insert(position, &text, SegmentKind::Wrapper);
        }
    }

    ctx.note.bump_source_revision();
}

/// Raw UTF-16 ranges of equations that the positioned renderer painted.
fn positioned_math_ranges(
    document: &HtmlDocument,
    context: &SourceContext,
    world: &TypstWorld,
) -> Vec<Range<usize>> {
    let Some(raw_source) = context.raw_source(world) else {
        return Vec::new();
    };
    let lines = raw_source.lines();
    let mut ranges = Vec::new();
    let mut stack = vec![document.root_node()];
    while let Some(node) = stack.pop() {
        let HtmlNode::Element(element) = node else {
            continue;
        };
        if has_class(element, "tb-math")
            && element.span.id() == Some(context.render_id)
            && let Some(range) = context.span_range(world, element.span)
        {
            let start = context.map_render_to_raw(range.start);
            let end = context.map_render_to_raw(range.end);
            if let (Some(start), Some(end)) = (lines.byte_to_utf16(start), lines.byte_to_utf16(end))
            {
                ranges.push(start..end);
            }
        }
        stack.extend(element.children.iter());
    }
    ranges
}

/// Typst makes a `$...$` equation block-level when whitespace follows the
/// opening delimiter and precedes the closing one (`ast::Equation::block`).
fn is_block_equation(context: &SourceContext, world: &TypstWorld, range: &Range<usize>) -> bool {
    let Some(raw_source) = context.raw_source(world) else {
        return false;
    };
    let lines = raw_source.lines();
    let Some(start) = lines.utf16_to_byte(range.start) else {
        return false;
    };
    let Some(end) = lines.utf16_to_byte(range.end) else {
        return false;
    };
    let text = raw_source.text().as_bytes();

    text.get(start) == Some(&b'$')
        && text.get(start + 1).is_some_and(u8::is_ascii_whitespace)
        && text
            .get(end.saturating_sub(2))
            .is_some_and(u8::is_ascii_whitespace)
        && text.get(end.saturating_sub(1)) == Some(&b'$')
}

fn apply_inline_frames(ctx: &mut RenderContext<'_>, targets: &[Range<usize>]) {
    let Some(raw_source) = ctx.note.raw_source(ctx.world) else {
        return;
    };
    let lines = raw_source.lines();
    let mut edits = Vec::<(usize, String)>::new();

    for target in targets.iter().rev() {
        let Some(start_byte) = lines.utf16_to_byte(target.start) else {
            continue;
        };
        let Some(end_byte) = lines.utf16_to_byte(target.end) else {
            continue;
        };

        let start = ctx.note.map_raw_to_render(start_byte, Side::After);
        let end = ctx.note.map_raw_to_render(end_byte, Side::Before);
        if start >= end {
            continue;
        }

        edits.push((end, String::from("]]")));
        edits.push((start, String::from("#box[#html.frame[")));
    }

    for (position, text) in edits {
        if let Some(source) = ctx.note.render_source_mut(ctx.world) {
            source.edit(position..position, &text);
            ctx.note
                .render_map
                .insert(position, &text, SegmentKind::Wrapper);
        }
    }

    ctx.note.bump_source_revision();
}

pub(crate) fn is_unsupported_warning(message: &str) -> bool {
    is_html_unsupported_warning(message) || is_mathml_unsupported_warning(message)
}

pub(crate) fn is_html_unsupported_warning(message: &str) -> bool {
    message.contains("was ignored during HTML export")
}

pub(crate) fn is_mathml_unsupported_warning(message: &str) -> bool {
    message.contains("was ignored during MathML export")
}

fn is_html_development_warning(message: &str) -> bool {
    message.contains("html export is under active development")
}

#[derive(Clone, PartialEq)]
struct EncoderTextStyle {
    color: EncoderColor,
    weight: u16,
    italic: bool,
}

#[derive(Clone, PartialEq)]
enum EncoderColor {
    /// Inherited from the visual exporter's body text base.
    Base(Option<Color>),
    /// A color set by an inline CSS declaration.
    Css(EcoString),
}

fn encoder_element_style(style: &EncoderTextStyle, element: &HtmlElement) -> EncoderTextStyle {
    let mut next = style.clone();
    let tag = element.tag.resolve();
    let tag = tag.as_str();

    // Semantic emphasis tags carry their paint in the tag, not inline CSS.
    if tag == "strong" || tag == "b" {
        next.weight = next.weight.saturating_add(300).clamp(100, 900);
    } else if tag == "em" || tag == "i" {
        next.italic = !next.italic;
    }

    for (attr, value) in &element.attrs.0 {
        if attr.resolve().as_str() == "style" {
            apply_css_declarations(value, &mut next);
        }
    }

    next
}

fn apply_css_declarations(css: &str, style: &mut EncoderTextStyle) {
    for declaration in css.split(';') {
        let Some((name, value)) = declaration.split_once(':') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if value.is_empty() {
            continue;
        }

        if name.eq_ignore_ascii_case("color") {
            if value.eq_ignore_ascii_case("inherit") || value.eq_ignore_ascii_case("currentcolor") {
                continue;
            }
            style.color = EncoderColor::Css(value.into());
        } else if name.eq_ignore_ascii_case("font-weight") {
            if let Some(weight) = parse_font_weight(value) {
                style.weight = weight;
            }
        } else if name.eq_ignore_ascii_case("font-style") {
            let lower = value.to_ascii_lowercase();
            if lower == "normal" {
                style.italic = false;
            } else if lower.starts_with("italic") || lower.starts_with("oblique") {
                style.italic = true;
            }
        }
    }
}

fn parse_font_weight(value: &str) -> Option<u16> {
    if let Ok(weight) = value.parse::<f32>() {
        return weight
            .is_finite()
            .then(|| weight.round().clamp(1.0, 1000.0) as u16);
    }

    match value.to_ascii_lowercase().as_str() {
        "normal" => Some(400),
        "bold" => Some(700),
        _ => None,
    }
}

#[allow(clippy::too_many_arguments)]
fn encode_item(
    nodes: &[&HtmlNode],
    wrapper: Option<&HtmlElement>,
    list_start: Option<usize>,
    span_map: &SpanMap,
    resolver: comemo::Tracked<LateLinkResolver<'_>>,
    kind: HtmlItemKind,
    baseline: Color,
    background: [u8; 3],
    fallback: [u8; 3],
    base_text: &HtmlTextBase,
) -> (String, Vec<HtmlTextSegment>, Vec<SourceStyleSpan>) {
    let base_style = EncoderTextStyle {
        color: EncoderColor::Base(base_text.fill.clone()),
        weight: base_text.weight.to_number(),
        italic: !matches!(base_text.style, FontStyle::Normal),
    };
    let mut encoder = Encoder {
        span_map,
        resolver,
        segments: Vec::new(),
        next_segment: 0,
        html: String::new(),
        code_offsets: FxHashMap::default(),
        styles: Vec::new(),
        baseline,
        background,
        fallback,
    };

    let wrap = |encoder: &mut Encoder<'_>| {
        if let Some(wrapper) = wrapper {
            let style = encoder_element_style(&base_style, wrapper);
            encoder.open_list(wrapper, list_start);
            for node in nodes {
                encoder.node(node, false, false, false, &style);
            }
            encoder.close_list(wrapper);
        } else if kind == HtmlItemKind::Html && nodes.len() > 1 {
            encoder.html.push_str("<div class=\"tb-html-item\">");
            for node in nodes {
                encoder.node(node, false, false, false, &base_style);
            }
            encoder.html.push_str("</div>");
        } else {
            for node in nodes {
                encoder.node(node, false, false, false, &base_style);
            }
        }
    };

    wrap(&mut encoder);

    (encoder.html, encoder.segments, encoder.styles)
}

struct Encoder<'a> {
    span_map: &'a SpanMap,
    resolver: comemo::Tracked<'a, LateLinkResolver<'a>>,
    segments: Vec<HtmlTextSegment>,
    next_segment: u32,
    html: String,
    /// UTF-16 progress through one raw code block's source span. Syntax
    /// highlighting splits that block into many text nodes, all carrying the
    /// same span, so each node needs its own subrange.
    code_offsets: FxHashMap<usize, usize>,
    styles: Vec<SourceStyleSpan>,
    baseline: Color,
    background: [u8; 3],
    fallback: [u8; 3],
}

impl Encoder<'_> {
    fn open_list(&mut self, wrapper: &HtmlElement, list_start: Option<usize>) {
        let name = wrapper.tag.resolve();
        self.html.push('<');
        self.html.push_str(name.as_str());
        self.html.push_str(" class=\"tb-html-list\"");
        if let Some(start) = list_start {
            self.html.push_str(" start=\"");
            self.html.push_str(&start.to_string());
            self.html.push('"');
        }
        for (attr, value) in &wrapper.attrs.0 {
            let name = attr.resolve();
            if name.as_str() == "class"
                || name.as_str() == "id"
                || (list_start.is_some() && name.as_str() == "start")
            {
                continue;
            }
            self.html.push(' ');
            self.html.push_str(name.as_str());
            self.html.push_str("=\"");
            escape_attr(&mut self.html, value);
            self.html.push('"');
        }
        self.html.push('>');
    }

    fn close_list(&mut self, wrapper: &HtmlElement) {
        let name = wrapper.tag.resolve();
        self.html.push_str("</");
        self.html.push_str(name.as_str());
        self.html.push('>');
    }

    fn push_style_span(&mut self, range: &Range<usize>, style: &EncoderTextStyle) {
        if range.start >= range.end {
            return;
        }

        let color = match &style.color {
            EncoderColor::Css(css) => {
                Some(adjust_source_color(css, self.background, self.fallback))
            }
            EncoderColor::Base(Some(color)) if color != &self.baseline => {
                Some(adjust_source_color(
                    &color.to_hex(),
                    self.background,
                    self.fallback,
                ))
            }
            EncoderColor::Base(_) => None,
        };
        let weight = (style.weight != DEFAULT_WEIGHT).then_some(style.weight);
        let italic = style.italic.then_some(true);
        if color.is_none() && weight.is_none() && italic.is_none() {
            return;
        }

        self.styles.push(SourceStyleSpan {
            from: range.start,
            to: range.end,
            color,
            weight,
            italic,
        });
    }

    fn push_text_segment(
        &mut self,
        text: &str,
        range: Range<usize>,
        exact: bool,
        style: &EncoderTextStyle,
    ) {
        let segment = self.next_segment;
        self.next_segment += 1;
        self.html.push_str("<span data-tb-seg=\"");
        self.html.push_str(&segment.to_string());
        self.html.push_str("\" data-tb-from=\"");
        self.html.push_str(&range.start.to_string());
        self.html.push_str("\" data-tb-to=\"");
        self.html.push_str(&range.end.to_string());
        self.html.push_str("\" data-tb-exact=\"");
        self.html.push_str(if exact { "true" } else { "false" });
        self.html.push_str("\">");
        self.segments.push(HtmlTextSegment {
            segment,
            range: range.clone(),
            exact,
        });
        self.push_style_span(&range, style);
        escape_text(&mut self.html, text);
        self.html.push_str("</span>");
    }

    fn code_text(&mut self, text: &str, span: &Span, style: &EncoderTextStyle) {
        let Some(range) = self.span_map.ranges.get(span).cloned() else {
            escape_text(&mut self.html, text);
            return;
        };

        let length = text.encode_utf16().count();
        let consumed = self.code_offsets.entry(range.start).or_default();
        let start = range.start + *consumed;
        let available = range.end.saturating_sub(start);
        let take = length.min(available);
        if take == 0 {
            escape_text(&mut self.html, text);
            return;
        }

        *consumed = (*consumed + length).min(range.len());
        self.push_text_segment(text, start..start + take, take == length, style);
    }

    fn node(
        &mut self,
        node: &HtmlNode,
        in_math: bool,
        in_svg: bool,
        in_code: bool,
        style: &EncoderTextStyle,
    ) {
        match node {
            HtmlNode::Tag(_) => {}
            HtmlNode::Text(text, span) => {
                if in_math || in_svg {
                    escape_text(&mut self.html, text);
                    return;
                }

                if in_code {
                    self.code_text(text, span, style);
                    return;
                }

                if text.trim().is_empty() {
                    escape_text(&mut self.html, text);
                    return;
                }

                if let Some(range) = self.span_map.ranges.get(span) {
                    let exact = text.encode_utf16().count() == range.end - range.start;
                    self.push_text_segment(text, range.clone(), exact, style);
                } else {
                    escape_text(&mut self.html, text);
                }
            }
            HtmlNode::Element(element) => self.element(element, in_math, in_svg, in_code, style),
            HtmlNode::Frame(frame) => {
                let css = frame.css.to_inline().to_string();
                // WebKit clips a root SVG to its viewport even with overflow:
                // visible. Pad the viewport so ink outside the frame layout box
                // still paints.
                let (inner, anchors) = pad_frame_to_ink(&frame.inner, &frame.anchors);
                let svg = svg_in_html(
                    &inner,
                    frame.text_size,
                    false,
                    frame.id.as_deref(),
                    &css,
                    &anchors,
                    self.resolver,
                );
                self.html.push_str(&svg);
            }
        }
    }

    fn element(
        &mut self,
        element: &HtmlElement,
        in_math: bool,
        in_svg: bool,
        in_code: bool,
        style: &EncoderTextStyle,
    ) {
        let resolved = element.tag.resolve();
        let name = resolved.as_str();
        let math = in_math || name == "math";
        let svg = in_svg || name == "svg";
        let code = in_code || name == "code" || name == "pre";
        let math_glyph = has_class(element, "tb-math-g");
        let style = encoder_element_style(style, element);

        self.html.push('<');
        self.html.push_str(name);

        if (math && !in_math) || math_glyph {
            if let Some(range) = self.span_map.ranges.get(&element.span).cloned() {
                let segment = self.next_segment;
                self.next_segment += 1;
                self.segments.push(HtmlTextSegment {
                    segment,
                    range: range.clone(),
                    exact: false,
                });
                self.push_style_span(&range, &style);
                self.html.push_str(" data-tb-seg=\"");
                self.html.push_str(&segment.to_string());
                self.html.push_str("\" data-tb-from=\"");
                self.html.push_str(&range.start.to_string());
                self.html.push_str("\" data-tb-to=\"");
                self.html.push_str(&range.end.to_string());
                self.html.push_str("\" data-tb-exact=\"false\"");
                if self.span_map.is_marked(&range) {
                    self.html.push_str(" data-tb-error=\"true\"");
                }
            }
        } else if in_math {
            // MathML tokens carry their own source span. A token like `alpha`
            // renders as one glyph, so it cannot be character-exact, but it
            // still moves the caret to the token instead of the equation start.
            if let Some((range, exact)) = element.children.iter().find_map(|child| {
                let HtmlNode::Text(text, span) = child else {
                    return None;
                };
                let range = self.span_map.ranges.get(span)?;
                Some((range.clone(), text.encode_utf16().count() == range.len()))
            }) {
                let segment = self.next_segment;
                self.next_segment += 1;
                let marked = self.span_map.is_marked(&range);
                self.segments.push(HtmlTextSegment {
                    segment,
                    range: range.clone(),
                    exact,
                });
                self.push_style_span(&range, &style);
                self.html.push_str(" data-tb-seg=\"");
                self.html.push_str(&segment.to_string());
                self.html.push_str("\" data-tb-from=\"");
                self.html.push_str(&range.start.to_string());
                self.html.push_str("\" data-tb-to=\"");
                self.html.push_str(&range.end.to_string());
                self.html.push_str("\" data-tb-exact=\"");
                self.html.push_str(if exact { "true" } else { "false" });
                self.html.push('"');
                if marked {
                    self.html.push_str(" data-tb-error=\"true\"");
                }
            }
        }

        for (attr, value) in &element.attrs.0 {
            self.html.push(' ');
            self.html.push_str(attr.resolve().as_str());
            self.html.push_str("=\"");
            escape_attr(&mut self.html, value);
            self.html.push('"');
        }

        if tag::is_foreign_self_closing(element.tag) {
            self.html.push_str("/>");
            return;
        }

        self.html.push('>');

        if tag::is_void(element.tag) {
            return;
        }

        if tag::is_raw(element.tag) {
            for child in &element.children {
                if let HtmlNode::Text(text, _) = child {
                    self.html.push_str(text);
                }
            }
        } else if name == "style" || name == "script" {
            for child in &element.children {
                if let HtmlNode::Text(text, _) = child {
                    self.html.push_str(text);
                }
            }
        } else {
            for child in &element.children {
                self.node(child, math, svg, code, &style);
            }
        }

        self.html.push_str("</");
        self.html.push_str(name);
        self.html.push('>');
    }
}

fn escape_text(output: &mut String, text: &str) {
    for c in text.chars() {
        match c {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            _ => output.push(c),
        }
    }
}

fn escape_attr(output: &mut String, text: &str) {
    for c in text.chars() {
        match c {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            _ => output.push(c),
        }
    }
}

fn math_html_empty(html: &str) -> bool {
    let Some((before, _)) = html.rsplit_once("</math>") else {
        return true;
    };
    let Some((_, inner)) = before.split_once('>') else {
        return true;
    };

    inner.trim().is_empty()
}

fn equation_styles(document: &HtmlDocument) -> Option<String> {
    let root = document.root();
    let head = root.children.iter().find_map(|node| {
        match node {
            HtmlNode::Element(element) if element.tag == tag::head => Some(element),
            _ => None,
        }
    })?;

    let mut styles = String::new();
    for child in &head.children {
        let HtmlNode::Element(element) = child else {
            continue;
        };
        if element.tag != tag::style {
            continue;
        }
        for child in &element.children {
            if let HtmlNode::Text(text, _) = child {
                styles.push_str(text);
                styles.push('\n');
            }
        }
    }

    (!styles.is_empty()).then_some(styles)
}

fn math_tooltips(
    document: &HtmlDocument,
    span_map: &SpanMap,
    equations: &[[usize; 2]],
    focus: Option<usize>,
) -> Vec<HtmlTooltip> {
    if equations.is_empty() {
        return Vec::new();
    }

    let focused = focus.and_then(|caret| {
        equations
            .iter()
            .position(|[start, end]| caret >= *start && caret <= *end)
    });

    if focus.is_some() && focused.is_none() {
        return Vec::new();
    }

    let mut tooltips = Vec::new();
    let mut seen = FxHashSet::default();
    let resolver = LateLinkResolver::new(None, document.introspector().as_ref());
    let resolver = comemo::Track::track(&resolver);

    let mut stack = vec![document.root_node()];
    while let Some(node) = stack.pop() {
        match node {
            HtmlNode::Element(element) if is_math_html(element) => {
                let Some(index) = node_range(node, span_map)
                    .as_ref()
                    .and_then(|range| tooltip_equation(equations, range, focused, &mut seen))
                else {
                    continue;
                };

                let base_style = EncoderTextStyle {
                    color: EncoderColor::Base(None),
                    weight: DEFAULT_WEIGHT,
                    italic: false,
                };
                let mut encoder = Encoder {
                    span_map,
                    resolver,
                    segments: Vec::new(),
                    next_segment: 0,
                    html: String::new(),
                    code_offsets: FxHashMap::default(),
                    styles: Vec::new(),
                    baseline: Color::BLACK,
                    background: [0, 0, 0],
                    fallback: [255, 255, 255],
                };
                encoder.node(node, false, false, false, &base_style);

                if encoder.html.is_empty() || !math_html_has_ink(&encoder.html) {
                    continue;
                }

                tooltips.push(HtmlTooltip {
                    range: equations[index][0]..equations[index][1],
                    kind: HtmlTooltipKind::Html,
                    html: Some(encoder.html),
                    render: None,
                });
            }
            HtmlNode::Element(element) if element.tag == tag::mathml::math => {
                let Some(index) = node_range(node, span_map)
                    .as_ref()
                    .and_then(|range| tooltip_equation(equations, range, focused, &mut seen))
                else {
                    continue;
                };

                let base_style = EncoderTextStyle {
                    color: EncoderColor::Base(None),
                    weight: DEFAULT_WEIGHT,
                    italic: false,
                };
                let mut encoder = Encoder {
                    span_map,
                    resolver,
                    segments: Vec::new(),
                    next_segment: 0,
                    html: String::new(),
                    code_offsets: FxHashMap::default(),
                    styles: Vec::new(),
                    baseline: Color::BLACK,
                    background: [0, 0, 0],
                    fallback: [255, 255, 255],
                };
                encoder.node(node, true, false, false, &base_style);

                if math_html_empty(&encoder.html) {
                    continue;
                }

                tooltips.push(HtmlTooltip {
                    range: equations[index][0]..equations[index][1],
                    kind: HtmlTooltipKind::Mathml,
                    html: Some(encoder.html),
                    render: None,
                });
            }
            HtmlNode::Frame(frame) => {
                let Some(index) = node_range(node, span_map)
                    .as_ref()
                    .and_then(|range| tooltip_equation(equations, range, focused, &mut seen))
                else {
                    continue;
                };
                let Some(render) = frame_tooltip(frame, &resolver) else {
                    continue;
                };

                tooltips.push(HtmlTooltip {
                    range: equations[index][0]..equations[index][1],
                    kind: HtmlTooltipKind::Svg,
                    html: None,
                    render: Some(render),
                });
            }
            HtmlNode::Element(element) => stack.extend(element.children.iter()),
            HtmlNode::Tag(_) | HtmlNode::Text(..) => {}
        }

        if focused.is_some_and(|index| seen.contains(&index)) {
            break;
        }
    }

    tooltips.sort_by_key(|tooltip| tooltip.range.start);

    tooltips
}

/// Whether an element carries a class.
fn has_class(element: &HtmlElement, class: &str) -> bool {
    element.attrs.0.iter().any(|(attr, value)| {
        attr.resolve().as_str() == "class" && value.split_whitespace().any(|part| part == class)
    })
}

/// Whether this element is the positioned HTML math wrapper.
fn is_math_html(element: &HtmlElement) -> bool {
    has_class(element, "tb-math")
}

/// Whether positioned math markup contains a glyph or rule to paint.
fn math_html_has_ink(html: &str) -> bool {
    html.contains("tb-math-g") || html.contains("tb-math-rule")
}

/// Extracts the tooltip for the equation under `caret` from the last compiled
/// HTML document. `None` means the cache is stale and the caller must compile.
pub(crate) fn html_tooltip_at_ctx(
    ctx: &RenderContext<'_>,
    caret: usize,
) -> Option<Vec<HtmlTooltip>> {
    let cache = ctx.note.html_tooltip_cache.as_ref()?;
    if cache.revision != ctx.note.source_revision() {
        return None;
    }

    let document = ctx.note.html_document.as_ref()?;
    Some(math_tooltips(
        document,
        &cache.span_map,
        &cache.equation_ranges,
        Some(caret),
    ))
}

fn tooltip_equation(
    equations: &[[usize; 2]],
    range: &Range<usize>,
    focused: Option<usize>,
    seen: &mut FxHashSet<usize>,
) -> Option<usize> {
    let index = equations
        .iter()
        .position(|[start, end]| *start <= range.start && *end >= range.end)?;

    if focused.is_some_and(|focused| focused != index) {
        return None;
    }

    seen.insert(index).then_some(index)
}

/// Renders a framed equation as a tooltip SVG cropped to its painted bounds.
fn frame_tooltip(
    frame: &HtmlFrame,
    resolver: &comemo::Tracked<LateLinkResolver>,
) -> Option<SvgFrameRender> {
    let bounds = frame_bounds(&frame.inner)?;
    let width = bounds.max.x - bounds.min.x;
    let height = bounds.max.y - bounds.min.y;
    if !width.to_pt().is_finite()
        || !height.to_pt().is_finite()
        || width <= Abs::zero()
        || height <= Abs::zero()
    {
        return None;
    }

    let mut tooltip = Frame::soft(Size::new(width, height));
    let shift = Point::new(bounds.min.x, bounds.min.y);
    for (point, item) in frame.inner.items() {
        tooltip.push(*point - shift, item.clone());
    }

    let svg = svg_in_html(&tooltip, frame.text_size, false, None, "", &[], *resolver);
    #[allow(clippy::cast_possible_truncation)]
    let hash = FxBuildHasher.hash_one((&svg, width, height)) as u32;

    Some(SvgFrameRender {
        svg: svg.into(),
        width: width.to_pt(),
        height: height.to_pt(),
        x_offset: 0.0,
        y_offset: 0.0,
        text_top: 0.0,
        hash,
    })
}

fn frame_bounds(frame: &Frame) -> Option<Rect> {
    let mut bounds = None;
    absorb_frame_bounds(frame, Point::zero(), &mut bounds);
    bounds
}

fn absorb_frame_bounds(frame: &Frame, offset: Point, bounds: &mut Option<Rect>) {
    for (point, item) in frame.items() {
        let point = offset + *point;
        match item {
            FrameItem::Text(text) => {
                let bbox = text.bbox();
                absorb_bounds(
                    bounds,
                    Rect::new(
                        Point::new(point.x + bbox.min.x, point.y + bbox.max.y),
                        Point::new(point.x + bbox.max.x, point.y + bbox.min.y),
                    ),
                );
            }
            FrameItem::Shape(shape, _) => {
                let bbox = shape.bbox(true);
                absorb_bounds(
                    bounds,
                    Rect::new(
                        Point::new(point.x + bbox.min.x, point.y + bbox.min.y),
                        Point::new(point.x + bbox.max.x, point.y + bbox.max.y),
                    ),
                );
            }
            FrameItem::Image(_, axes, _) => {
                absorb_bounds(bounds, Rect::new(point, point + Point::new(axes.x, axes.y)));
            }
            FrameItem::Group(group) => {
                let mut child = None;
                absorb_frame_bounds(&group.frame, Point::zero(), &mut child);
                let Some(child) = child else {
                    continue;
                };

                let transform = group.transform;
                let corners = [
                    child.min,
                    Point::new(child.max.x, child.min.y),
                    Point::new(child.min.x, child.max.y),
                    child.max,
                ]
                .map(|corner| {
                    Point::new(
                        transform.sx.of(corner.x) + transform.kx.of(corner.y) + transform.tx,
                        transform.ky.of(corner.x) + transform.sy.of(corner.y) + transform.ty,
                    ) + point
                });

                let mut transformed = None;
                for corner in corners {
                    absorb_bounds(&mut transformed, Rect::new(corner, corner));
                }
                if let Some(transformed) = transformed {
                    absorb_bounds(bounds, transformed);
                }
            }
            FrameItem::Link(..) | FrameItem::Tag(..) => {}
        }
    }
}

/// Expand a frame so ink outside its layout box stays inside the SVG viewport.
fn pad_frame_to_ink(
    frame: &Frame,
    anchors: &[(Point, ecow::EcoString)],
) -> (Frame, Vec<(Point, ecow::EcoString)>) {
    let Some(bounds) = frame_bounds(frame) else {
        return (frame.clone(), anchors.to_vec());
    };

    let pad_left = (-bounds.min.x).max(Abs::zero());
    let pad_top = (-bounds.min.y).max(Abs::zero());
    let pad_right = (bounds.max.x - frame.width()).max(Abs::zero());
    let pad_bottom = (bounds.max.y - frame.height()).max(Abs::zero());
    if pad_left == Abs::zero()
        && pad_top == Abs::zero()
        && pad_right == Abs::zero()
        && pad_bottom == Abs::zero()
    {
        return (frame.clone(), anchors.to_vec());
    }

    let mut padded = Frame::soft(Size::new(
        frame.width() + pad_left + pad_right,
        frame.height() + pad_top + pad_bottom,
    ));
    padded.push_multiple(frame.items().map(|(point, item)| {
        (
            Point::new(point.x + pad_left, point.y + pad_top),
            item.clone(),
        )
    }));
    let anchors = anchors
        .iter()
        .map(|(point, id)| {
            (
                Point::new(point.x + pad_left, point.y + pad_top),
                id.clone(),
            )
        })
        .collect();
    (padded, anchors)
}

fn absorb_bounds(bounds: &mut Option<Rect>, rect: Rect) {
    *bounds = Some(match *bounds {
        Some(current) => {
            Rect::new(
                Point::new(current.min.x.min(rect.min.x), current.min.y.min(rect.min.y)),
                Point::new(current.max.x.max(rect.max.x), current.max.y.max(rect.max.y)),
            )
        }
        None => rect,
    });
}

#[wasm_bindgen]
impl TypstState {
    /// Item-based HTML render for the editor.
    #[wasm_bindgen(js_name = "compileHtmlItems")]
    pub fn compile_html_items(
        &mut self,
        id: &crate::bindings::TypstFileId,
        text: &str,
        prelude: &str,
        caret: Option<usize>,
        include_tooltips: Option<bool>,
        known: Option<Vec<u32>>,
        split_lines: Option<bool>,
    ) -> Result<Ts<HtmlItemsRender>, JsError> {
        let mut result = chunk_by_html_items_with_layout(
            id,
            text,
            prelude,
            caret,
            include_tooltips.unwrap_or(true),
            known,
            SynthLayout::document(split_lines.unwrap_or(false)),
            self,
        );
        result.requests = self.world.take_requests();

        Ok(result.into_ts()?)
    }

    /// Tooltip for the equation under `caret` from the last HTML item render,
    /// without recompiling the note.
    #[wasm_bindgen(js_name = "htmlTooltipAt")]
    pub fn html_tooltip_at(
        &mut self,
        id: &crate::bindings::TypstFileId,
        caret: usize,
    ) -> Result<Ts<HtmlTooltipLookup>, JsError> {
        let tooltips = self
            .render_context(id)
            .and_then(|ctx| html_tooltip_at_ctx(&ctx, caret));
        let available = tooltips.is_some();

        Ok(HtmlTooltipLookup {
            available,
            tooltips: tooltips.unwrap_or_default(),
        }
        .into_ts()?)
    }
}
