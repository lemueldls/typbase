//! Resolved text paint mapped back to raw source ranges.

use crate::{renderer::html::items::chunk_by_html_items, source::SourceStyleSpan, tests::harness};

fn utf16_range(source: &str, needle: &str) -> (usize, usize) {
    let start = source.find(needle).expect("needle in source");
    let end = start + needle.len();
    let from = source[..start].encode_utf16().count();
    let to = source[..end].encode_utf16().count();
    (from, to)
}

fn covering<'a>(
    spans: &'a [SourceStyleSpan],
    source: &str,
    needle: &str,
) -> Vec<&'a SourceStyleSpan> {
    let (from, to) = utf16_range(source, needle);
    spans
        .iter()
        .filter(|span| span.from < to && span.to > from)
        .collect()
}

fn assert_covered_by(
    spans: &[SourceStyleSpan],
    source: &str,
    needle: &str,
    check: impl Fn(&SourceStyleSpan) -> bool,
) {
    let (from, to) = utf16_range(source, needle);
    let hits = covering(spans, source, needle);
    assert!(
        hits.iter()
            .any(|span| span.from <= from && span.to >= to && check(span)),
        "{needle:?} not covered by expected style: {spans:#?}"
    );
}

#[test]
fn html_source_styles_follow_resolved_rules() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source = "#show heading: set text(fill: rgb(18, 52, 86), weight: \"bold\")\n= Heading\n\nPlain body.\n\n*Bold* and _Italic_.\n\n#text(fill: rgb(0, 128, 0), style: \"italic\")[Styled]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html-source-styles");
    state.insert_source(&id, source.to_string());

    let render = chunk_by_html_items(&id, source, "", None, false, None, &mut state);

    assert_covered_by(&render.source_styles, source, "Heading", |span| {
        span.color.as_deref() == Some("#123456") && span.weight == Some(700)
    });
    assert!(
        covering(&render.source_styles, source, "Plain body.").is_empty(),
        "default body text should stay unstyled: {:#?}",
        render.source_styles
    );
    assert_covered_by(&render.source_styles, source, "Bold", |span| {
        span.weight == Some(700)
    });
    assert_covered_by(&render.source_styles, source, "Italic", |span| {
        span.italic == Some(true)
    });
    assert_covered_by(&render.source_styles, source, "Styled", |span| {
        span.color.as_deref() == Some("#008000") && span.italic == Some(true)
    });
}

#[test]
fn html_source_styles_keep_document_wide_default() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source = "#set text(fill: rgb(18, 52, 86))\nBody only.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html-source-wide-default");
    state.insert_source(&id, source.to_string());

    let render = chunk_by_html_items(&id, source, "", None, false, None, &mut state);

    assert_covered_by(&render.source_styles, source, "Body only.", |span| {
        span.color.as_deref() == Some("#123456")
    });
}

#[test]
fn paged_source_styles_follow_resolved_rules() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source = "#show heading: set text(fill: rgb(18, 52, 86), weight: \"bold\")\n= Heading\n\nPlain body.\n\n*Bold* and _Italic_.\n\n#text(fill: rgb(0, 128, 0), style: \"italic\")[Styled]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "paged-source-styles");
    let render = harness::compile(&mut state, &id, source);

    assert_covered_by(&render.source_styles, source, "Heading", |span| {
        span.color.as_deref() == Some("#123456") && span.weight == Some(700)
    });
    assert!(
        covering(&render.source_styles, source, "Plain body.").is_empty(),
        "default body text should stay unstyled: {:#?}",
        render.source_styles
    );
    assert_covered_by(&render.source_styles, source, "Bold", |span| {
        span.weight == Some(700)
    });
    assert_covered_by(&render.source_styles, source, "Italic", |span| {
        span.italic == Some(true)
    });
    assert_covered_by(&render.source_styles, source, "Styled", |span| {
        span.color.as_deref() == Some("#008000") && span.italic == Some(true)
    });
}

#[test]
fn source_styles_blend_low_contrast_fills_against_surface() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    // Default theme surface is #f9f9f8. A fill matched to another background
    // must stay readable when painted onto the source editor.
    let source = "#text(fill: rgb(249, 249, 248), style: \"italic\")[Hidden]\n";
    let check = |spans: &[SourceStyleSpan]| {
        assert_covered_by(spans, source, "Hidden", |span| {
            span.color
                .as_deref()
                .is_some_and(|color| color != "#f9f9f8")
                && span.italic == Some(true)
        });
    };

    let mut state = harness::state();
    let id = harness::page(&mut state, "html-source-contrast");
    state.insert_source(&id, source.to_string());
    let html = chunk_by_html_items(&id, source, "", None, false, None, &mut state);
    check(&html.source_styles);

    let mut state = harness::state();
    let id = harness::page(&mut state, "paged-source-contrast");
    let paged = harness::compile(&mut state, &id, source);
    check(&paged.source_styles);
}
