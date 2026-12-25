//! Go-to-definition and current-document references.

use crate::{bindings::TypstDefinition, tests::harness};

fn utf16(text: &str, byte: usize) -> usize {
    text[..byte].encode_utf16().count()
}

fn range_at(text: &str, marker: &str, offset: usize, len: usize) -> std::ops::Range<usize> {
    let start = cursor(text, marker, offset);
    start..start + len
}

fn range_of(text: &str, needle: &str) -> std::ops::Range<usize> {
    range_at(text, needle, 0, needle.len())
}

fn cursor(text: &str, needle: &str, offset: usize) -> usize {
    let start = text.find(needle).expect("needle missing");
    utf16(text, start + offset)
}

#[test]
fn definition_finds_local_let_binding() {
    let text = "#let alpha = 1\n\n#let beta = alpha + 1\n\nValue: #alpha\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "definition_local");
    let _ = harness::compile_svg(&mut state, &id, text);

    let target = state
        .definition_at(&id, cursor(text, "beta = alpha", "beta = ".len()), 1)
        .expect("definition missing");

    assert_eq!(target, TypstDefinition::Local {
        range: range_at(text, "#let alpha", "#let ".len(), "alpha".len())
    });
}

#[test]
fn references_include_declaration_and_skip_shadowed_bindings() {
    let text = concat!(
        "#let alpha = 1\n",
        "\n",
        "#let beta = alpha + 1\n",
        "\n",
        "#{\n",
        "  let alpha = 2\n",
        "  alpha\n",
        "}\n",
        "\n",
        "Use #alpha and #beta.\n",
    );
    let mut state = harness::state();
    let id = harness::page(&mut state, "references_local");
    let _ = harness::compile_svg(&mut state, &id, text);

    let ranges = state.references_at(&id, cursor(text, "Use #alpha", "Use #".len()));
    let expected = vec![
        range_at(text, "#let alpha", "#let ".len(), "alpha".len()),
        range_at(text, "beta = alpha", "beta = ".len(), "alpha".len()),
        range_at(text, "Use #alpha", "Use #".len(), "alpha".len()),
    ];
    assert_eq!(ranges, expected);
}

#[test]
fn references_work_from_a_binding_declaration() {
    let text = "#let alpha = 1\n\n#alpha\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "references_declaration");
    let _ = harness::compile_svg(&mut state, &id, text);

    let ranges = state.references_at(&id, cursor(text, "#let alpha", "#let ".len()));
    assert_eq!(ranges, vec![
        range_at(text, "#let alpha", "#let ".len(), "alpha".len()),
        range_at(text, "#alpha\n", "#".len(), "alpha".len()),
    ]);
}

#[test]
fn label_references_follow_a_reference() {
    let text = "= Intro <intro>\n\nSee @intro.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "references_label");
    let _ = harness::compile_svg(&mut state, &id, text);

    let ranges = state.references_at(&id, cursor(text, "@intro", 2));
    assert_eq!(ranges, vec![
        range_of(text, "<intro>"),
        range_of(text, "@intro")
    ]);
}

#[test]
fn references_cover_closure_and_loop_bindings() {
    let closure = "#let double(x) = x + x\n\n#double(2)\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "references_closure");
    let _ = harness::compile_svg(&mut state, &id, closure);
    assert_eq!(
        state.references_at(&id, cursor(closure, "double(2)", 2)),
        vec![
            range_at(closure, "let double", "let ".len(), "double".len()),
            range_at(closure, "double(2)", 0, "double".len()),
        ]
    );
    assert_eq!(
        state.references_at(&id, cursor(closure, "let double(x)", "let double(".len())),
        vec![
            range_at(closure, "double(x)", "double(".len(), "x".len()),
            range_at(closure, "= x + x", 2, 1),
            range_at(closure, "= x + x", 6, 1),
        ]
    );

    let loop_text = "#for item in (1, 2) [\n  #item\n]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "references_loop");
    let _ = harness::compile_svg(&mut state, &id, loop_text);
    assert_eq!(
        state.references_at(&id, cursor(loop_text, "#item", 2)),
        vec![
            range_at(loop_text, "#for item", "#for ".len(), "item".len()),
            range_at(loop_text, "#item", 1, "item".len()),
        ]
    );
}

#[test]
fn definition_reports_an_imported_file_target() {
    let text = "#import \"/other/mod.typ\": helper\n\n#helper()\n";
    let mut state = harness::state();
    let other = state.create_file_id("other/mod.typ");
    state.insert_source(&other, String::from("#let helper() = 1\n"));
    let id = harness::page(&mut state, "definition_external");
    let _ = harness::compile_svg(&mut state, &id, text);

    let target = state
        .definition_at(&id, cursor(text, "#helper()", 2), 1)
        .expect("definition missing");
    match target {
        TypstDefinition::File { path, line } => {
            assert_eq!(path, "/other/mod.typ");
            assert_eq!(line, 1);
        }
        other => panic!("expected file target, got {other:?}"),
    }
}

#[test]
fn generated_library_and_prelude_definitions_are_not_navigable() {
    let text = "#typbase.query(\"config\")\n\n#let color = theme.accent\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "definition_library");
    let _ = harness::compile_svg(&mut state, &id, text);

    assert!(
        state
            .definition_at(&id, cursor(text, "query(", 2), 1)
            .is_none()
    );
    assert!(
        state
            .definition_at(&id, cursor(text, "theme.accent", 2), 1)
            .is_none()
    );

    let prelude = "Note: #note.title\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "definition_prelude");
    state.insert_source(&id, prelude.to_string());
    let _ = crate::renderer::paged::svg::render_svgs_by_items(
        &id,
        prelude,
        "#let note = (title: \"Target\")\n",
        None,
        &mut state,
    );

    assert!(
        state
            .definition_at(&id, cursor(prelude, "note.title", 2), 1)
            .is_none()
    );
}

#[test]
fn definition_on_a_declaration_reports_references() {
    let text = "#let alpha = 1\n\n#alpha\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "definition_declaration");
    let _ = harness::compile_svg(&mut state, &id, text);

    let target = state
        .definition_at(&id, cursor(text, "#let alpha", "#let ".len()), 1)
        .expect("declaration target missing");
    assert_eq!(target, TypstDefinition::References {
        range: range_at(text, "#let alpha", "#let ".len(), "alpha".len())
    });
}

fn pair(range: std::ops::Range<usize>) -> [usize; 2] {
    [range.start, range.end]
}

fn expect_rename(
    state: &mut crate::state::TypstState,
    id: &crate::bindings::TypstFileId,
    text: &str,
    marker: &str,
    offset: usize,
    kind: crate::bindings::TypstRenameKind,
    name: &str,
    expected: Vec<[usize; 2]>,
) {
    let rename = state
        .rename_at(id, cursor(text, marker, offset))
        .expect("rename missing");
    assert_eq!(rename.kind, kind);
    assert_eq!(rename.name, name);
    assert_eq!(rename.ranges, expected);
}

#[test]
fn rename_replaces_local_declaration_and_references() {
    let text = "#let alpha = 1\n\n#let beta = alpha + 1\n\nValue: #alpha\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_local");
    let _ = harness::compile_svg(&mut state, &id, text);

    let expected = vec![
        pair(range_at(text, "#let alpha", "#let ".len(), "alpha".len())),
        pair(range_at(
            text,
            "beta = alpha",
            "beta = ".len(),
            "alpha".len(),
        )),
        pair(range_at(
            text,
            "Value: #alpha",
            "Value: #".len(),
            "alpha".len(),
        )),
    ];
    for (marker, offset) in [
        ("#let alpha", "#let ".len()),
        ("beta = alpha", "beta = ".len()),
        ("Value: #alpha", "Value: #".len()),
    ] {
        expect_rename(
            &mut state,
            &id,
            text,
            marker,
            offset,
            crate::bindings::TypstRenameKind::Ident,
            "alpha",
            expected.clone(),
        );
    }
}

#[test]
fn rename_respects_shadowing() {
    let text = concat!(
        "#let alpha = 1\n",
        "#{\n",
        "  let alpha = 2\n",
        "  alpha\n",
        "}\n",
        "\n",
        "Use #alpha.\n",
    );
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_shadow");
    let _ = harness::compile_svg(&mut state, &id, text);

    expect_rename(
        &mut state,
        &id,
        text,
        "  let alpha",
        "  let ".len(),
        crate::bindings::TypstRenameKind::Ident,
        "alpha",
        vec![
            pair(range_at(text, "  let alpha", "  let ".len(), "alpha".len())),
            pair(range_at(text, "  alpha\n", "  ".len(), "alpha".len())),
        ],
    );
    expect_rename(
        &mut state,
        &id,
        text,
        "Use #alpha",
        "Use #".len(),
        crate::bindings::TypstRenameKind::Ident,
        "alpha",
        vec![
            pair(range_at(text, "#let alpha", "#let ".len(), "alpha".len())),
            pair(range_at(text, "Use #alpha", "Use #".len(), "alpha".len())),
        ],
    );
}

#[test]
fn rename_handles_params_and_named_arguments() {
    let text = "#let double(x: 1) = x + x\n\n#double(x: 2)\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_param");
    let _ = harness::compile_svg(&mut state, &id, text);

    expect_rename(
        &mut state,
        &id,
        text,
        "#let double(x: 1)",
        "#let double(".len(),
        crate::bindings::TypstRenameKind::Ident,
        "x",
        vec![
            pair(range_at(
                text,
                "#let double(x: 1)",
                "#let double(".len(),
                "x".len(),
            )),
            pair(range_at(text, "= x + x", 2, "x".len())),
            pair(range_at(text, "= x + x", 6, "x".len())),
            pair(range_at(text, "#double(x: 2)", "#double(".len(), "x".len())),
        ],
    );
    expect_rename(
        &mut state,
        &id,
        text,
        "#double(x: 2)",
        "#".len(),
        crate::bindings::TypstRenameKind::Ident,
        "double",
        vec![
            pair(range_at(
                text,
                "#let double(x: 1)",
                "#let ".len(),
                "double".len(),
            )),
            pair(range_at(text, "#double(x: 2)", "#".len(), "double".len())),
        ],
    );

    let same_name = "#let x(x: 1) = x\n\n#x(x: 2)\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_same_name");
    let _ = harness::compile_svg(&mut state, &id, same_name);
    expect_rename(
        &mut state,
        &id,
        same_name,
        "#let x(x: 1)",
        "#let x(".len(),
        crate::bindings::TypstRenameKind::Ident,
        "x",
        vec![
            pair(range_at(
                same_name,
                "#let x(x: 1)",
                "#let x(".len(),
                "x".len(),
            )),
            pair(range_at(same_name, "= x\n", "= ".len(), "x".len())),
            pair(range_at(same_name, "#x(x: 2)", "#x(".len(), "x".len())),
        ],
    );
    expect_rename(
        &mut state,
        &id,
        same_name,
        "#x(x: 2)",
        "#".len(),
        crate::bindings::TypstRenameKind::Ident,
        "x",
        vec![
            pair(range_at(same_name, "#let x(", "#let ".len(), "x".len())),
            pair(range_at(same_name, "#x(x: 2)", "#".len(), "x".len())),
        ],
    );
}

#[test]
fn rename_handles_destructuring_and_assignments() {
    let text = "#let x = 1\n#let y = 2\n#(x, y) = (3, 4)\n\n#x #y\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_destructure");
    let _ = harness::compile_svg(&mut state, &id, text);
    expect_rename(
        &mut state,
        &id,
        text,
        "#(x, y)",
        "#(".len(),
        crate::bindings::TypstRenameKind::Ident,
        "x",
        vec![
            pair(range_at(text, "#let x", "#let ".len(), "x".len())),
            pair(range_at(text, "#(x, y)", "#(".len(), "x".len())),
            pair(range_at(text, "#x #y", "#".len(), "x".len())),
        ],
    );

    let named = "#let (a: b) = (a: 1)\n\n#b\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_named_destructure");
    let _ = harness::compile_svg(&mut state, &id, named);
    assert!(state.rename_at(&id, cursor(named, "a: b", 0)).is_none());
    expect_rename(
        &mut state,
        &id,
        named,
        "a: b",
        "a: ".len(),
        crate::bindings::TypstRenameKind::Ident,
        "b",
        vec![
            pair(range_at(named, "a: b", "a: ".len(), "b".len())),
            pair(range_at(named, "#b\n", "#".len(), "b".len())),
        ],
    );
}

#[test]
fn rename_replaces_labels_without_delimiters() {
    let text = "= Intro <intro>\n\nSee @intro.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_label");
    let _ = harness::compile_svg(&mut state, &id, text);
    let expected = vec![
        pair(range_at(text, "<intro>", 1, "intro".len())),
        pair(range_at(text, "@intro", 1, "intro".len())),
    ];
    for (marker, offset) in [("<intro>", 1), ("@intro", 1)] {
        expect_rename(
            &mut state,
            &id,
            text,
            marker,
            offset,
            crate::bindings::TypstRenameKind::Label,
            "intro",
            expected.clone(),
        );
    }

    let dangling = "See @missing.\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_dangling_label");
    let _ = harness::compile_svg(&mut state, &id, dangling);
    assert!(
        state
            .rename_at(&id, cursor(dangling, "@missing", 1))
            .is_none()
    );
}

#[test]
fn rename_rejects_unsupported_targets() {
    let builtin = "#strong[\"Hi\"]\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_builtin");
    let _ = harness::compile_svg(&mut state, &id, builtin);
    assert!(
        state
            .rename_at(&id, cursor(builtin, "#strong", 1))
            .is_none()
    );

    let library = "#typbase.query(\"config\")\n\n#let color = theme.accent\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_library");
    let _ = harness::compile_svg(&mut state, &id, library);
    assert!(state.rename_at(&id, cursor(library, "query(", 2)).is_none());
    assert!(
        state
            .rename_at(&id, cursor(library, "theme.accent", 2))
            .is_none()
    );

    let prelude = "Note: #note.title\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_prelude");
    state.insert_source(&id, prelude.to_string());
    let _ = crate::renderer::paged::svg::render_svgs_by_items(
        &id,
        prelude,
        "#let note = (title: \"Target\")\n",
        None,
        &mut state,
    );
    assert!(
        state
            .rename_at(&id, cursor(prelude, "note.title", 2))
            .is_none()
    );

    let fields = "#let d = (a: 1)\n\n#d.a\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_fields");
    let _ = harness::compile_svg(&mut state, &id, fields);
    assert!(state.rename_at(&id, cursor(fields, "d.a", 2)).is_none());
    assert!(state.rename_at(&id, cursor(fields, "(a: 1)", 1)).is_none());
    expect_rename(
        &mut state,
        &id,
        fields,
        "#d.a",
        1,
        crate::bindings::TypstRenameKind::Ident,
        "d",
        vec![
            pair(range_at(fields, "#let d", "#let ".len(), "d".len())),
            pair(range_at(fields, "#d.a", "#".len(), "d".len())),
        ],
    );

    let math_field = "#let r = 1\n\n$arrow.r$\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_math_field");
    let _ = harness::compile_svg(&mut state, &id, math_field);
    assert!(
        state
            .rename_at(&id, cursor(math_field, "arrow.r", "arrow.".len()))
            .is_none()
    );
    expect_rename(
        &mut state,
        &id,
        math_field,
        "#let r",
        "#let ".len(),
        crate::bindings::TypstRenameKind::Ident,
        "r",
        vec![pair(range_at(
            math_field,
            "#let r",
            "#let ".len(),
            "r".len(),
        ))],
    );

    let imported = "#import \"/other/mod.typ\": helper\n\n#helper()\n";
    let mut state = harness::state();
    let other = state.create_file_id("other/mod.typ");
    state.insert_source(&other, String::from("#let helper() = 1\n"));
    let id = harness::page(&mut state, "rename_import");
    let _ = harness::compile_svg(&mut state, &id, imported);
    assert!(
        state
            .rename_at(&id, cursor(imported, "#helper", 2))
            .is_none()
    );
    assert!(
        state
            .rename_at(&id, cursor(imported, ": helper", 2))
            .is_none()
    );
}

#[test]
fn rename_validation_checks_identifiers_and_labels() {
    use crate::definition::valid_rename_name;

    for name in ["alpha", "_foo", "a-b", "café", "x1"] {
        assert!(valid_rename_name("ident", name), "ident {name:?}");
    }
    for name in [
        "", "1x", "a b", "alpha!", "_", "let", "none", "if", "and", "true", "a/b",
    ] {
        assert!(!valid_rename_name("ident", name), "ident {name:?}");
    }

    for name in ["intro", "fig:one", "a.b", "a-b", "a_b", "café"] {
        assert!(valid_rename_name("label", name), "label {name:?}");
    }
    for name in ["", "a b", "<x>", "@x", "a/b"] {
        assert!(!valid_rename_name("label", name), "label {name:?}");
    }
    assert!(!valid_rename_name("other", "alpha"));
}

#[test]
fn rename_offsets_are_utf16() {
    let text = "Hi 🚀\n#let alpha = 1\n\n#alpha\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_utf16");
    let _ = harness::compile_svg(&mut state, &id, text);
    expect_rename(
        &mut state,
        &id,
        text,
        "#alpha",
        "#".len(),
        crate::bindings::TypstRenameKind::Ident,
        "alpha",
        vec![
            pair(range_at(text, "#let alpha", "#let ".len(), "alpha".len())),
            pair(range_at(text, "#alpha", "#".len(), "alpha".len())),
        ],
    );
}

#[test]
fn rename_handles_math_identifiers() {
    let text = "#let abc = 1\n\n$abc$\n";
    let mut state = harness::state();
    let id = harness::page(&mut state, "rename_math");
    let _ = harness::compile_svg(&mut state, &id, text);
    expect_rename(
        &mut state,
        &id,
        text,
        "$abc$",
        "$".len(),
        crate::bindings::TypstRenameKind::Ident,
        "abc",
        vec![
            pair(range_at(text, "#let abc", "#let ".len(), "abc".len())),
            pair(range_at(text, "$abc$", "$".len(), "abc".len())),
        ],
    );
}
