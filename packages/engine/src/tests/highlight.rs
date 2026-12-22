use typst_syntax::{LinkedNode, parse};

use crate::state::highlight_class;

fn classes(text: &str) -> Vec<(String, &'static str)> {
    let root = parse(text);
    let mut found = Vec::new();
    let mut stack = vec![LinkedNode::new(&root)];

    while let Some(node) = stack.pop() {
        if let Some(class) = highlight_class(&node) {
            found.push((node.leaf_text().to_string(), class.css_class()));
        }
        stack.extend(node.children());
    }

    found
}

fn has(classes: &[(String, &str)], text: &str, class: &str) -> bool {
    classes
        .iter()
        .any(|(leaf, tag)| leaf == text && *tag == class)
}

fn tagged(classes: &[(String, &str)], text: &str) -> bool {
    classes.iter().any(|(leaf, _)| leaf == text)
}

#[test]
fn heading_markers_get_their_own_class() {
    let found = classes("== Heading");

    assert!(has(&found, "==", "typ-heading-marker"));
    assert!(found.iter().any(|(_, class)| *class == "typ-heading"));
}

#[test]
fn math_numbers_get_the_number_tag() {
    let found = classes("$x + 42$");
    assert!(has(&found, "42", "typ-num"));
    assert!(!has(&found, "x", "typ-num"));
}

#[test]
fn markup_numbers_stay_untagged() {
    assert!(!has(&classes("42"), "42", "typ-num"));
}

#[test]
fn single_letter_variables_get_the_variable_class() {
    assert!(has(&classes("$x$"), "x", "typ-math-var"));
}

#[test]
fn math_operators_and_brackets_stay_untagged() {
    let found = classes("$x + (y) [z] {w} = 2, 3; !$");

    for leaf in ["+", "(", ")", "[", "]", "{", "}", "=", ",", ";", "!"] {
        assert!(!tagged(&found, leaf), "{leaf} should stay untagged");
    }
}

#[test]
fn multi_letter_math_names_keep_their_tag() {
    assert!(has(&classes("$sin x$"), "sin", "typ-pol"));
}

#[test]
fn code_highlight_html_tags_functions_and_strings() {
    let html = crate::state::highlight_code_html("rgb(\"#ff4136\")");

    assert!(html.contains("class=\"typ-func\">rgb</span>"));
    assert!(html.contains("class=\"typ-str\">&quot;#ff4136&quot;</span>"));
}

#[test]
fn code_highlight_html_keeps_module_reprs_as_text() {
    assert_eq!(
        crate::state::highlight_code_html("<module>"),
        "<code><span class=\"typ-mod\">&lt;module&gt;</span></code>",
    );
    assert_eq!(
        crate::state::highlight_code_html("<module global>"),
        "<code><span class=\"typ-mod\">&lt;module global&gt;</span></code>",
    );
}
