//! Typst import and include path extraction for workspace path renames.
//!
//! Only string literal sources of `#import` and `#include` are returned.
//! Comments, raw blocks, and unrelated string literals never match. Ranges are
//! UTF-16 code units inside the quotes, matching CodeMirror and Loro text
//! positions.

use std::ops::Range;

use serde::{Deserialize, Serialize};
use tsify::Tsify;
use typst_syntax::{
    LinkedNode, SyntaxKind,
    ast::{Expr, ModuleImport},
};

use crate::flatten::utf16_offsets;

/// One `#import` or `#include` path string literal.
#[derive(Tsify, Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PathReference {
    /// `"import"` or `"include"`.
    pub kind: String,
    /// Decoded path string from the literal.
    pub specifier: String,
    /// UTF-16 range of the string contents inside the quotes.
    pub from: usize,
    pub to: usize,
    /// True when the path starts with `/`.
    pub absolute: bool,
}

struct RawPathReference {
    kind: &'static str,
    specifier: String,
    range: Range<usize>,
    absolute: bool,
}

/// Finds every `#import` and `#include` string path in `text`, sorted by
/// source position.
pub fn extract_path_references(text: &str) -> Vec<PathReference> {
    let root = typst_syntax::parse(text);
    extract_path_references_root(&root, text)
}

/// `extract_path_references` over a tree the caller already has.
pub fn extract_path_references_root(
    root: &typst_syntax::SyntaxNode,
    text: &str,
) -> Vec<PathReference> {
    let mut raw = Vec::new();
    let mut stack = vec![LinkedNode::new(root)];

    while let Some(node) = stack.pop() {
        let kind = match node.kind() {
            SyntaxKind::ModuleImport => {
                node.get()
                    .cast::<ModuleImport>()
                    .map(|import| ("import", import.source()))
            }
            SyntaxKind::ModuleInclude => {
                node.get()
                    .cast::<typst_syntax::ast::ModuleInclude>()
                    .map(|include| ("include", include.source()))
            }
            _ => None,
        };

        if let Some((kind, Expr::Str(specifier))) = kind
            && let Some(literal) = node
                .children()
                .find(|child| child.kind() == SyntaxKind::Str)
        {
            let range = literal.range();
            if range.end >= range.start + 2 {
                let specifier = specifier.get().to_string();
                let absolute = specifier.starts_with('/');
                raw.push(RawPathReference {
                    kind,
                    specifier,
                    range: range.start + 1..range.end - 1,
                    absolute,
                });
            }
        }

        for child in node.children() {
            stack.push(child);
        }
    }

    raw.sort_by_key(|reference| reference.range.start);
    let mut bytes = Vec::with_capacity(raw.len() * 2);
    for reference in &raw {
        bytes.push(reference.range.start);
        bytes.push(reference.range.end);
    }
    let utf16 = utf16_offsets(text, &bytes);

    raw.into_iter()
        .enumerate()
        .map(|(index, reference)| {
            PathReference {
                kind: reference.kind.to_string(),
                specifier: reference.specifier,
                from: utf16[index * 2],
                to: utf16[index * 2 + 1],
                absolute: reference.absolute,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_imports_and_includes() {
        let text = "#import \"/pages/a.typ\": a\n#include \"../lib/b.typ\"\n";
        let refs = extract_path_references(text);
        assert_eq!(refs.len(), 2);
        assert_eq!(refs[0].kind, "import");
        assert_eq!(refs[0].specifier, "/pages/a.typ");
        assert!(refs[0].absolute);
        assert_eq!(&text[refs[0].from..refs[0].to], "/pages/a.typ");
        assert_eq!(refs[1].kind, "include");
        assert_eq!(refs[1].specifier, "../lib/b.typ");
        assert!(!refs[1].absolute);
        assert_eq!(&text[refs[1].from..refs[1].to], "../lib/b.typ");
    }

    #[test]
    fn skips_comments_raw_blocks_and_plain_strings() {
        let text = concat!(
            "// #import \"/pages/comment.typ\": x\n",
            "/* #include \"/pages/block.typ\" */\n",
            "```typst\n#import \"/pages/raw.typ\": x\n```\n",
            "#let literal = \"/pages/literal.typ\"\n",
            "#include \"/pages/real.typ\"\n",
        );
        let refs = extract_path_references(text);
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].specifier, "/pages/real.typ");
        assert_eq!(refs[0].kind, "include");
    }

    #[test]
    fn returns_packages_and_renamed_imports() {
        let text = concat!(
            "#import \"@preview/mylib:1.0.0\": *\n",
            "#import \"../lib/cards.typ\" as cards\n",
        );
        let refs = extract_path_references(text);
        assert_eq!(refs.len(), 2);
        assert_eq!(refs[0].specifier, "@preview/mylib:1.0.0");
        assert!(!refs[0].absolute);
        assert_eq!(refs[1].specifier, "../lib/cards.typ");
    }

    #[test]
    fn ranges_are_utf16() {
        let text = "Héllo 🎉\n\n#import \"pages/é.typ\": x\n";
        let reference = &extract_path_references(text)[0];
        let units: Vec<u16> = text.encode_utf16().collect();
        let specifier = String::from_utf16(&units[reference.from..reference.to]).unwrap();
        assert_eq!(specifier, "pages/é.typ");
    }

    #[test]
    fn handles_escaped_string_contents() {
        let text = "#import \"pages/a\\u{2e}typ\": x\n";
        let reference = &extract_path_references(text)[0];
        assert_eq!(reference.specifier, "pages/a.typ");
        let units: Vec<u16> = text.encode_utf16().collect();
        let raw = String::from_utf16(&units[reference.from..reference.to]).unwrap();
        assert_eq!(raw, "pages/a\\u{2e}typ");
    }

    #[test]
    fn ignores_empty_and_unclosed_input() {
        assert!(extract_path_references("").is_empty());
        assert!(extract_path_references("#import ").is_empty());
    }
}
