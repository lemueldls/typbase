use crate::{
    renderer::html::items::{
        HtmlItemKind, HtmlTooltipKind, chunk_by_html_items, chunk_by_html_items_with_layout,
    },
    source::SynthLayout,
    tests::harness,
};

fn render(
    text: &str,
) -> (
    crate::renderer::html::items::HtmlItemsRender,
    crate::state::TypstState,
) {
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_items");
    state.insert_source(&id, text.to_string());
    let render = chunk_by_html_items(&id, text, "", None, true, None, &mut state);
    (render, state)
}

#[test]
fn framed_table_keeps_paged_text_metrics() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Before.\n\n#html.frame[#table(columns: 2, inset: 20pt, [Alpha], [Beta], [Gamma], [Delta])]\n\nAfter.\n";

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_frame_table");
    let _ = state.resize(&id, Some(420.0), None);
    state.insert_source(&id, text.to_string());

    let html = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let html_frame = html
        .frames
        .iter()
        .find(|frame| frame.render.kind == HtmlItemKind::Frame)
        .expect("the explicit html.frame did not produce a frame");
    let html_height = viewbox_height(&html_frame.render.html).expect("frame has no viewBox");

    let svg = harness::compile_svg(&mut state, &id, text);
    let table_at = text.find("#table").unwrap();
    let svg_frame = svg
        .frames
        .iter()
        .find(|frame| frame.range.contains(&table_at))
        .expect("the table block did not produce an SVG frame");
    let svg_height = viewbox_height(&svg_frame.render.svg).expect("SVG has no viewBox");

    // paged text edges carry cell padding. row line box is otherwise
    // cap-height to baseline, about 20pt shorter on this table.
    assert!(
        (html_height - svg_height).abs() <= 1.5,
        "html frame height {html_height}, svg frame height {svg_height}"
    );
}

fn viewbox_height(svg: &str) -> Option<f64> {
    let view_box = svg.split("viewBox=\"").nth(1)?.split('"').next()?;

    view_box.split_whitespace().nth(3)?.parse().ok()
}

#[test]
fn renders_flow_items_with_source_segments() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Hello *world*.\n\nSecond line of the paragraph.\nThird line.\n\n= Heading\n\n- one\n- two\n\n$ x + y $\n\n#text(fill: blue)[blue]\n";
    let (render, _state) = render(text);

    assert_eq!(render.frames.len(), 7, "{:#?}", render.diagnostics);
    assert!(render.paged_fallback.is_none());
    assert!(render.fallbacks.is_empty());

    // paragraph's two source lines are one item, heading marker part of its range.
    assert_eq!(render.frames[0].range, 0..14);
    assert_eq!(render.frames[1].range, 16..57);
    assert_eq!(render.frames[2].range, 59..68);

    assert!(render.frames[0].render.html.contains("<p>"));
    assert!(render.frames[0].render.html.contains("<strong>"));
    assert!(render.frames[2].render.html.contains("<h2>"));
    assert!(
        render.frames[3]
            .render
            .html
            .contains("<ul class=\"tb-html-list\"><li>")
    );
    assert!(render.frames[5].render.html.contains("tb-math-html"));
    assert!(!render.frames[5].render.html.contains("<math"));
    assert!(render.frames[6].render.html.contains("color: #0074d9"));
    assert!(render.frames[0].render.segments.len() >= 3);

    // display equation covers its own source and produces a positioned HTML
    // tooltip for the caret, not an SVG overlay.
    assert_eq!(render.tooltips.len(), 1);
    assert_eq!(render.tooltips[0].range, 83..92);
    assert_eq!(render.tooltips[0].kind, HtmlTooltipKind::Html);
    assert!(
        render.tooltips[0]
            .html
            .as_deref()
            .is_some_and(|html| html.contains("tb-math") && !html.contains("<math")),
        "{:#?}",
        render.tooltips[0]
    );
}

#[test]
fn empty_renders_leave_source_visible() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = concat!(
        "Before.\n\n",
        "#box[]\n\n",
        "#box(width: 20pt, height: 20pt, fill: red)[ ]\n\n",
        "After.\n",
    );
    let (render, _state) = render(text);

    assert!(render.paged_fallback.is_none(), "{:#?}", render.diagnostics);
    assert!(render.diagnostics.is_empty(), "{:#?}", render.diagnostics);
    let empty_at = text.find("#box[]").expect("empty box");
    assert!(
        render
            .frames
            .iter()
            .all(|frame| !(frame.range.start <= empty_at && frame.range.end > empty_at)),
        "empty box kept a frame: {:#?}",
        render.frames
    );
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("Before")),
        "missing surrounding paragraph: {:#?}",
        render.frames
    );
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("After")),
        "missing trailing paragraph: {:#?}",
        render.frames
    );

    let styled_at = text.find("fill: red").expect("styled box");
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.range.start <= styled_at && frame.range.end > styled_at),
        "visible styled box lost its frame: {:#?}",
        render.frames
    );
}

#[test]
fn zero_height_html_frame_leaves_source_visible() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Before.\n\n#html.frame[]\n\nAfter.\n";
    let (render, _state) = render(text);

    assert!(render.paged_fallback.is_none(), "{:#?}", render.diagnostics);
    assert!(render.diagnostics.is_empty(), "{:#?}", render.diagnostics);
    let frame_at = text.find("#html.frame[]").expect("empty frame");
    assert!(
        render
            .frames
            .iter()
            .all(|frame| !(frame.range.start <= frame_at && frame.range.end > frame_at)),
        "empty html.frame kept a frame: {:#?}",
        render.frames
    );
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("Before")),
        "missing surrounding paragraph: {:#?}",
        render.frames
    );
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("After")),
        "missing trailing paragraph: {:#?}",
        render.frames
    );
}

#[test]
fn frames_content_html_dropped() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_items_frame");
    let _ = state.resize(&id, Some(420.0), None);
    let text = "Before.\n\n#rect(width: 10pt, height: 10pt)\n\nAfter.\n";
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);

    assert!(render.paged_fallback.is_none(), "{:#?}", render.diagnostics);
    assert_eq!(render.frames.len(), 3);
    assert_eq!(render.frames[0].render.kind, HtmlItemKind::Html);
    assert_eq!(render.frames[1].render.kind, HtmlItemKind::Frame);
    assert_eq!(render.frames[2].render.kind, HtmlItemKind::Html);
    assert!(render.frames[1].render.html.contains("viewBox=\"0 0 420"));
    assert_eq!(render.fallbacks.len(), 1);
    assert!(render.diagnostics.is_empty());
}

#[test]
fn emits_block_and_code_styles() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "#block(fill: orange, inset: 8pt, radius: 4pt)[Boxed]\n\n```typ\nlet x = 1\n```\n";
    let (render, _state) = render(text);

    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("background-color")),
        "{:#?}",
        render.frames
    );
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("<pre"))
    );
}

#[test]
fn known_hashes_skip_markup_but_keep_segments() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Hello.\n\nSecond paragraph.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_items_known");
    state.insert_source(&id, text.to_string());

    let first = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let hashes = first.frames.iter().map(|frame| frame.render.hash).collect();
    let second = chunk_by_html_items(&id, text, "", None, false, Some(hashes), &mut state);

    assert_eq!(second.frames.len(), first.frames.len());
    for frame in &second.frames {
        assert!(frame.render.html.is_empty());
        assert!(!frame.render.segments.is_empty());
    }
}

#[test]
fn recovers_incomplete_html() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    for text in [
        "Before.\n\n$ x + y\n\nAfter.\n",
        "Before.\n\n```typ\nlet x = 1\n\nAfter.\n",
        "Before.\n\n#text(fill: red)[unclosed\n\nAfter.\n",
    ] {
        let (render, _state) = render(text);
        assert!(
            render.paged_fallback.is_none(),
            "fallback for {text:?}: {:?}",
            render.diagnostics
        );
        assert!(
            !render.frames.is_empty(),
            "no frames for {text:?}: {:?}",
            render.diagnostics
        );
    }
}

#[test]
fn framed_items_follow_the_pane_width() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_items_width");
    let text = "#rect(width: 10pt, height: 10pt)\n";
    state.insert_source(&id, text.to_string());

    let _ = state.resize(&id, Some(420.0), None);
    let first = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let first_frame = first
        .frames
        .iter()
        .find(|frame| frame.render.kind == HtmlItemKind::Frame)
        .expect("no frame at 420");
    assert!(first_frame.render.html.contains("viewBox=\"0 0 420"));

    let _ = state.resize(&id, Some(520.0), None);
    let second = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let second_frame = second
        .frames
        .iter()
        .find(|frame| frame.render.kind == HtmlItemKind::Frame)
        .expect("no frame at 520");
    assert!(second_frame.render.html.contains("viewBox=\"0 0 520"));
}

#[test]
fn ordered_list_items_keep_their_numbers() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "+ one\n+ two\n";
    let (render, _state) = render(text);
    assert_eq!(render.frames.len(), 2);
    let first = &render.frames[0].render.html;
    assert!(
        first.contains("<ol class=\"tb-html-list\" start=\"1\""),
        "{first}"
    );
    assert!(first.contains(">1.</span>"), "{first}");
    let second = &render.frames[1].render.html;
    assert!(
        second.contains("<ol class=\"tb-html-list\" start=\"2\""),
        "{second}"
    );
    assert!(second.contains(">2.</span>"), "{second}");
}

#[test]
fn footnotes_fall_back_to_paged() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Text #footnote[Note text] after.\n\nSecond paragraph.\n";
    let (render, _state) = render(text);
    assert!(render.paged_fallback.is_some());
    assert!(render.frames.is_empty());
}

#[test]
fn table_is_one_item() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "#table(columns: 2, [a], [b], [1], [2])\n";
    let (render, _state) = render(text);
    assert_eq!(render.frames.len(), 1);
    assert!(render.frames[0].render.html.contains("<table"));
    assert!(render.frames[0].range.end >= 36);
}

#[test]
fn embedded_page_gets_an_item() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let target = state.create_source_id("typbase/src/target.typ", String::from("test"));
    state.insert_source(&target, String::from("= Linked target\n"));

    let id = harness::page(&mut state, "html_items_embed");
    let text = "= Embed source\n\nA paragraph.\n\n#typbase.embed(\"target\")\n";
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    for frame in &render.frames {
        eprintln!("range {:?} {}", frame.range, frame.render.html);
    }
    eprintln!(
        "paged: {:?} diagnostics: {:#?}",
        render.paged_fallback, render.diagnostics
    );
    assert!(render.frames.len() >= 3, "{:#?}", render.frames);
}

#[test]
fn generated_list_items_stay_together() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_for_loop_list");
    let text = "Before.\n\n#for i in range(3) [\n  - item #i\n]\n\nAfter.\n\nSecond after.\n";
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    assert_eq!(render.frames.len(), 4, "{:#?}", render.frames);
    assert_eq!(render.frames[1].range, 9..43);
    assert_eq!(render.frames[1].render.html.matches("<li>").count(), 3);
    assert_eq!(render.frames[2].range, 45..51);
    assert_eq!(render.frames[3].range, 53..66);
}

#[test]
fn generated_paragraphs_do_not_steal_following_blocks() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_for_loop_pars");
    let text = "Before.\n\n#for i in range(2) [\n  Paragraph #i.\n]\n\nAfter.\n";
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    assert_eq!(render.frames.len(), 3, "{:#?}", render.frames);
    assert_eq!(render.frames[1].range, 9..47);
    assert_eq!(render.frames[2].range, 49..55);
    assert!(render.frames[2].render.html.contains("After"));
}

#[test]
fn display_siblings_of_one_source_line_form_one_item() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    // display equation with text on both sides compiles to three block
    // siblings sharing one source line. they must render together.
    let text = "a $ sum $ b\n";
    let (render, _state) = render(text);

    assert_eq!(render.frames.len(), 1, "{:#?}", render.frames);
    let frame = &render.frames[0];
    assert_eq!(frame.range, 0..11);
    assert!(frame.render.html.contains(">a</span>"));
    assert!(frame.render.html.contains("tb-math"));
    assert!(!frame.render.html.contains("<math"));
    assert!(frame.render.html.contains(">b</span>"));
}

#[test]
fn split_lines_keeps_one_item_per_source_line() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "First line.\nSecond line.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_split_lines");
    state.insert_source(&id, text.to_string());

    let render = crate::renderer::html::items::chunk_by_html_items_with_layout(
        &id,
        text,
        "",
        None,
        false,
        None,
        crate::source::SynthLayout::Blocks,
        &mut state,
    );

    assert_eq!(render.frames.len(), 2, "{:#?}", render.frames);
    assert_eq!(render.frames[0].range, 0..11);
    assert_eq!(render.frames[1].range, 12..24);
}

#[test]
fn heading_weight_survives_the_host_reset() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    // without app heading show rule, Typst's own heading weight applies.
    // host CSS resets h1-h6 to inherit, so the run has the weight.
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_heading_weight");
    state.set_document_style(&id, false);
    let text = "= Heading\n\nBody text.\n";
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let heading = render
        .frames
        .iter()
        .find(|frame| frame.render.html.contains("<h"))
        .expect("heading frame");
    assert!(
        heading.render.html.contains("font-weight: 700"),
        "{}",
        heading.render.html
    );
}

#[test]
fn code_text_maps_to_offsets_inside_the_block() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "```typ\nlet x = 1 + 2\n```\n";
    let (render, _state) = render(text);
    let code = &render.frames[0];

    assert!(code.render.segments.iter().all(|segment| segment.exact));
    assert_eq!(code.render.segments.first().unwrap().range, 7..12);
    assert_eq!(code.render.segments.last().unwrap().range, 19..20);
}

#[test]
fn math_tokens_carry_their_own_source_ranges() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Inline $x + y$ here.\n";
    let (render, _state) = render(text);
    let ranges = render.frames[0]
        .render
        .segments
        .iter()
        .map(|segment| segment.range.clone())
        .collect::<Vec<_>>();

    assert!(ranges.contains(&(8..9)), "{ranges:?}");
    assert!(ranges.contains(&(10..11)), "{ranges:?}");
    assert!(ranges.contains(&(12..13)), "{ranges:?}");
}

#[test]
fn document_html_frames_unsupported_blocks() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_frame_export");
    let text = "Before.\n\n#rect(width: 20pt, height: 10pt, fill: red)\n\nAfter.\n";
    state.insert_source(&id, text.to_string());

    let result = crate::source::sync_source_state_with_layout(
        &id,
        text,
        "",
        crate::source::RenderTarget::Html,
        crate::source::SynthLayout::Source,
        &mut state,
    );
    let mut ctx = state.render_context(&id).unwrap();
    let (document, diagnostics) =
        crate::renderer::html::document::render_html_ctx(&mut ctx, &result.blocks, true);
    let html = document.expect("framed document did not produce HTML");

    assert!(html.contains("<svg"), "{html}");
    assert!(html.contains("Before."), "{html}");
    assert!(html.contains("After."), "{html}");
    assert!(
        !diagnostics.iter().any(|diagnostic| {
            diagnostic
                .message
                .contains("was ignored during HTML export")
        }),
        "{diagnostics:#?}"
    );
}

#[test]
fn rendered_html_emits_heading_and_label_anchor_ids() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_anchor_ids");
    let text =
        "= Intro\n\n= Intro\n\n$x$ <plot>\n\n= Custom <custom>\n\nSee #link(<custom>)[it].\n";
    state.insert_source(&id, text.to_string());

    let result = crate::source::sync_source_state_with_layout(
        &id,
        text,
        "",
        crate::source::RenderTarget::Html,
        crate::source::SynthLayout::Source,
        &mut state,
    );
    let mut ctx = state.render_context(&id).unwrap();
    let (document, diagnostics) =
        crate::renderer::html::document::render_html_ctx(&mut ctx, &result.blocks, false);
    let html = document.expect("document did not produce HTML");
    assert!(diagnostics.is_empty(), "{diagnostics:#?}");
    for id in ["intro", "intro-2", "plot", "custom"] {
        let needle = format!("id=\"{id}\"");
        assert!(
            html.contains(&needle),
            "anchor {id} missing from rendered document: {html}"
        );
        assert_eq!(
            html.matches(&needle).count(),
            1,
            "anchor {id} appears more than once: {html}"
        );
    }
}

#[test]
fn unknown_math_identifier_keeps_the_equation() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Before.\n\n$ notdefined + 1 $\n\nAfter.\n";
    let (render, _state) = render(text);
    let math = render
        .frames
        .iter()
        .find(|frame| frame.render.html.contains("tb-math"))
        .expect("math block was removed");

    assert!(!math.render.html.contains("<math"), "{}", math.render.html);
    assert!(
        math.render.html.contains("data-tb-error"),
        "{}",
        math.render.html
    );
    assert!(
        render
            .diagnostics
            .iter()
            .any(|diagnostic| diagnostic.message.contains("unknown variable")),
        "{:#?}",
        render.diagnostics
    );
}

#[test]
fn styled_inline_math_stays_inline_html() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "+ é $overline(x)$ z\n";
    let (result, _state) = render(text);

    assert!(result.paged_fallback.is_none(), "{:#?}", result.diagnostics);
    assert_eq!(result.frames.len(), 1, "{:#?}", result.frames);
    assert!(result.fallbacks.is_empty(), "{:#?}", result.fallbacks);
    assert_eq!(result.frames[0].render.kind, HtmlItemKind::Html);

    let html = &result.frames[0].render.html;
    assert!(html.contains("<ol"), "{html}");
    assert!(html.contains("é"), "{html}");
    assert!(html.contains(">z</span>"), "{html}");
    assert!(html.contains("tb-math-html"), "{html}");
    assert!(!html.contains("<svg"), "styled math was framed: {html}");
    assert!(html.contains("vertical-align: -"), "{html}");

    let tall_text = "plain $P(x) = 1 - P(overline(S))$ end";
    let (tall_render, _state) = render(tall_text);
    let tall_html = &tall_render.frames[0].render.html;
    assert!(tall_html.contains("tb-math-html"), "{tall_html}");
    assert!(tall_html.contains("tb-math-rule"), "{tall_html}");
    assert!(tall_html.contains("vertical-align: -"), "{tall_html}");

    let tooltip = tall_render
        .tooltips
        .iter()
        .find(|tooltip| tooltip.kind == HtmlTooltipKind::Html)
        .expect("inline equation has no HTML tooltip");
    let tooltip_html = tooltip.html.as_ref().expect("HTML tooltip has no markup");
    assert!(tooltip_html.contains("tb-math"), "{tooltip_html}");
    assert!(tooltip_html.contains("tb-math-rule"), "{tooltip_html}");
}

#[test]
fn framed_math_tooltip_follows_the_caret() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "$ overline(x) $\n\n$ overline(y) $\n";
    let equation = "$ overline(y) $";
    let start = text.rfind(equation).unwrap();
    let range = start..start + equation.len();

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_items_framed_tooltip");
    state.insert_source(&id, text.to_string());

    let render = chunk_by_html_items(&id, text, "", Some(start + 2), true, None, &mut state);
    assert_eq!(render.tooltips.len(), 1, "{:#?}", render.tooltips);
    assert_eq!(render.tooltips[0].range, range);
    assert_eq!(render.tooltips[0].kind, HtmlTooltipKind::Html);

    let outside = chunk_by_html_items(&id, text, "", Some(16), true, None, &mut state);
    assert!(outside.tooltips.is_empty(), "{:#?}", outside.tooltips);
}

#[test]
fn block_math_uses_equation_alignment() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    for (alignment, expected) in [
        ("left", "margin-right: auto"),
        ("center", "margin-left: auto"),
        ("right", "margin-left: auto"),
    ] {
        let text = format!(
            "#show math.equation.where(block: true): set align({alignment})\n\n$ overline(x) $\n"
        );
        let (render, _state) = render(&text);
        let math = render
            .frames
            .iter()
            .find(|frame| frame.render.html.contains("class=\"tb-math\""))
            .unwrap_or_else(|| panic!("{alignment}: block math missing: {:#?}", render.frames));

        assert!(
            math.render.html.contains(expected),
            "{alignment}: expected {expected}: {}",
            math.render.html,
        );
    }

    let (render, _state) = render("$ overline(x) $\n");
    let math = render
        .frames
        .iter()
        .find(|frame| frame.render.html.contains("class=\"tb-math\""))
        .expect("default block math missing");
    assert!(
        math.render.html.contains("margin-left: auto")
            && math.render.html.contains("margin-right: auto"),
        "default block equation should remain centered: {}",
        math.render.html,
    );
}

#[test]
fn html_sync_primes_the_html_synth_cache() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Hello.\n\n$ overline(x) $\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_sync_prime");
    state.insert_source(&id, text.to_string());

    assert!(state.sync_source(&id, text, "", Some(true), Some(false)));

    let synced = state
        .get_source_context(&id)
        .last_sync
        .as_ref()
        .expect("html sync did not populate the cache");
    assert!(synced.host_blocks, "html sync must include host wrappers");
    assert!(
        synced.prelude.contains("// typbase-html-width:"),
        "html sync must include the pane width"
    );

    let builds = state.get_source_context(&id).sync_builds.get();
    let render = chunk_by_html_items(&id, text, "", None, true, None, &mut state);
    assert_eq!(
        state.get_source_context(&id).sync_builds.get(),
        builds,
        "the html render rebuilt the synth the transaction primed"
    );
    assert!(render.paged_fallback.is_none(), "{:#?}", render.diagnostics);
    assert!(
        render
            .frames
            .iter()
            .any(|frame| frame.render.html.contains("tb-math-html"))
    );
}

#[test]
fn block_styled_emphasis_splits_into_two_items() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "_M_\n\n_SPHINX OF BLACK QUARTZ JUDGE MY VOW_\n";
    let (render, _state) = render(text);

    assert_eq!(render.frames.len(), 2, "{:#?}", render.frames);
    assert!(render.frames[0].render.html.contains("M"));
    assert!(render.frames[1].render.html.contains("SPHINX"));
}

#[test]
fn host_block_keeps_fallback_frames() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_host_frame");
    state.insert_source(&id, "#rect(width: 10pt, height: 10pt)\n".to_string());
    let _ = state.resize(&id, Some(420.0), None);

    let render = crate::renderer::html::items::chunk_by_html_items_with_layout(
        &id,
        "#rect(width: 10pt, height: 10pt)\n",
        "",
        None,
        false,
        None,
        crate::source::SynthLayout::Blocks,
        &mut state,
    );

    assert_eq!(render.frames.len(), 1, "{:#?}", render.frames);
    assert_eq!(render.frames[0].render.kind, HtmlItemKind::Frame);
    assert!(!render.frames[0].render.html.contains("data-tb-host"));
    assert!(
        render.frames[0]
            .render
            .html
            .contains("viewBox=\"0 0 420.5 11\""),
        "{}",
        render.frames[0].render.html
    );
}

/// definition used by an unsupported construct must stay outside the fallback
/// frame. wrapping it in `#block` would scope it and leave later uses
/// resolving the math symbol.
#[test]
fn structural_definition_stays_outside_fallback() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = r#"#let marker(x) = [CUSTOM]

$ #curve(stroke: 1pt + red, curve.move((0pt, 0pt)), curve.line((10pt, 10pt))) $

$ marker(x) $
"#;
    let first = text.find("$ #curve").expect("first equation");
    let second = text.find("$ marker(x)").expect("second equation");
    let (render, _state) = render(text);

    assert!(render.paged_fallback.is_none(), "{:?}", render.diagnostics);

    let first_frame = render
        .frames
        .iter()
        .find(|frame| frame.range.start <= first && frame.range.end > first)
        .expect("first equation frame");
    assert_eq!(first_frame.range.start, first, "{:#?}", render.frames);
    assert!(
        first_frame.render.html.contains("<svg"),
        "{}",
        first_frame.render.html
    );
    assert!(!first_frame.render.html.contains("<math"));

    let second_frame = render
        .frames
        .iter()
        .find(|frame| frame.range.start <= second && frame.range.end > second)
        .expect("second equation frame");
    assert_eq!(second_frame.render.kind, HtmlItemKind::Html);
    assert!(
        second_frame.render.html.contains(">C</span>")
            && second_frame.render.html.contains(">M</span>"),
        "the later equation did not see the definition:\n{}",
        second_frame.render.html
    );
    assert!(
        second_frame.render.html.contains("tb-math"),
        "{}",
        second_frame.render.html
    );
    assert!(!second_frame.render.html.contains("<math"));
}

/// document HTML attributes a warning in a definition to the next content
/// block, so the definition keeps its scope and the page keeps its output.
#[test]
fn document_html_does_not_frame_structural_blocks() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = r#"#let smash(body, side: center) = math.display(
  box(width: 0pt, align(
    side.inv(),
    box(width: float.inf * 1pt, $ script(body) $))
  )
)

$ integral_smash(a+b)^smash(x+y) $

$ integral_smash(c+d)^smash(u+v) $
"#;
    let mut state = harness::state();
    let id = harness::page(&mut state, "document_structural_fallback");
    let result = crate::source::sync_source_state_with_layout(
        &id,
        text,
        "",
        crate::source::RenderTarget::Html,
        crate::source::SynthLayout::Source,
        &mut state,
    );
    let mut ctx = state.render_context(&id).unwrap();
    let (document, diagnostics) =
        crate::renderer::html::document::render_html_ctx(&mut ctx, &result.blocks, true);
    let html = document.expect("framed document did not produce HTML");

    assert!(html.contains("<svg"), "{html}");
    assert!(
        !html.contains('\u{2A33}'),
        "the custom smash did not shadow the math symbol:\n{html}"
    );
    assert!(
        !diagnostics.iter().any(|diagnostic| {
            diagnostic
                .message
                .contains("was ignored during HTML export")
        }),
        "{diagnostics:#?}"
    );
}

#[test]
fn block_targets_never_frame_structural_blocks() {
    let blocks = vec![
        crate::renderer::html::items::BlockRange {
            range: 0..10,
            structural: true,
        },
        crate::renderer::html::items::BlockRange {
            range: 11..20,
            structural: false,
        },
    ];

    let targets = crate::renderer::html::items::block_targets(&[2..5], &blocks, &[]);
    assert_eq!(targets.ranges, vec![11..20]);
    assert!(!targets.unframeable);

    let targets = crate::renderer::html::items::block_targets(&[2..5], &blocks[..1], &[]);
    assert!(targets.ranges.is_empty());
    assert!(targets.unframeable);
}

#[test]
fn editor_math_uses_positioned_html() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Before $x^2 + y_1$ after.\n\n$ frac(1, 2) $\n";
    let (render, _state) = render(text);

    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(html.contains("class=\"tb-math\""), "{html}");
    assert!(html.contains("tb-math-html"), "{html}");
    assert!(!html.contains("<math"), "editor emitted MathML: {html}");
    assert!(!html.contains("tb-math-mathml"), "{html}");
    assert!(html.contains("tb-math-inline"), "{html}");
    assert!(html.contains("tb-math-piece"), "{html}");
    assert!(html.contains("tb-math-g"), "{html}");
    assert!(html.contains("tb-math-path"), "{html}");
    assert!(html.contains("data-tb-seg"), "{html}");
    assert!(html.contains("data-tb-from"), "{html}");
    assert!(html.contains("tb-math-rule"), "{html}");
    assert!(
        render
            .tooltips
            .iter()
            .any(|tooltip| tooltip.kind == HtmlTooltipKind::Html),
        "positioned math did not produce an HTML tooltip: {:#?}",
        render.tooltips,
    );
}

#[test]
fn math_delimiter_assemblies_stack_vertically() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let (render, _state) = render("$ vec(1, 2, 3) $\n");
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(html.contains("tb-math-path"), "{html}");

    // The tall parentheses are glyph assemblies. Their pieces share the
    // equation span but must land at different heights.
    let mut tops = Vec::new();
    for chunk in html.split("<span ").skip(1) {
        if !chunk.contains("tb-math-path") || !chunk.contains("data-tb-from=\"2\"") {
            continue;
        }
        let Some(style) = chunk
            .split("style=\"")
            .nth(1)
            .and_then(|s| s.split('"').next())
        else {
            continue;
        };
        if let Some(top) = style
            .split("top: ")
            .nth(1)
            .and_then(|s| s.split("px").next())
            .and_then(|s| s.parse::<f64>().ok())
        {
            tops.push(top);
        }
    }
    tops.sort_by(f64::total_cmp);
    tops.dedup_by(|a, b| (*a - *b).abs() < 0.01);
    assert!(
        tops.len() >= 3,
        "delimiter pieces share one baseline: {tops:?}"
    );
}

#[test]
fn styled_math_stays_positioned_html() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    for source in [
        "$ underline(x) $\n",
        "$ overline(y) $\n",
        "$ cancel(x) $\n",
        "$ (a/b)/(c/d) $\n",
    ] {
        let (render, _state) = render(source);
        let html = render
            .frames
            .iter()
            .map(|frame| frame.render.html.as_str())
            .collect::<String>();
        assert!(
            html.contains("tb-math-html"),
            "{source:?} fell back to a frame: {html}"
        );
    }

    let (render, _state) = render("$ cancel(x) $\n");
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();
    assert!(html.contains("tb-math-group"), "{html}");
}

#[test]
fn inline_math_splits_at_typst_break_points() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let (render, _state) = render("Before $a_1 + a_2 = b_1 + b_2$ after.\n");
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(html.contains("tb-math-inline"), "{html}");
    assert!(!html.contains("tb-math-mathml"), "{html}");
    assert!(!html.contains("<math"), "{html}");
    assert!(html.matches("tb-math-piece").count() > 1, "{html}");
    assert!(html.contains("<wbr>"), "{html}");
    assert!(render.fallbacks.is_empty(), "{:#?}", render.fallbacks);
}

#[test]
fn editor_math_uses_alt_for_accessibility() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let (render, _state) =
        render("#math.equation(block: true, alt: \"one half\", $ frac(1, 2) $)\n");
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(html.contains("role=\"math\""), "{html}");
    assert!(html.contains("aria-label=\"one half\""), "{html}");
    assert!(html.contains("aria-hidden=\"true\""), "{html}");
    assert!(!html.contains("<math"), "{html}");
}

#[test]
fn semantic_document_uses_positioned_html_math_and_css() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "semantic_positioned_math");
    let text = "Before $a + b = c$ after.\n\n$ frac(1, 2) $\n\n$ cancel(x) $\n";
    let result = crate::source::sync_source_state_with_layout(
        &id,
        text,
        "",
        crate::source::RenderTarget::Html,
        crate::source::SynthLayout::Source,
        &mut state,
    );
    let mut ctx = state.render_context(&id).unwrap();
    let (document, diagnostics) =
        crate::renderer::html::document::render_html_ctx(&mut ctx, &result.blocks, true);
    let html = document.expect("math document did not produce HTML");

    assert!(html.contains("tb-math-inline"), "{html}");
    assert!(html.contains("tb-math-piece"), "{html}");
    assert!(html.contains("role=\"math\""), "{html}");
    assert!(html.contains(".tb-math-piece{"), "{html}");
    assert!(html.contains("tb-math-mathml"), "{html}");
    assert!(html.contains("<math"), "{html}");
    assert!(html.contains("aria-hidden=\"true\""), "{html}");
    assert!(html.contains(".tb-math-mathml{"), "{html}");
    assert!(
        !diagnostics.iter().any(|diagnostic| {
            diagnostic.message.contains("MathML") || diagnostic.message.contains("ignored")
        }),
        "{diagnostics:#?}"
    );
}

#[test]
fn numbered_block_math_lays_out_at_600px() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "block_math_width");
    let _ = state.resize(&id, Some(320.0), None);
    let text = "#set math.equation(numbering: \"(1)\")\n\n$ x = 1 \\\n  y = 2 $\n";
    state.insert_source(&id, text.to_string());
    let render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(
        html.contains("width: 600px"),
        "numbered block equation did not use the 600px layout width: {html}"
    );
}

#[test]
fn unencodable_inline_math_uses_svg_frame_without_mathml() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let (render, _state) = render("Before $#text(stroke: 1pt + red)[x]$ after.\n");
    assert!(render.paged_fallback.is_none(), "{:#?}", render.diagnostics);
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();

    assert!(html.contains("<svg"), "{html}");
    assert!(html.contains("Before") && html.contains("after"), "{html}");
    assert!(!html.contains("<math"), "{html}");
    assert!(
        !render
            .diagnostics
            .iter()
            .any(|diagnostic| diagnostic.message.contains("ignored")),
        "{:#?}",
        render.diagnostics
    );
}

#[test]
fn image_block_keeps_intrinsic_width_in_html_layout() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let source = state.create_file_id("/test.svg");
    state.insert_file(
        &source,
        br#"<svg xmlns="http://www.w3.org/2000/svg" width="152" height="152"><rect width="152" height="152" fill="red"/></svg>"#.to_vec(),
    );
    let id = harness::page(&mut state, "image_block");
    let text = "#image(\"/test.svg\")\n";
    state.insert_source(&id, text.to_string());
    let render = chunk_by_html_items_with_layout(
        &id,
        text,
        "",
        None,
        false,
        None,
        SynthLayout::Blocks,
        &mut state,
    );
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();
    assert!(render.diagnostics.is_empty(), "{:#?}", render.diagnostics);
    assert!(html.contains("<img"), "{html}");
    assert!(
        html.contains("<div style=\"width: 100%\"><img"),
        "image should sit in a block wrapper: {html}"
    );
    assert!(
        !html.contains("style=\"display: block; width: 100%\""),
        "image element was stretched by its block wrapper: {html}"
    );
}

#[test]
fn enum_numbering_renders_markers() {
    let text = concat!(
        "#set enum(numbering: \"(i)\")\n\n",
        "+ one\n",
        "+ two\n\n",
        "#set enum(numbering: n => super[#n])\n",
        "+ alpha\n",
        "+ beta\n\n",
        "#set enum(numbering: \"1.\")\n",
        "#enum(enum.item(5)[five], enum.item(7)[seven])\n",
    );
    let (render, _) = render(text);
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<Vec<_>>()
        .join("\n");

    assert!(html.contains(">(i)</span>"), "{html}");
    assert!(html.contains(">(ii)</span>"), "{html}");
    assert!(html.contains("<sup>"), "{html}");
    assert!(html.contains(">5.</span>"), "{html}");
    assert!(html.contains(">7.</span>"), "{html}");
    assert!(!html.contains("list-style-type: decimal"), "{html}");
}

#[test]
fn enum_nested_full_and_reversed_numbering() {
    let text = concat!(
        "#set enum(numbering: \"1.a)\", full: true)\n",
        "+ outer\n",
        "  + inner one\n",
        "  + inner two\n\n",
        "#set enum(numbering: \"(i)\", reversed: true)\n",
        "+ first\n",
        "+ second\n",
    );
    let (render, _) = render(text);
    let html = render
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<Vec<_>>()
        .join("\n");

    assert!(html.contains(">1)</span>"), "{html}");
    assert!(html.contains(">1.a)</span>"), "{html}");
    assert!(html.contains(">1.b)</span>"), "{html}");
    assert!(html.contains(">(ii)</span>"), "{html}");
    assert!(html.contains(">(i)</span>"), "{html}");
}
