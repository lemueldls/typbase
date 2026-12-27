//! IDE consistency: autocomplete, hover, and jump read pristine synth even
//! after error recovery. Recovery must not mark up the shared synth file,
//! or property access (`integral.triple`) and hover break until the next clean sync.

use crate::{
    bindings::TypstJump,
    tests::{fixtures, harness},
};

/// page with one undefined math ident (recovery marks it red) and two
/// completion targets after it: a plain math ident and a property access.
fn recovered_page() -> fixtures::Fixture {
    fixtures::get("broken", "recovered_page")
}

fn utf16_offset(text: &str, byte_offset: usize) -> usize {
    text[..byte_offset].chars().map(char::len_utf16).sum()
}

/// completes a prefix and asserts the label and `from` offset CodeMirror uses
/// to filter the option list. `expected_from` is the byte offset the
/// replacement starts at: start of a plain ident, or start of the field part
/// for property access.
fn assert_completion(
    state: &mut crate::state::TypstState,
    id: &crate::bindings::TypstFileId,
    text: &str,
    prefix: &str,
    expected_from: usize,
    label: &str,
) {
    let start = text.find(prefix).expect("prefix missing from fixture");
    let cursor = utf16_offset(text, start + prefix.len());
    let expected_from = utf16_offset(text, expected_from);

    let result = state
        .autocomplete_at(id, cursor, true)
        .expect("autocomplete returned nothing after recovery");

    let labels = result
        .completions
        .iter()
        .map(|completion| completion.label.clone())
        .collect::<Vec<_>>();

    assert!(
        labels.iter().any(|candidate| candidate == label),
        "missing `{label}` for `{prefix}`: {labels:?}",
    );
    assert_eq!(
        result.offset, expected_from,
        "completion start offset for `{prefix}`",
    );
}

#[test]
fn clean_math_field_completion_works() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "$ qu + integral.triple $";
    let mut state = harness::state();
    let id = harness::page(&mut state, "ide_autocomplete_clean");
    let _ = harness::compile(&mut state, &id, text);

    let integral = text.find("integral").unwrap();
    let field = integral + "integral.".len();

    assert_completion(
        &mut state,
        &id,
        text,
        "qu",
        text.find("qu").unwrap(),
        "quad",
    );
    assert_completion(&mut state, &id, text, "integral.", field, "triple");
    assert_completion(&mut state, &id, text, "integral.tri", field, "triple");
}

#[test]
fn autocomplete_survives_recovered_render() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let page = recovered_page();
    let text = &page.source;

    let mut state = harness::state();
    let id = harness::page(&mut state, &page.name);
    let render = harness::compile(&mut state, &id, text);

    assert!(render.document.is_some());
    assert!(
        render
            .diagnostics
            .iter()
            .any(|diagnostic| diagnostic.message.contains("unknown variable")),
        "fixture did not trigger the marking pass: {:#?}",
        render.diagnostics,
    );

    let integral = text.find("integral").unwrap();
    let field = integral + "integral.".len();

    assert_completion(
        &mut state,
        &id,
        text,
        "qu",
        text.find("qu").unwrap(),
        "quad",
    );
    assert_completion(&mut state, &id, text, "integral.", field, "triple");
    assert_completion(&mut state, &id, text, "integral.tri", field, "triple");
}

/// completion query reads synth source, otherwise rebuilt only as render side
/// effect. write mode renders in a microtask, so its queries are current.
/// split and source mode render on debounce. CodeMirror activation delay is
/// shorter, so a query can answer the previous keystroke. editor syncs sources
/// without rendering. this covers that.
#[test]
fn autocomplete_follows_a_synced_keystroke() {
    let before = "Before.\n\n#let alpha = 1\n\n#";
    let after = "Before.\n\n#let alto = 1\n\n#";

    let mut state = harness::state();
    let id = harness::page(&mut state, "ide_source_sync");

    // render leaves engine with `before`.
    let render = harness::compile(&mut state, &id, before);
    assert!(render.document.is_some());

    let labels_at = |state: &mut crate::state::TypstState, text: &str| {
        let cursor = utf16_offset(text, text.len());
        state
            .autocomplete_at(&id, cursor, true)
            .map(|result| {
                result
                    .completions
                    .iter()
                    .map(|completion| completion.label.clone())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default()
    };

    let labels = labels_at(&mut state, before);
    assert!(
        labels.iter().any(|label| label == "alpha"),
        "the rendered text should complete its own binding: {labels:?}",
    );

    // keystroke with no render since. engine document still describes
    // `before`, so this is the case that answered for old text.
    crate::source::sync_source_state(&id, after, "", crate::source::RenderTarget::Svg, &mut state);

    let labels = labels_at(&mut state, after);
    assert!(
        labels.iter().any(|label| label == "alto"),
        "the synced text did not complete its own binding: {labels:?}",
    );
    assert!(
        !labels.iter().any(|label| label == "alpha"),
        "the query answered from the text before the keystroke: {labels:?}",
    );
}

/// syncing builds sources only. render discovers missing package or file, and
/// request protocol belongs to render, so a sync asking for them would resolve
/// them on every keystroke.
#[test]
fn syncing_sources_requests_nothing() {
    let mut state = harness::state();
    let id = harness::page(&mut state, "source_sync_requests");
    let source = "#import \"@preview/absent:0.1.0\": x\n\n#let f = 1\n";

    crate::source::sync_source_state(
        &id,
        source,
        "",
        crate::source::RenderTarget::Svg,
        &mut state,
    );

    assert!(
        state.world.take_requests().is_empty(),
        "the sync asked for sources the render has not reached yet",
    );
}

/// field completion traces the expression, and a trace is a recompile of note
/// source rather than a lookup in last rendered document. it reads whatever text
/// sources contain, which before a source sync was last render's text. renaming
/// the binding between the two texts decides the list, and field name is a
/// dictionary key so it cannot come from anywhere else.
///
/// every math function is also in general math list, so completing
/// `integral.tri` proves nothing on its own: `triple` turns up either way.
#[test]
fn field_completion_follows_a_synced_keystroke() {
    let before = "#let d = (oldname: 1)\n\n#d.\n";
    let after = "#let d = (newname: 1)\n\n#d.\n";

    let mut state = harness::state();
    let id = harness::page(&mut state, "ide_field_sync");

    let _ = harness::compile(&mut state, &id, before);

    let fields_at = |state: &mut crate::state::TypstState, text: &str| {
        let after_dot = text.find("#d.").unwrap() + "#d.".len();
        let cursor = utf16_offset(text, after_dot);
        state
            .autocomplete_at(&id, cursor, true)
            .map(|result| {
                result
                    .completions
                    .iter()
                    .map(|completion| completion.label.clone())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default()
    };

    let fields = fields_at(&mut state, before);
    assert!(
        fields.iter().any(|label| label == "oldname"),
        "the rendered text should complete its own dictionary: {fields:?}",
    );

    // keystroke with no render since.
    crate::source::sync_source_state(&id, after, "", crate::source::RenderTarget::Svg, &mut state);

    let fields = fields_at(&mut state, after);
    assert!(
        fields.iter().any(|label| label == "newname"),
        "the synced text did not complete its own dictionary: {fields:?}",
    );
    assert!(
        !fields.iter().any(|label| label == "oldname"),
        "the trace recompiled the text before the keystroke: {fields:?}",
    );
}

/// click to source maps a point in frames preview paints, so document it reads
/// must be from that render. editor lint source compiles same note for
/// diagnostics and used to store its document in same slot: in split mode linter
/// runs at 400ms against preview's 160ms, so slot ended with a document from
/// text nobody was looking at, and click resolved against wrong layout.
#[test]
fn a_diagnostics_pass_leaves_the_painted_document_alone() {
    let mut state = harness::state();
    let id = harness::page(&mut state, "diagnostics_document");

    let painted = "Before.\n\n= Heading\n\nAfter.\n";
    harness::compile_svg(&mut state, &id, painted);
    let jump_at_paint = state.jump_paged_at(&id, 10.0, 10.0);
    assert!(jump_at_paint.is_some(), "the painted document is not there");

    // lint source runs same recovery, no frame rendering, no document stored.
    let edited = "Before.\n\n= A much longer heading than the last one\n\nAfter.\n";
    let _ = harness::compile(&mut state, &id, edited);

    assert!(
        state.jump_paged_at(&id, 10.0, 10.0).is_some(),
        "the diagnostics pass took the painted document with it",
    );
}

#[test]
fn hover_survives_recovered_render() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let page = recovered_page();
    let text = &page.source;

    let mut state = harness::state();
    let id = harness::page(&mut state, &page.name);
    let render = harness::compile(&mut state, &id, text);

    assert!(render.document.is_some());

    let cursor = text.find("integral").unwrap() + 2;
    let tooltip = state.hover(&id, utf16_offset(text, cursor), 1);

    assert!(tooltip.is_some(), "hover returned nothing after recovery");
}

#[test]
fn jump_maps_both_sources_to_raw() {
    let page = recovered_page();
    let text = &page.source;

    let mut state = harness::state();
    let id = harness::page(&mut state, &page.name);
    let _ = harness::compile(&mut state, &id, text);

    let context = state.source_context_map.get(&id).unwrap();

    let render_text = context
        .render_source(&state.world)
        .unwrap()
        .text()
        .to_string();
    let synth_text = context
        .synth_source(&state.world)
        .unwrap()
        .text()
        .to_string();

    let expected = utf16_offset(text, text.find("After").unwrap());

    for (file_id, source_text) in [
        (context.render_id, render_text),
        (context.synth_id, synth_text),
    ] {
        let position = source_text
            .find("After")
            .expect("fixture text missing from source");
        let jump = TypstJump::from_mapped(
            typst_ide::Jump::File(file_id, position),
            context,
            &state.world,
        );

        match jump {
            Some(TypstJump::File { position }) => assert_eq!(position, expected),
            other => panic!("jump did not map to a raw file position: {other:?}"),
        }
    }
}

#[test]
fn jump_maps_repaired_positions_to_raw() {
    let fixture = fixtures::get("broken", "unclosed_dollar");
    let source = &fixture.source;

    let mut state = harness::state();
    let id = harness::page(&mut state, &fixture.name);
    let _ = harness::compile(&mut state, &id, source);

    let context = state.source_context_map.get(&id).unwrap();
    let render_text = context
        .render_source(&state.world)
        .unwrap()
        .text()
        .to_string();

    let position = render_text
        .find("After paragraph.")
        .expect("text missing from render source");
    let expected = utf16_offset(source, source.find("After paragraph.").unwrap());

    let jump = TypstJump::from_mapped(
        typst_ide::Jump::File(context.render_id, position),
        context,
        &state.world,
    );

    match jump {
        Some(TypstJump::File { position }) => assert_eq!(position, expected),
        other => panic!("jump did not map to a raw file position: {other:?}"),
    }
}

/// runs a completion query with cursor at end of `marker`, including text
/// already typed at completion site.
fn query_result_data(
    text: &str,
    marker: &str,
    data: crate::complete::CompletionData,
) -> Option<(usize, Vec<crate::bindings::TypstCompletion>)> {
    let start = text.find(marker).expect("marker missing from source");
    let cursor = utf16_offset(text, start + marker.len());

    let mut state = harness::state();
    let id = harness::page(&mut state, "query_completion");
    state.set_completion_data(data);
    let _ = harness::compile(&mut state, &id, text);

    state.autocomplete_at(&id, cursor, true).map(|result| {
        let completions = result.completions.into_vec();
        (result.offset, completions)
    })
}

fn query_result(
    text: &str,
    marker: &str,
) -> Option<(usize, Vec<crate::bindings::TypstCompletion>)> {
    query_result_data(text, marker, crate::complete::CompletionData::default())
}

fn query_completion_data(
    text: &str,
    marker: &str,
    data: crate::complete::CompletionData,
) -> Option<(usize, Vec<(String, Option<String>)>)> {
    query_result_data(text, marker, data).map(|(offset, completions)| {
        (
            offset,
            completions
                .iter()
                .map(|completion| (completion.label.clone(), completion.apply.clone()))
                .collect(),
        )
    })
}

fn query_completion(text: &str, marker: &str) -> Option<(usize, Vec<(String, Option<String>)>)> {
    query_completion_data(text, marker, crate::complete::CompletionData::default())
}

fn sample_completions() -> crate::complete::CompletionData {
    use crate::complete::{CompletionAnchor, CompletionData, CompletionItem};

    CompletionData {
        pages: vec![
            CompletionItem {
                label: String::from("Welcome"),
                value: String::from("page-welcome"),
                detail: Some(String::from("pages/welcome.typ")),
            },
            CompletionItem {
                label: String::from("Meeting notes"),
                value: String::from("page-notes"),
                detail: None,
            },
        ],
        categories: vec![CompletionItem {
            label: String::from("Work"),
            value: String::from("cat-work"),
            detail: None,
        }],
        tags: vec![
            CompletionItem {
                label: String::from("Reading"),
                value: String::from("Reading"),
                detail: None,
            },
            CompletionItem {
                label: String::from("work notes"),
                value: String::from("work notes"),
                detail: None,
            },
        ],
        langs: vec![
            CompletionItem {
                label: String::from("en"),
                value: String::from("en"),
                detail: None,
            },
            CompletionItem {
                label: String::from("en-GB"),
                value: String::from("en-GB"),
                detail: None,
            },
        ],
        months: vec![CompletionItem {
            label: String::from("2026-11"),
            value: String::from("2026-11"),
            detail: None,
        }],
        dates: vec![CompletionItem {
            label: String::from("2026-11-23"),
            value: String::from("2026-11-23"),
            detail: None,
        }],
        plugins: vec![CompletionItem {
            label: String::from("Calendar"),
            value: String::from("instance-calendar"),
            detail: Some(String::from("calendar")),
        }],
        images: vec![CompletionItem {
            label: String::from("a3f19c2b4d5e6f70.png"),
            value: String::from("/typbase/blob/a3f19c2b4d5e6f70.png"),
            detail: Some(String::from("image/png")),
        }],
        packages: vec![String::from("@preview/cetz:0.3.4")],
        anchors: vec![
            CompletionAnchor {
                page_id: String::from("page-welcome"),
                label: String::from("Intro"),
                value: String::from("intro"),
                kind: Some(String::from("heading")),
            },
            CompletionAnchor {
                page_id: String::from("page-welcome"),
                label: String::from("Details"),
                value: String::from("details"),
                kind: Some(String::from("heading")),
            },
        ],
        sources: vec![
            CompletionItem {
                label: String::from("pages/lib/cards.typ"),
                value: String::from("pages/lib/cards.typ"),
                detail: Some(String::from("Cards")),
            },
            CompletionItem {
                label: String::from("daily/2026-11-23.typ"),
                value: String::from("daily/2026-11-23.typ"),
                detail: Some(String::from("November 23")),
            },
        ],
    }
}

fn labels(options: &[(String, Option<String>)]) -> Vec<&str> {
    options.iter().map(|(label, _)| label.as_str()).collect()
}

#[test]
fn query_kind_completions_fill_a_closed_string() {
    let text = "Before.\n\n#typbase.query(\"pa\")";
    let (offset, options) =
        query_completion(text, "#typbase.query(\"pa").expect("completion missing");

    let content = utf16_offset(text, text.find("\"pa").unwrap() + 1);
    assert_eq!(offset, content, "replacement starts inside the quote");
    assert_eq!(options.len(), 8, "every query kind is offered");
    assert!(
        options.contains(&(String::from("pages"), Some(String::from("pages")))),
        "pages completes without doubling the existing closing quote: {options:?}",
    );
}

#[test]
fn query_kind_completions_close_an_unfinished_string() {
    let text = "Before.\n\n#typbase.query(\"pa)";
    let (offset, options) =
        query_completion(text, "#typbase.query(\"pa").expect("completion missing");

    let content = utf16_offset(text, text.find("\"pa").unwrap() + 1);
    assert_eq!(offset, content);
    assert!(
        options.contains(&(String::from("pages"), Some(String::from("pages\"")))),
        "the replacement supplies the missing quote: {options:?}",
    );
}

#[test]
fn import_item_completions_use_loaded_module() {
    let mut state = harness::state();
    let module = state.create_file_id("/pages/lib.typ");
    state.insert_source(
        &module,
        String::from("#let answer = 1\n#let greet(name) = name\n"),
    );

    let id = harness::page(&mut state, "import_items");
    let text = "#import \"/pages/lib.typ\": ";
    let _ = harness::compile(&mut state, &id, text);
    let cursor = utf16_offset(text, text.len());
    let result = state
        .autocomplete_at(&id, cursor, true)
        .expect("completion missing");
    let labels: Vec<String> = result
        .completions
        .iter()
        .map(|completion| completion.label.clone())
        .collect();

    assert!(labels.iter().any(|label| label == "answer"), "{labels:?}");
    assert!(labels.iter().any(|label| label == "greet"), "{labels:?}");
}

#[test]
fn string_argument_completions_require_a_string() {
    let cases = [
        ("Before.\n\n#typbase.query()", "#typbase.query(", "pages"),
        ("Before.\n\n#typbase.query(pa", "#typbase.query(pa", "pages"),
        (
            "Before.\n\n#typbase.query(\"pages\", filter: )",
            "#typbase.query(\"pages\", filter: ",
            "by-id/",
        ),
        (
            "Before.\n\n#typbase.page-link()",
            "#typbase.page-link(",
            "Welcome",
        ),
        (
            "Before.\n\n#typbase.page-link(Wel",
            "#typbase.page-link(Wel",
            "Welcome",
        ),
        (
            "Before.\n\n#typbase.embed(Wel",
            "#typbase.embed(Wel",
            "Welcome",
        ),
        (
            "Before.\n\n#typbase.callout(kind: )[Body]",
            "#typbase.callout(kind: ",
            "warning",
        ),
        ("Before.\n\n#image()", "#image(", "a3f19c2b4d5e6f70.png"),
    ];

    for (text, marker, forbidden) in cases {
        let result = query_completion_data(text, marker, sample_completions());
        assert!(
            result
                .as_ref()
                .is_none_or(|(_, options)| !options.iter().any(|(label, _)| label == forbidden)),
            "unquoted slot must not offer {forbidden}: {result:?}",
        );
    }
}

#[test]
fn query_filter_completions_follow_the_kind() {
    let pages = "Before.\n\n#typbase.query(\"pages\", filter: \"by\")";
    let (_, pages) =
        query_completion(pages, "#typbase.query(\"pages\", filter: \"by").expect("completion");
    assert_eq!(labels(&pages), [
        "by-id/",
        "by-category/",
        "by-tag/",
        "by-lang/"
    ]);

    let daily = "Before.\n\n#typbase.query(\"daily\", filter: \"by\")";
    let (_, daily) =
        query_completion(daily, "#typbase.query(\"daily\", filter: \"by").expect("completion");
    assert_eq!(labels(&daily), ["by-month/", "by-date/", "by-tag/"]);

    let config = "Before.\n\n#typbase.query(\"config\", filter: \"by\")";
    let (_, config) = query_completion(config, "#typbase.query(\"config\", filter: \"by")
        .expect("completion call");
    assert!(config.is_empty(), "config takes no filter: {config:?}");
}

#[test]
fn query_filter_completions_at_an_empty_string() {
    let text = "Before.\n\n#typbase.query(\"pages\", filter: \"\")";
    let (_, options) =
        query_completion(text, "#typbase.query(\"pages\", filter: \"").expect("completion missing");

    assert!(
        options.contains(&(String::from("by-id/"), Some(String::from("by-id/${}")))),
        "an empty filter string gets the prefixes and a value placeholder: {options:?}",
    );
}

#[test]
fn import_path_completions_use_workspace_pages() {
    let text = "Before.\n\n#import \"/pages/li\"";
    let (offset, options) =
        query_completion_data(text, "#import \"/pages/li", sample_completions())
            .expect("completion missing");
    let start = utf16_offset(text, text.find("\"/pages/li").unwrap() + 1);
    assert_eq!(offset, start);
    assert!(
        options.contains(&(
            String::from("/pages/lib/cards.typ"),
            Some(String::from("/pages/lib/cards.typ"))
        )),
        "root-absolute import path missing: {options:?}",
    );

    let relative = "Before.\n\n#import \"li\"";
    let (_, options) = query_completion_data(relative, "#import \"li", sample_completions())
        .expect("completion missing");
    assert!(
        options.contains(&(
            String::from("lib/cards.typ"),
            Some(String::from("lib/cards.typ"))
        )),
        "relative import path missing: {options:?}",
    );
    assert!(
        options.contains(&(
            String::from("../daily/2026-11-23.typ"),
            Some(String::from("../daily/2026-11-23.typ"))
        )),
        "parent-relative import path missing: {options:?}",
    );

    let include = "Before.\n\n#include \"/da\"";
    let (_, options) = query_completion_data(include, "#include \"/da", sample_completions())
        .expect("completion missing");
    assert!(
        options.contains(&(
            String::from("/daily/2026-11-23.typ"),
            Some(String::from("/daily/2026-11-23.typ"))
        )),
        "include path missing: {options:?}",
    );
}

#[test]
fn query_completion_leaves_other_strings_alone() {
    let text = "Before.\n\n#text(\"pa\")";
    let (_, options) = query_completion(text, "#text(\"pa").expect("completion call");
    assert!(
        !labels(&options).contains(&"pages"),
        "a plain text call must not get query kinds: {options:?}",
    );
}

#[test]
fn query_parameter_completion_still_works() {
    let text = "Before.\n\n#typbase.query(\"pages\", )";
    let (_, completions) =
        query_result(text, "#typbase.query(\"pages\", ").expect("completion missing");

    let filter = completions
        .iter()
        .find(|completion| completion.label == "filter")
        .expect("the second slot still offers the filter parameter");

    assert!(
        filter
            .detail
            .as_deref()
            .is_some_and(|detail| detail.contains("Optional filter")),
        "the parameter detail comes from the stdlib doc comment: {:?}",
        filter.detail,
    );
}

#[test]
fn page_link_completions_offer_pages_inside_a_string() {
    let text = "Before.\n\n#typbase.page-link(\"\")";
    let marker = "#typbase.page-link(\"";
    let (offset, options) =
        query_completion_data(text, marker, sample_completions()).expect("completion missing");

    let content = utf16_offset(text, text.find("\"\"").unwrap() + 1);
    assert_eq!(offset, content, "replacement starts inside the quote");
    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "a page id fills the string and keeps the closing quote: {options:?}",
    );
    assert!(
        !options.iter().any(|(label, _)| label == "none"),
        "none is a value, not a page id string: {options:?}",
    );
}

#[test]
fn page_link_completions_replace_a_typed_string() {
    let text = "Before.\n\n#typbase.page-link(\"Wel\")";
    let (offset, options) =
        query_completion_data(text, "#typbase.page-link(\"Wel", sample_completions())
            .expect("completion missing");

    let content = utf16_offset(text, text.find("\"Wel").unwrap() + 1);
    assert_eq!(offset, content, "replacement starts inside the quote");
    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "the closing quote is kept: {options:?}",
    );
    assert!(
        !options.iter().any(|(label, _)| label == "none"),
        "none is a value, not a string: {options:?}",
    );
}

#[test]
fn page_link_anchor_completions_follow_page_id() {
    let text = "Before.\n\n#typbase.page-link(\"page-welcome#\")";
    let marker = "#typbase.page-link(\"page-welcome#";
    let (offset, options) =
        query_completion_data(text, marker, sample_completions()).expect("completion missing");

    let content = utf16_offset(
        text,
        text.find("\"page-welcome#").unwrap() + "\"page-welcome#".len(),
    );
    assert_eq!(offset, content, "replacement starts after the hash");
    assert!(
        options.contains(&(String::from("Intro"), Some(String::from("intro")))),
        "anchors for the selected page complete without quotes: {options:?}"
    );
    assert!(
        options.contains(&(String::from("Details"), Some(String::from("details")))),
        "every anchor on the page completes: {options:?}"
    );
    assert!(
        !options.iter().any(|(label, _)| label == "Welcome"),
        "page ids do not complete after the hash: {options:?}"
    );
    let (_, completions) =
        query_result_data(text, marker, sample_completions()).expect("completion missing");
    let intro = completions
        .iter()
        .find(|completion| completion.label == "Intro")
        .expect("Intro completion missing");
    assert!(matches!(
        intro.kind,
        crate::bindings::TypstCompletionKind::Heading
    ));
    assert!(intro.detail.is_none());
}

#[test]
fn html_mode_label_completions_use_the_compiled_html_document() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "= Section <sec>\n\nSee @";
    let mut state = harness::state();
    let id = harness::page(&mut state, "html_label_completion");
    state.insert_source(&id, text.to_string());
    let _ = crate::renderer::html::items::chunk_by_html_items(
        &id, text, "", None, false, None, &mut state,
    );

    let cursor = utf16_offset(text, text.len());
    let result = state
        .autocomplete_at(&id, cursor, true)
        .expect("completion missing");
    let labels: Vec<String> = result
        .completions
        .iter()
        .map(|completion| completion.label.clone())
        .collect();
    assert!(
        labels.iter().any(|label| label == "sec"),
        "label did not complete from the HTML document: {labels:?}"
    );
}

#[test]
fn source_mode_label_completions_follow_synced_edits() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let before = "= Section <first>\n\nSee @";
    let after = "= Section <second>\n\nSee @";
    let mut state = harness::state();
    let id = harness::page(&mut state, "source_mode_label_completion");

    crate::source::sync_source_state(
        &id,
        before,
        "",
        crate::source::RenderTarget::Svg,
        &mut state,
    );
    let labels = |state: &mut crate::state::TypstState, text: &str| {
        state
            .autocomplete_at(&id, utf16_offset(text, text.len()), true)
            .expect("completion missing")
            .completions
            .iter()
            .map(|completion| completion.label.clone())
            .collect::<Vec<_>>()
    };

    let labels_before = labels(&mut state, before);
    assert!(
        labels_before.iter().any(|label| label == "first"),
        "label did not complete from synced source: {labels_before:?}",
    );

    crate::source::sync_source_state(&id, after, "", crate::source::RenderTarget::Svg, &mut state);
    let labels_after = labels(&mut state, after);
    assert!(
        labels_after.iter().any(|label| label == "second"),
        "edited label did not complete in source mode: {labels_after:?}",
    );
    assert!(
        !labels_after.iter().any(|label| label == "first"),
        "completion used the previous document: {labels_after:?}",
    );
}

#[test]
fn embed_completions_use_host_pages() {
    let text = "Before.\n\n#typbase.embed(\"Wel\")";
    let (_, options) = query_completion_data(text, "#typbase.embed(\"Wel", sample_completions())
        .expect("completion missing");

    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "embed completes page ids: {options:?}",
    );
}

#[test]
fn callout_kind_completions_use_stdlib_kinds() {
    let text = "Before.\n\n#typbase.callout(kind: \"\")[Body]";
    let (offset, options) =
        query_completion(text, "#typbase.callout(kind: \"").expect("completion missing");

    let content = utf16_offset(text, text.find("kind: \"").unwrap() + "kind: \"".len());
    assert_eq!(offset, content, "replacement starts inside the quote");
    assert_eq!(options.len(), 8, "every callout kind is offered");
    assert!(
        options.contains(&(String::from("warning"), Some(String::from("warning")))),
        "the closing quote is kept: {options:?}",
    );
    assert!(
        options.contains(&(String::from("quote"), Some(String::from("quote")))),
        "all kinds complete: {options:?}",
    );
}

#[test]
fn callout_title_does_not_complete_kinds() {
    let text = "Before.\n\n#typbase.callout(title: \"da\", kind: \"note\")[Body]";
    let result = query_completion(text, "#typbase.callout(title: \"da");

    assert!(
        result
            .as_ref()
            .is_none_or(|(_, options)| !options.iter().any(|(label, _)| label == "danger")),
        "title is free text, not a callout kind: {result:?}",
    );
}

#[test]
fn image_completions_offer_host_images() {
    let text = "Before.\n\n#image(\"\")";
    let (offset, options) =
        query_completion_data(text, "#image(\"", sample_completions()).expect("completion missing");

    let content = utf16_offset(text, text.find("\"").unwrap() + 1);
    assert_eq!(offset, content, "replacement starts inside the quote");
    assert!(
        options.contains(&(
            String::from("a3f19c2b4d5e6f70.png"),
            Some(String::from("/typbase/blob/a3f19c2b4d5e6f70.png"))
        )),
        "host image paths are inserted verbatim inside quotes: {options:?}",
    );
}

#[test]
fn image_named_arguments_do_not_complete_paths() {
    let text = "Before.\n\n#image(\"a3f19c2b4d5e6f70.png\", width: \"10\")";
    let result = query_completion_data(
        text,
        "#image(\"a3f19c2b4d5e6f70.png\", width: \"10",
        sample_completions(),
    );

    assert!(
        result.as_ref().is_none_or(|(_, options)| {
            !options
                .iter()
                .any(|(label, _)| label == "a3f19c2b4d5e6f70.png")
        }),
        "width is not an image path: {result:?}",
    );
}

#[test]
fn page_link_body_does_not_complete_page_ids() {
    let text = "Before.\n\n#typbase.page-link(\"page-welcome\", \"Re\")";
    let (_, options) = query_completion_data(
        text,
        "#typbase.page-link(\"page-welcome\", \"Re",
        sample_completions(),
    )
    .expect("completion call");

    assert!(
        !options.iter().any(|(label, _)| label == "Welcome"),
        "body text is not a page id: {options:?}",
    );
}

#[test]
fn query_filter_values_use_host_data() {
    let by_id = "Before.\n\n#typbase.query(\"pages\", filter: \"by-id/\")";
    let (offset, options) = query_completion_data(
        by_id,
        "#typbase.query(\"pages\", filter: \"by-id/",
        sample_completions(),
    )
    .expect("completion missing");
    let value_start = utf16_offset(by_id, by_id.find("by-id/").unwrap() + "by-id/".len());
    assert_eq!(offset, value_start, "the page id replaces after the slash");
    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "page ids follow by-id: {options:?}",
    );

    let by_category = "Before.\n\n#typbase.query(\"pages\", filter: \"by-category/\")";
    let (_, options) = query_completion_data(
        by_category,
        "#typbase.query(\"pages\", filter: \"by-category/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("Work"), Some(String::from("cat-work")))),
        "categories follow by-category: {options:?}",
    );

    let by_month = "Before.\n\n#typbase.query(\"daily\", filter: \"by-month/\")";
    let (_, options) = query_completion_data(
        by_month,
        "#typbase.query(\"daily\", filter: \"by-month/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("2026-11"), Some(String::from("2026-11")))),
        "months follow by-month: {options:?}",
    );

    let by_tag = "Before.\n\n#typbase.query(\"pages\", filter: \"by-tag/\")";
    let (_, options) = query_completion_data(
        by_tag,
        "#typbase.query(\"pages\", filter: \"by-tag/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("work notes"), Some(String::from("work notes")))),
        "tags follow by-tag: {options:?}",
    );

    let by_lang = "Before.\n\n#typbase.query(\"pages\", filter: \"by-lang/\")";
    let (_, options) = query_completion_data(
        by_lang,
        "#typbase.query(\"pages\", filter: \"by-lang/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("en-GB"), Some(String::from("en-GB")))),
        "languages follow by-lang: {options:?}",
    );

    let by_date = "Before.\n\n#typbase.query(\"daily\", filter: \"by-date/\")";
    let (_, options) = query_completion_data(
        by_date,
        "#typbase.query(\"daily\", filter: \"by-date/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("2026-11-23"), Some(String::from("2026-11-23")))),
        "dates follow by-date: {options:?}",
    );

    let daily_tag = "Before.\n\n#typbase.query(\"daily\", filter: \"by-tag/\")";
    let (_, options) = query_completion_data(
        daily_tag,
        "#typbase.query(\"daily\", filter: \"by-tag/",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("Reading"), Some(String::from("Reading")))),
        "tags follow daily by-tag: {options:?}",
    );

    let sections = "Before.\n\n#typbase.query(\"sections\", filter: \"Wel\")";
    let (_, options) = query_completion_data(
        sections,
        "#typbase.query(\"sections\", filter: \"Wel",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "sections takes a page id: {options:?}",
    );

    let content = "Before.\n\n#typbase.query(\"content\", filter: \"2026\")";
    let (_, options) = query_completion_data(
        content,
        "#typbase.query(\"content\", filter: \"2026",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("2026-11-23"), Some(String::from("2026-11-23")))),
        "content accepts a daily date: {options:?}",
    );

    let backlinks = "Before.\n\n#typbase.query(\"backlinks\", filter: \"Wel\")";
    let (_, options) = query_completion_data(
        backlinks,
        "#typbase.query(\"backlinks\", filter: \"Wel",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(String::from("Welcome"), Some(String::from("page-welcome")))),
        "backlinks takes a page id: {options:?}",
    );

    let plugin_data = "Before.\n\n#typbase.query(\"plugin-data\", filter: \"Cal\")";
    let (_, options) = query_completion_data(
        plugin_data,
        "#typbase.query(\"plugin-data\", filter: \"Cal",
        sample_completions(),
    )
    .expect("completion missing");
    assert!(
        options.contains(&(
            String::from("Calendar"),
            Some(String::from("instance-calendar"))
        )),
        "plugin-data takes an instance id: {options:?}",
    );
}

#[test]
fn query_filter_prefix_reopens_at_the_value() {
    let text = "Before.\n\n#typbase.query(\"pages\", filter: \"by\")";
    let (_, options) = query_completion(text, "#typbase.query(\"pages\", filter: \"by")
        .expect("completion missing");

    assert!(
        options.contains(&(String::from("by-id/"), Some(String::from("by-id/${}")))),
        "the prefix leaves a placeholder for the value: {options:?}",
    );
}

#[test]
fn builtin_docs_resolve_strong() {
    let text = "Before.\n\n#strong[text]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_strong");
    let _ = harness::compile(&mut state, &id, text);

    let start = text.find("strong").unwrap();
    let cursor = utf16_offset(text, start + 2);
    let docs = state
        .builtin_docs_at(&id, cursor, 1)
        .expect("strong docs missing");

    assert_eq!(docs.name, "strong");
    assert_eq!(docs.title, "Strong Emphasis");
    assert!(
        docs.docs.contains("Strongly emphasizes content"),
        "docs body: {}",
        docs.docs
    );
    assert_eq!(
        docs.url.as_deref(),
        Some("https://typst.app/docs/reference/model/strong/"),
    );
    let start = utf16_offset(text, start);
    assert_eq!((docs.start, docs.end), (start, start + "strong".len()));

    let delta = docs
        .params
        .iter()
        .find(|param| param.name == "delta")
        .expect("delta parameter missing");
    assert!(!delta.docs.is_empty());
    assert!(!delta.required);
    assert!(delta.named);
}

#[test]
fn builtin_docs_resolve_math_functions() {
    let text = "$ frac(1, 2) $\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_math");
    let _ = harness::compile(&mut state, &id, text);

    let start = text.find("frac").unwrap();
    let cursor = utf16_offset(text, start + 1);
    let docs = state
        .builtin_docs_at(&id, cursor, 1)
        .expect("frac docs missing");

    assert_eq!(docs.name, "frac");
    assert_eq!(
        docs.url.as_deref(),
        Some("https://typst.app/docs/reference/math/frac/"),
    );
}

#[test]
fn builtin_docs_ignore_local_bindings_and_unknowns() {
    let text = "#let strong = 1\n\n#strong\n\n#unresolved\n\n#let frac = 1\n\n$ frac $\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_shadowed");
    let _ = harness::compile(&mut state, &id, text);

    let local = text.rfind("strong").unwrap();
    assert!(
        state
            .builtin_docs_at(&id, utf16_offset(text, local + 1), 1)
            .is_none(),
        "a local binding must not resolve as a builtin",
    );

    let unknown = text.find("unresolved").unwrap();
    assert!(
        state
            .builtin_docs_at(&id, utf16_offset(text, unknown + 1), 1)
            .is_none(),
        "an unknown identifier must not resolve",
    );

    let math_local = text.rfind("frac").unwrap();
    assert!(
        state
            .builtin_docs_at(&id, utf16_offset(text, math_local + 1), 1)
            .is_none(),
        "a local math binding must not resolve as a builtin",
    );
}

#[test]
fn builtin_docs_survive_other_compile_errors() {
    let text = "#figure()\n\n$ frac(1, 2) $\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_errors");
    let _ = harness::compile(&mut state, &id, text);

    let start = text.find("frac").unwrap();
    let docs = state
        .builtin_docs_at(&id, utf16_offset(text, start + 1), 1)
        .expect("frac docs missing");

    assert_eq!(docs.name, "frac");
}

#[test]
fn builtin_docs_ranges_use_utf16_offsets() {
    let text = "😀 #figure()\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_utf16");
    let _ = harness::compile(&mut state, &id, text);

    let start = text.find("figure").unwrap();
    let docs = state
        .builtin_docs_at(&id, utf16_offset(text, start + 1), 1)
        .expect("figure docs missing");

    assert_eq!(docs.name, "figure");
    let start = utf16_offset(text, start);
    assert_eq!(docs.start, start);
    assert_eq!(docs.end, start + "figure".len());
}

#[test]
fn builtin_docs_resolve_types() {
    let text = "#str(1)\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "builtin_docs_type");
    let _ = harness::compile(&mut state, &id, text);

    let start = text.find("str").unwrap();
    let docs = state
        .builtin_docs_at(&id, utf16_offset(text, start + 1), 1)
        .expect("str docs missing");

    assert_eq!(docs.name, "str");
    assert!(!docs.title.is_empty());
    assert!(!docs.docs.is_empty());
    assert_eq!(
        docs.url.as_deref(),
        Some("https://typst.app/docs/reference/foundations/str/"),
    );
}

#[test]
fn builtin_docs_render_typst_markup_to_html() {
    let cases = [
        ("#strong[text]", "strong"),
        ("#text[hello]", "text"),
        ("#figure()", "figure"),
        ("#str(1)", "str"),
        ("#color.rgb()", "color"),
        ("#raw(\"x\")", "raw"),
        ("#footnote[hi]", "footnote"),
        ("#ratio", "ratio"),
    ];

    for (source_text, symbol) in cases {
        let text = format!("{source_text}\n");
        let mut state = harness::state();
        let id = harness::page(&mut state, &format!("docs_html_{symbol}"));
        let _ = harness::compile(&mut state, &id, &text);

        let start = text.find(symbol).unwrap();
        let docs = state
            .builtin_docs_html_at(&id, utf16_offset(&text, start + 1), 1)
            .unwrap_or_else(|| panic!("{symbol} docs missing"));
        let html = docs.html.unwrap_or_default();

        assert!(!html.is_empty(), "{symbol} rendered empty HTML");
        assert!(
            !html.contains("unknown variable") && !html.contains("failed to"),
            "{symbol} rendered an error: {html}"
        );
        if symbol == "raw" {
            assert!(
                html.contains("<a ") && html.contains("href="),
                "raw docs should render #link as anchors: {html}"
            );
            let definitions = docs.definitions.expect("raw definitions missing");
            let line = definitions
                .iter()
                .find(|definition| definition.name == "line")
                .expect("raw.line definition missing");
            assert_eq!(line.title, "Raw Text / Code Line");
            let names: Vec<&str> = line
                .params
                .iter()
                .map(|param| param.name.as_str())
                .collect();
            assert_eq!(names, ["number", "count", "text", "body"]);
            assert!(line.html.as_deref().is_some_and(|html| !html.is_empty()));
            assert!(
                line.params
                    .iter()
                    .all(|param| param.html.as_deref().is_some_and(|html| !html.is_empty()))
            );
        }
        if symbol == "ratio" {
            assert!(
                html.contains("<table"),
                "ratio docs should render a table: {html}"
            );
        }
        if symbol == "footnote" {
            assert!(
                html.contains("<em>"),
                "footnote docs should render italics: {html}"
            );
        }
        if symbol == "text" {
            assert!(
                html.contains("data-docs-example"),
                "text docs should mark examples for previews: {html}"
            );
            assert!(
                html.contains("<pre><code data-lang=\"typst\">"),
                "text docs should render example code as highlighted blocks: {html}"
            );
            assert!(
                html.contains("data-docs-code"),
                "text docs should keep example compile code: {html}"
            );
        }
    }
}

#[test]
fn docs_examples_render_to_html_and_fail_gracefully() {
    let text = "#strong[hello]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "docs_example_render");
    let _ = harness::compile(&mut state, &id, text);

    let html = state
        .render_example_html(&id, "= Example\n\n#strong[rendered]")
        .expect("example did not render");
    assert!(
        html.contains("rendered") && html.contains("<strong>"),
        "example output missing strong text: {html}"
    );

    assert!(
        state.render_example_html(&id, "#does-not-exist(").is_none(),
        "broken example should not produce a preview",
    );
}

#[test]
fn prose_completion_details_stay_on_one_line() {
    let text = "Before.\n\n#";
    let mut state = harness::state();
    let id = harness::page(&mut state, "completion_detail_lines");
    let _ = harness::compile(&mut state, &id, text);
    let result = state
        .autocomplete_at(&id, utf16_offset(text, text.len()), true)
        .expect("completion missing");

    for completion in result.completions.iter() {
        if matches!(
            completion.kind,
            crate::bindings::TypstCompletionKind::Constant
        ) {
            continue;
        }
        if let Some(detail) = &completion.detail {
            assert!(
                !detail.contains(['\n', '\r']),
                "multiline detail for {:?}: {detail:?}",
                completion.label
            );
        }
    }

    let layout = result
        .completions
        .iter()
        .find(|completion| completion.label == "layout")
        .expect("stdlib layout completion missing");
    assert_eq!(
        layout.detail.as_deref(),
        Some(
            "Provides access to the current outer container's (or page's, if none) dimensions (width and height)."
        )
    );
    let theme = result
        .completions
        .iter()
        .find(|completion| completion.label == "theme")
        .expect("prelude theme completion missing");
    assert!(
        theme
            .detail
            .as_deref()
            .is_some_and(|detail| detail.starts_with("(\n  surface:")),
        "dict repr should keep its code line breaks: {:?}",
        theme.detail
    );
}

#[test]
fn host_completion_details_stay_on_one_line() {
    let text = "Before.\n\n#typbase.page-link(\"Welcome\")";
    let marker = "#typbase.page-link(\"";
    let data = crate::complete::CompletionData {
        pages: vec![crate::complete::CompletionItem {
            label: String::from("Welcome"),
            value: String::from("page-welcome"),
            detail: Some(String::from("Welcome\n  page")),
        }],
        ..crate::complete::CompletionData::default()
    };
    let (_, completions) = query_result_data(text, marker, data).expect("completion missing");
    let welcome = completions
        .iter()
        .find(|completion| completion.label == "Welcome")
        .expect("Welcome completion missing");
    assert_eq!(welcome.detail.as_deref(), Some("Welcome page"));
}
