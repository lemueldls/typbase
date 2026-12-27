//! The app stdlib's call shapes and rendered output.

use typst::layout::FrameItem;

use crate::{
    source::RenderTarget,
    tests::harness,
    theme::{Rgb, ThemeColors},
};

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

#[test]
fn page_link_keeps_anchor_in_rendered_url() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "page_link_anchor");
    let query = state.create_file_id("/typbase/query/pages/by-id/target.json");
    state.insert_file(&query, br#"{"title":"Target"}"#.to_vec());

    let text = "#typbase.page-link(\"target#intro\")[Go]\n";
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
    assert!(
        markup.contains("href=\"typbase://page/target#intro\""),
        "anchor missing from page link: {markup}"
    );
}

#[test]
fn query_percent_encodes_filter_values() {
    let mut state = harness::state();
    let id = harness::page(&mut state, "query_encoded_filter");
    let text = "#typbase.query(\"pages\", filter: \"by-tag/reading notes/a é\")\n";
    let _ = harness::compile(&mut state, &id, text);
    let requests = state.world.take_requests();

    assert!(
        requests.iter().any(|request| {
            match request {
                crate::world::TypstRequest::File(path) => {
                    path.to_string_lossy()
                        == "/typbase/query/pages/by-tag/reading%20notes%2Fa%20%C3%A9.json"
                }
                _ => false,
            }
        }),
        "encoded query request missing: {requests:?}",
    );
}

#[test]
fn page_import_requests_source_by_path() {
    let mut state = harness::state();
    let id = harness::page(&mut state, "import_source");
    let text = "#import \"/pages/lib.typ\": value\n#import \"other.typ\": other\n";
    let _ = harness::compile(&mut state, &id, text);
    let requests = state.world.take_requests();

    for expected in ["/pages/lib.typ", "/pages/other.typ"] {
        assert!(
            requests.iter().any(|request| {
                match request {
                    crate::world::TypstRequest::Source(path) => path.to_string_lossy() == expected,
                    _ => false,
                }
            }),
            "missing source request {expected}: {requests:?}",
        );
    }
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

fn warning_theme() -> ThemeColors {
    let base = Rgb::new(10, 20, 30);
    ThemeColors::new(
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        Rgb::new(1, 2, 3),
        Rgb::new(4, 5, 6),
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
        base,
    )
}

/// Paged callout colors come from the space theme, and the generated prelude
/// imports the themed stdlib module and takes `theme` from it.
#[test]
fn callout_paged_colors_follow_the_theme() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "callout_theme");
    let theme = warning_theme();
    state.set_theme(&id, theme);

    let prelude = state.prelude(&id, RenderTarget::Svg);
    let defaults = crate::source::SpaceContext::new();
    let fonts = crate::prelude::FontFamilies::resolve(
        &defaults.font,
        defaults.math_font.as_deref(),
        defaults.code_font.as_deref(),
    );
    assert!(
        prelude.contains(&format!(
            "#import \"/{}\" as typbase",
            crate::prelude::typbase_lib_path(&theme, &fonts)
        )),
        "prelude did not import the styled library: {prelude}",
    );
    assert!(
        prelude.contains("#import typbase: palette as theme, fonts"),
        "prelude did not take theme and fonts from the library: {prelude}",
    );

    let render = harness::compile(
        &mut state,
        &id,
        concat!(
            "#assert(theme.warning == typbase.palette.warning)\n",
            "#assert(fonts.text == typbase.fonts.text)\n",
            "#typbase.callout(kind: \"warning\", title: \"Careful\")[Body]\n",
        ),
    );
    assert!(
        render.diagnostics.is_empty(),
        "unexpected diagnostics: {:#?}",
        render.diagnostics,
    );
    let title_fill = render
        .chunks
        .iter()
        .flat_map(|chunk| &chunk.items)
        .find_map(|item| {
            match &item.item {
                FrameItem::Text(text) if text.text.contains("Careful") => {
                    Some(text.fill.unwrap_solid().to_hex())
                }
                _ => None,
            }
        })
        .expect("callout title text missing");
    assert_eq!(
        title_fill.as_str(),
        "#010203",
        "callout title did not use the theme warning color",
    );
}

/// Font settings live in the stdlib module, optional math/code families fall
/// back to the text family, and changing a font selects a new module file.
#[test]
fn fonts_follow_settings_and_fall_back_to_text() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let mut state = harness::state();
    let id = harness::page(&mut state, "fonts_theme");
    let before = state.prelude(&id, RenderTarget::Svg);

    let initial = harness::compile(
        &mut state,
        &id,
        concat!(
            "#assert(fonts.text == \"Iosevka Concrete Text\")\n",
            "#assert(fonts.math == \"Concrete Math\")\n",
            "#assert(fonts.code == \"Iosevka Concrete Code\")\n",
            "OK\n",
        ),
    );
    assert!(initial.diagnostics.is_empty(), "{:#?}", initial.diagnostics);

    state.set_font(&id, String::from("Iosevka Concrete Code"));
    state.set_math_font(&id, None);
    state.set_code_font(&id, None);
    let after = state.prelude(&id, RenderTarget::Svg);
    assert_ne!(before, after, "font changes kept the old prelude");

    let updated = harness::compile(
        &mut state,
        &id,
        concat!(
            "#assert(fonts.text == \"Iosevka Concrete Code\")\n",
            "#assert(fonts.math == fonts.text)\n",
            "#assert(fonts.code == fonts.text)\n",
            "#assert(typbase.fonts.math == fonts.math)\n",
            "OK\n",
        ),
    );
    assert!(updated.diagnostics.is_empty(), "{:#?}", updated.diagnostics);
}
