//! The app stdlib's call shapes and rendered output.

use typst::layout::FrameItem;

use crate::tests::harness;

/// A page link takes its text as a trailing content block or named body, falling back to the target page's title when neither is given.
#[test]
fn page_link_accepts_a_trailing_body() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "page_link_body");
    let query = state.create_file_id("/typbase/query/pages/by-id/target.json");
    state.insert_file(&query, br#"{"title":"Target"}"#.to_vec());

    let render = harness::compile(
        &mut state,
        &id,
        concat!(
            "#typbase.page-link(\"target\")[Intro]\n\n",
            "#typbase.page-link(\"target\")\n\n",
            "#typbase.page-link(\"target\", body: [Named])\n",
        ),
    );

    assert!(
        render.diagnostics.is_empty(),
        "unexpected diagnostics: {:#?}",
        render.diagnostics,
    );

    let text = render
        .chunks
        .iter()
        .flat_map(|chunk| &chunk.items)
        .filter_map(|item| {
            match &item.item {
                FrameItem::Text(text) => Some(text.text.as_str()),
                _ => None,
            }
        })
        .collect::<String>();

    assert!(text.contains("Intro"), "trailing body missing: {text:?}");
    assert!(text.contains("Named"), "named body missing: {text:?}");
    assert!(text.contains("Target"), "title fallback missing: {text:?}");
}

/// A callout renders as a paged block and as an Obsidian-compatible HTML aside.
#[test]
fn callout_renders_in_paged_and_html_targets() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = concat!(
        "#typbase.callout(kind: \"warning\", title: \"Careful\")[Check *this*.]\n\n",
        "#typbase.callout(kind: \"custom\")[Custom.]\n",
    );
    let mut state = harness::state();
    state.set_inputs(None, None, "test".into(), "paged".into());
    let id = harness::page(&mut state, "callout_paged");
    let render = harness::compile(&mut state, &id, text);
    assert!(
        render.diagnostics.is_empty(),
        "unexpected diagnostics: {:#?}",
        render.diagnostics,
    );
    let paged = render
        .chunks
        .iter()
        .flat_map(|chunk| &chunk.items)
        .filter_map(|item| {
            match &item.item {
                FrameItem::Text(text) => Some(text.text.as_str()),
                _ => None,
            }
        })
        .collect::<String>();
    assert!(
        paged.contains("Careful"),
        "callout title missing: {paged:?}"
    );
    assert!(paged.contains("Check"), "callout body missing: {paged:?}");
    assert!(
        paged.contains("Custom"),
        "unknown callout kind missing: {paged:?}"
    );

    let mut state = harness::state();
    state.set_inputs(None, None, "test".into(), "html".into());
    let id = harness::page(&mut state, "callout_html");
    state.insert_source(&id, text.to_string());
    let html = crate::renderer::html::items::chunk_by_html_items(
        &id, text, "", None, false, None, &mut state,
    );
    let markup = html
        .frames
        .iter()
        .map(|frame| frame.render.html.as_str())
        .collect::<String>();
    assert!(html.diagnostics.is_empty(), "{:#?}", html.diagnostics);
    assert!(markup.contains("<aside"), "callout aside missing: {markup}");
    assert!(
        markup.contains("class=\"callout callout-warning\""),
        "callout class missing: {markup}",
    );
    assert!(
        markup.contains("data-callout=\"warning\""),
        "callout data attribute missing: {markup}",
    );
    assert!(
        markup.contains("callout-title"),
        "callout title missing: {markup}"
    );
    assert!(
        markup.contains("callout-custom"),
        "unknown callout class missing: {markup}",
    );
}
