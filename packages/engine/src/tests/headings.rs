//! Page outline reads top-level headings only. Heading inside raw, code, or
//! content block is text, not structure.

use crate::flatten::{extract_anchors, extract_headings};

fn outline(text: &str) -> Vec<(u8, String)> {
    extract_headings(text)
        .into_iter()
        .map(|heading| (heading.level, heading.title))
        .collect()
}

#[test]
fn reads_levels_and_strips_markup() {
    let text = "\
= One
== Two *bold*
=== `code` and _emph_
";
    let headings = outline(text);
    assert_eq!(headings, vec![
        (1, "One".to_string()),
        (2, "Two bold".to_string()),
        (3, "code and emph".to_string()),
    ]);
}

#[test]
fn ignores_nested_and_escaped_headings() {
    let text = "\
= Real

#[
  = Not a heading
]

```
= Not a heading either
```

#let x = [= Also nested]
";
    assert_eq!(outline(text), vec![(1, "Real".to_string())]);
}

#[test]
fn skips_a_heading_with_no_text() {
    assert!(outline("=\n\n==\n").is_empty());
}

#[test]
fn extracts_heading_and_label_anchors() {
    let text = "\
= Intro

== Intro

#figure(rect())[Caption] <plot>

= Custom <chosen>
";
    let anchors = extract_anchors(text);
    let summary: Vec<(&str, &str, Option<u8>)> = anchors
        .iter()
        .map(|anchor| (anchor.id.as_str(), anchor.kind.as_str(), anchor.level))
        .collect();
    assert_eq!(summary, vec![
        ("intro", "heading", Some(1)),
        ("intro-2", "heading", Some(2)),
        ("plot", "label", None),
        ("chosen", "heading", Some(1)),
    ]);
    assert_eq!(anchors[0].title, "Intro");
    assert_eq!(anchors[3].title, "Custom");
}

#[test]
fn slugifies_unicode_and_punctuation() {
    let text = "= Hello, World!\n\n= 日本語\n";
    let ids: Vec<String> = extract_anchors(text).into_iter().map(|anchor| anchor.id).collect();
    assert_eq!(ids, vec![String::from("hello-world"), String::from("日本語")]);
}

#[test]
fn ranges_are_utf16() {
    let text = "= 😀 Emoji\n\n== After\n";
    let headings = extract_headings(text);
    assert_eq!(headings.len(), 2);

    let first = &headings[0];
    assert_eq!(first.level, 1);
    assert_eq!(first.title, "😀 Emoji");
    assert_eq!(first.from, 0);
    // `= 😀 Emoji` is 10 UTF-16 units: marker, space, emoji (2), space, five letters.
    assert_eq!(first.to, 10);

    let second = &headings[1];
    assert_eq!(second.level, 2);
    assert_eq!(second.title, "After");
    assert_eq!(second.from, 12);
}
