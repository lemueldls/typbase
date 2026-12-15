//! Tooltip extraction: tooltips are per-equation frame groups editor positions under cursor.

use serde::Serialize;

use crate::{
    renderer::{
        html::items::{HtmlTooltipKind, chunk_by_html_items, html_tooltip_at_ctx},
        paged::{
            FrameItemsChunk,
            svg::{paged_tooltip_at_ctx, render_svgs_by_items, render_svgs_by_items_with_options},
        },
    },
    source::{RenderTarget, sync_source_state},
    tests::{fixtures, harness},
};

#[derive(Debug, Serialize)]
struct TooltipSummary {
    range: [usize; 2],
    items: usize,
}

fn summarize(chunks: &[FrameItemsChunk]) -> Vec<TooltipSummary> {
    chunks
        .iter()
        .map(|chunk| {
            TooltipSummary {
                range: [chunk.range.start, chunk.range.end],
                items: chunk.items.len(),
            }
        })
        .collect()
}

#[test]
fn math_fixture_has_equation_tooltips() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixture = fixtures::get("clean", "math_inline");
    let mut state = harness::state();
    let id = harness::page(&mut state, &fixture.name);
    let render = harness::compile(&mut state, &id, &fixture.source);

    assert!(render.document.is_some());
    assert!(
        !render.tooltips.is_empty(),
        "no equation tooltips for {}",
        fixture.source,
    );

    for tooltip in &render.tooltips {
        assert!(!tooltip.items.is_empty(), "empty tooltip chunk");
    }
}

#[test]
fn tooltips_can_be_skipped() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixture = fixtures::get("clean", "math_nested");
    let mut state = harness::state();
    let id = harness::page(&mut state, "no_tooltips");
    state.insert_source(&id, fixture.source.clone());

    let without =
        render_svgs_by_items_with_options(&id, &fixture.source, "", None, false, &mut state);
    assert!(without.tooltips.is_empty());

    let with = render_svgs_by_items_with_options(&id, &fixture.source, "", None, true, &mut state);
    assert!(!with.tooltips.is_empty());
}

/// An equation's overlay built from synth's AST ranges: equation's own text, `$` delimiters included, nothing past them. Editor matches cursor against this range.
///
/// Fixture is ASCII, so byte offsets are UTF-16 offsets.
#[test]
fn equation_tooltips_are_exactly_the_equation() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixture = fixtures::get("clean", "math_nested");
    let mut state = harness::state();
    let id = harness::page(&mut state, &fixture.name);

    let synth = sync_source_state(&id, &fixture.source, "", RenderTarget::Svg, &mut state);
    let render = harness::compile(&mut state, &id, &fixture.source);

    assert_eq!(render.tooltips.len(), synth.equation_ranges.len());

    let ranges: Vec<_> = render.tooltips.iter().map(|t| &t.range).collect();
    for equation in &synth.equation_ranges {
        let source = &fixture.source[equation.clone()];
        assert!(
            ranges.contains(&equation),
            "no overlay is exactly {:?} (got {ranges:?})",
            source,
        );
    }
}

/// One equation is one overlay. A nested introspectable element opens a second bucket in the tag stack, splitting the equation in two and leaving the editor to render whichever half it finds first.
#[test]
fn a_nested_introspectable_element_keeps_one_overlay() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixture = fixtures::get("clean", "math_nested");
    let mut state = harness::state();
    let id = harness::page(&mut state, &fixture.name);

    let render = harness::compile(&mut state, &id, &fixture.source);

    let nested = fixture
        .source
        .find("#strong")
        .expect("fixture has the nested element");
    let matching: Vec<_> = render
        .tooltips
        .iter()
        .filter(|tooltip| {
            let text = &fixture.source[tooltip.range.start..tooltip.range.end];
            text.contains("#strong")
        })
        .collect();

    assert_eq!(
        matching.len(),
        1,
        "the equation with a nested element produced {} overlays",
        matching.len(),
    );
    assert!(
        matching[0].range.start <= nested && nested < matching[0].range.end,
        "the overlay does not cover the nested element: {:?}",
        matching[0].range,
    );
}

/// A `let`-bound equation renders at every use, so its tag span points at definition while items sit at use. Folding item ranges against that span produced one range covering definition and every use, which made overlay pop up over text between them.
#[test]
fn a_let_bound_equation_anchors_at_its_definition() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source =
        String::from("#let xn = $(x_n)_(n>=0)$\n\nmiddle\n\n$ xn->l quad \"for some\" l in RR $\n");
    let mut state = harness::state();
    let id = harness::page(&mut state, "let_bound_equation");
    let render = harness::compile(&mut state, &id, &source);

    let between = source.find("middle").expect("fixture has the gap");
    let shows_over_gap = render
        .tooltips
        .iter()
        .any(|tooltip| tooltip.range.start <= between && between < tooltip.range.end);

    assert!(
        !shows_over_gap,
        "an overlay covers the text between the definition and the use: {:#?}",
        render
            .tooltips
            .iter()
            .map(|t| &source[t.range.start..t.range.end])
            .collect::<Vec<_>>(),
    );
}

/// Editor shows one equation overlay at a time, so a caret narrows work to that equation. Rendering every equation on every keystroke made a math-heavy note cost several times a prose note of same length.
#[test]
fn a_caret_renders_only_the_equation_under_it() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixture = fixtures::get("clean", "math_nested");
    let mut state = harness::state();
    let id = harness::page(&mut state, &fixture.name);

    let synth = sync_source_state(&id, &fixture.source, "", RenderTarget::Svg, &mut state);
    let every = synth.equation_ranges.len();
    assert!(every > 1, "fixture needs several equations");

    // Caret inside second equation, in editor's raw UTF-16 offsets.
    let target = synth.equation_ranges[1].clone();
    let caret = {
        let context = state.source_context_map.get(&id).unwrap();
        let byte = context.map_repaired_to_raw(target.start);
        let lines = context.raw_source(&state.world).unwrap().lines();
        lines.byte_to_utf16(byte).unwrap()
    };

    let focused = crate::renderer::paged::items::chunk_by_items(
        &id,
        &fixture.source,
        "",
        Some(caret),
        RenderTarget::Svg,
        &mut state,
    );

    assert_eq!(
        focused.tooltips.len(),
        1,
        "a caret inside one equation rendered {} overlays",
        focused.tooltips.len(),
    );
    let overlay = focused.tooltips[0].range.clone();
    assert!(
        overlay.start <= target.start && target.end <= overlay.end,
        "the overlay does not cover the equation under the caret: {overlay:?} vs {target:?}",
    );

    // Without focus, every equation still gets an overlay.
    let all = crate::renderer::paged::items::chunk_by_items(
        &id,
        &fixture.source,
        "",
        None,
        RenderTarget::Svg,
        &mut state,
    );
    assert_eq!(
        all.tooltips.len(),
        every,
        "no focus should build every equation"
    );
}

/// A `let`-bound equation laid out at each use, and items it produces have spans of its *definition*. Grouping items by source range filed them under definition and left equation doing using with an overlay missing that content, so popup showed `sum_(k=0)^n` then a gap.
///
/// Overlay drawn from what tag stack saw, so popup for bound form comes out identical to popup for same math written in place.
///
/// Binding itself gets no popup. Nothing rendered at definition, so overlay anchored there would show one arbitrary use of it.
#[test]
fn a_let_bound_equation_is_drawn_inside_the_equation_that_uses_it() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let overlay_of = |source: &str, name: &str| {
        let mut state = harness::state();
        let id = harness::page(&mut state, name);

        let render =
            crate::renderer::paged::svg::render_svgs_by_items(&id, source, "", None, &mut state);

        assert_eq!(
            render.tooltips.len(),
            1,
            "{name}: {} overlays, expected the one equation that is on the page",
            render.tooltips.len(),
        );

        let tooltip = &render.tooltips[0];

        tooltip.render.svg.clone()
    };

    let inline = overlay_of("$ sum_(k=0)^n (x_n)_(n>=0) $\n", "inline_math");
    let bound = overlay_of(
        "#let xn = $(x_n)_(n>=0)$\n\n$ sum_(k=0)^n xn $\n",
        "bound_math",
    );

    assert_eq!(
        bound, inline,
        "the popup for a bound equation differs from the same math written in place",
    );
}

/// Binding is where math is written but nothing rendered there, so no overlay may be anchored to it. Two uses each get own complete popup rather than sharing one that absorbed both.
#[test]
fn each_use_of_a_binding_gets_its_own_overlay() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source = String::from("#let xn = $(x_n)_(n>=0)$\n\n$ xn $\n\n$ 2 xn $\n");
    let mut state = harness::state();
    let id = harness::page(&mut state, "shared_binding");

    let render =
        crate::renderer::paged::svg::render_svgs_by_items(&id, &source, "", None, &mut state);

    let ranges: Vec<_> = render
        .tooltips
        .iter()
        .map(|tooltip| &source[tooltip.range.start..tooltip.range.end])
        .collect();

    assert_eq!(ranges, ["$ xn $", "$ 2 xn $"], "one popup per use site");

    // Binding spans first nine bytes of note. Nothing may be anchored there, or popup would appear while user edits `let`.
    let definition = 0..source.find("$ xn $").unwrap();
    for tooltip in &render.tooltips {
        assert!(
            tooltip.range.start >= definition.end || tooltip.range.end <= definition.start,
            "an overlay covers the binding: {:?}",
            &source[tooltip.range.start..tooltip.range.end],
        );
    }
}

/// Tooltips exist per equation renderer groups, so snapshot covers fixtures with and without them. Empty list pins that a fixture grew no tooltips. A repaired equation can legitimately produce none.
#[test]
fn tooltip_snapshots() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let fixtures = fixtures::clean()
        .into_iter()
        .map(|fixture| ("clean", fixture))
        .chain(
            fixtures::broken()
                .into_iter()
                .map(|fixture| ("broken", fixture)),
        );

    for (group, fixture) in fixtures {
        let mut state = harness::state();
        let id = harness::page(&mut state, &fixture.name);

        let render = harness::compile(&mut state, &id, &fixture.source);

        insta::assert_json_snapshot!(
            format!("{group}_{}_tooltips", fixture.name),
            summarize(&render.tooltips),
        );
    }
}

/// Synth lists every equation in note, including one a binding stores but nothing renders. Such equation gets no layout overlay, so equation index and overlay index drift apart. Focused-equation narrowing used equation index against overlay list, which made caret find no overlay to draw.
#[test]
fn an_unused_math_binding_does_not_hide_later_popups() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    // With and without trailing newline: typing closing `$` leaves caret at equation's end, which is also end of note.
    for source in ["#let m = $a+b$\n\n$x^2$\n", "#let m = $a+b$\n\n$x^2$"] {
        let mut state = harness::state();
        let id = harness::page(&mut state, "unused_math_binding");

        let start = source.find("$x^2$").expect("fixture has the equation");
        let end = start + "$x^2$".len();

        for (where_, caret) in [("start", start), ("middle", start + 2), ("end", end)] {
            let focused = crate::renderer::paged::items::chunk_by_items(
                &id,
                source,
                "",
                Some(caret),
                RenderTarget::Svg,
                &mut state,
            );

            let drawn: Vec<_> = focused
                .tooltips
                .iter()
                .map(|tooltip| &source[tooltip.range.start..tooltip.range.end])
                .collect();

            assert_eq!(
                drawn,
                ["$x^2$"],
                "a caret at the equation's {where_} produced no popup for {source:?}",
            );
        }
    }
}

/// A caret inside an equation that uses a `let`-bound one must still get that equation's popup. Overlay's tag span points at binding's definition, so narrowing by equation's own range alone finds nothing.
#[test]
fn a_caret_inside_a_bound_use_gets_the_use_popup() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let source = "#let xn = $(x_n)_(n>=0)$\n\n$ sum_(k=0)^n xn $\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "focused_bound_use");
    state.resize(&id, Some(600.0), None);

    let caret = source.find("sum").expect("fixture has the use") + 1;
    let focused = crate::renderer::paged::items::chunk_by_items(
        &id,
        source,
        "",
        Some(caret),
        RenderTarget::Svg,
        &mut state,
    );

    let drawn: Vec<_> = focused
        .tooltips
        .iter()
        .map(|tooltip| &source[tooltip.range.start..tooltip.range.end])
        .collect();

    assert_eq!(drawn, ["$ sum_(k=0)^n xn $"], "no popup for the use");
}

#[test]
fn html_tooltip_lookup_reuses_last_compile() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "Before $ overline(x) $ after\n\n$ overline(y) $\n";
    let equation = "$ overline(y) $";
    let start = text.rfind(equation).unwrap();
    let range = start..start + equation.len();
    let caret = start + 2;

    let mut state = harness::state();
    let id = harness::page(&mut state, "html_tooltip_lookup");
    let _render = chunk_by_html_items(&id, text, "", None, false, None, &mut state);

    let tooltips = {
        let ctx = state.render_context(&id).unwrap();
        html_tooltip_at_ctx(&ctx, caret).expect("HTML tooltip cache was not populated")
    };
    assert_eq!(tooltips.len(), 1, "{tooltips:#?}");
    assert_eq!(tooltips[0].range, range);
    assert_eq!(tooltips[0].kind, HtmlTooltipKind::Html);

    let _ = sync_source_state(&id, "changed", "", RenderTarget::Html, &mut state);
    let after_change = {
        let ctx = state.render_context(&id).unwrap();
        html_tooltip_at_ctx(&ctx, caret)
    };
    assert!(
        after_change.is_none(),
        "changed sources must invalidate the cache"
    );
}

#[test]
fn paged_tooltip_lookup_reuses_last_compile() {
    if !harness::fonts_available() {
        eprintln!("skipping: bundled fonts missing");
        return;
    }

    let text = "$ a $\n\n$ b $\n";
    let equation = "$ b $";
    let start = text.rfind(equation).unwrap();
    let range = start..start + equation.len();
    let caret = start + 2;

    let mut state = harness::state();
    let id = harness::page(&mut state, "paged_tooltip_lookup");
    let _ = render_svgs_by_items(&id, text, "", Some(0), &mut state);

    let tooltips = {
        let ctx = state.render_context(&id).unwrap();
        paged_tooltip_at_ctx(&ctx, caret).expect("paged tooltip cache was not populated")
    };
    assert_eq!(tooltips.len(), 1, "{tooltips:#?}");
    assert_eq!(tooltips[0].range, range);

    let outside = {
        let ctx = state.render_context(&id).unwrap();
        paged_tooltip_at_ctx(&ctx, text.find("\n\n").unwrap() + 1)
    };
    assert_eq!(outside.map(|tips| tips.len()), Some(0));

    let rendered = render_svgs_by_items(&id, text, "", Some(caret), &mut state);
    assert_eq!(rendered.tooltips.len(), 1);
    assert_eq!(rendered.tooltips[0].range, range);
    assert_eq!(rendered.tooltips[0].render.svg, tooltips[0].render.svg);

    let _ = sync_source_state(&id, "changed", "", RenderTarget::Svg, &mut state);
    let after_change = {
        let ctx = state.render_context(&id).unwrap();
        paged_tooltip_at_ctx(&ctx, caret)
    };
    assert!(
        after_change.is_none(),
        "changed sources must invalidate the cache"
    );
}
