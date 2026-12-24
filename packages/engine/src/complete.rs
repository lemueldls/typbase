//! Completions for app stdlib string arguments and asset paths.

use serde::Deserialize;
use typst_syntax::{LinkedNode, Side, SyntaxKind, ast};

use crate::bindings::{TypstCompletion, TypstCompletionKind};

/// Query kinds from the stdlib module, with the summary shown in the
/// completion list. Keep in step with `parseQueryPath` in `@typbase/typing`.
const KINDS: &[(&str, &str)] = &[
    (
        "config",
        "Workspace name, home page id, and effective fonts.",
    ),
    (
        "pages",
        "All pages. Filter by id, category, tag, or language.",
    ),
    ("categories", "All page categories."),
    ("daily", "Daily notes. Filter by month, date, or tag."),
    (
        "backlinks",
        "Pages that link the page id used as the filter.",
    ),
    ("sections", "Page sections with source text."),
    ("content", "One page's metadata and text."),
    ("plugin-data", "One plugin instance's stored collections."),
];

/// Callout kinds from the stdlib module, with the summary shown in the list.
const CALLOUTS: &[(&str, &str)] = &[
    ("note", "Neutral note."),
    ("info", "Informational callout."),
    ("tip", "Helpful hint."),
    ("success", "Completed or positive result."),
    ("warning", "Caution."),
    ("danger", "Critical warning."),
    ("question", "Open question."),
    ("quote", "Quotation."),
];

/// Filter prefixes `parseQueryPath` understands, and the kind each one
/// belongs to. Kinds whose filter is a bare id (sections, content, backlinks,
/// plugin-data) have no static prefix to offer.
const FILTERS: &[(&str, &str, &str)] = &[
    ("pages", "by-id/", "One page by id."),
    ("pages", "by-category/", "Pages in one category."),
    ("pages", "by-tag/", "Pages with one tag."),
    ("pages", "by-lang/", "Pages in one language."),
    ("daily", "by-month/", "Daily notes in one YYYY-MM month."),
    ("daily", "by-date/", "One daily note by YYYY-MM-DD date."),
    ("daily", "by-tag/", "Daily notes with one tag."),
];

/// Workspace values supplied by the host for completion. Keys match
/// `workspaceCompletionData` in `apps/web/src/lib/typstCompletions.ts`.
#[derive(Debug, Default, Clone, Deserialize)]
pub(crate) struct CompletionData {
    #[serde(default)]
    pub(crate) pages: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) categories: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) tags: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) langs: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) months: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) dates: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) plugins: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) images: Vec<CompletionItem>,
    #[serde(default)]
    pub(crate) packages: Vec<String>,
    #[serde(default)]
    pub(crate) anchors: Vec<CompletionAnchor>,
    #[serde(default)]
    pub(crate) sources: Vec<CompletionItem>,
}

/// One anchor on a host page, offered after `#` in a `page-link` target.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct CompletionAnchor {
    #[serde(rename = "pageId")]
    pub(crate) page_id: String,
    pub(crate) label: String,
    pub(crate) value: String,
    #[serde(default)]
    pub(crate) kind: Option<String>,
}

/// One host value: label shown in the list, text inserted into the source, and
/// an optional detail line.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct CompletionItem {
    pub(crate) label: String,
    pub(crate) value: String,
    #[serde(default)]
    pub(crate) detail: Option<String>,
}

/// The call whose arguments are being completed.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Function {
    Query,
    PageLink,
    Embed,
    Callout,
    Image,
}

/// Which argument of the call the cursor is in.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Slot {
    /// The first positional query kind.
    Kind,
    /// The `filter:` argument of `query`.
    Filter,
    /// The first positional page id of `page-link` or `embed`.
    Page,
    /// The `kind:` argument of `callout`.
    CalloutKind,
    /// The first positional path of built-in `image`.
    Image,
}

/// How the selected value replaces the text at the cursor.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Insert {
    /// Inside a closed string: replace the contents and keep the closing quote.
    Closed,
    /// Inside an unfinished string: replace the contents and close the quote.
    Open,
}

/// Completions for a cursor inside a supported string argument, or `None`
/// when the cursor is somewhere this pass does not own.
pub(crate) fn argument_completions(
    root: &typst_syntax::SyntaxNode,
    text: &str,
    cursor: usize,
    current_path: Option<&str>,
    data: &CompletionData,
) -> Option<(usize, Vec<TypstCompletion>)> {
    let linked = LinkedNode::new(root);
    let leaf = linked.leaf_at(cursor, Side::Before)?;

    // `typst_ide` already declines to complete in comments. This pass must too,
    // because a comment leaf is trivia and the slot logic below would skip it.
    if matches!(
        leaf.kind(),
        SyntaxKind::LineComment | SyntaxKind::BlockComment
    ) {
        return None;
    }

    if let Some(completion) = import_path_completions(&leaf, text, cursor, current_path, data) {
        return Some(completion);
    }

    let call = ancestor(&leaf, SyntaxKind::FuncCall)?;
    let function = call_function(&call)?;
    let args = ancestor(&leaf, SyntaxKind::Args)?;
    let kind = match function {
        Function::Query => query_kind(&args),
        _ => None,
    };

    let (start, closed) = string_body(&leaf, cursor)?;
    let slot = string_slot(&leaf, &args, function)?;
    let insert = if closed { Insert::Closed } else { Insert::Open };

    if function == Function::PageLink && slot == Slot::Page {
        let body = text.get(start..cursor).unwrap_or("");
        if let Some((page_id, _)) = body.split_once('#')
            && !page_id.is_empty()
        {
            let from = start + page_id.len() + 1;
            let completions = data
                .anchors
                .iter()
                .filter(|anchor| anchor.page_id == page_id)
                .map(|anchor| {
                    TypstCompletion {
                        kind: if anchor.kind.as_deref() == Some("heading") {
                            TypstCompletionKind::Heading
                        } else {
                            TypstCompletionKind::Label
                        },
                        label: anchor.label.clone(),
                        apply: Some(anchor.value.clone()),
                        detail: None,
                    }
                })
                .collect();

            return Some((from, completions));
        }
    }

    build(slot, start, cursor, text, kind.as_deref(), insert, data)
}

/// Paths offered inside `#import "..."` and `#include "..."` strings.
fn import_path_completions(
    leaf: &LinkedNode,
    text: &str,
    cursor: usize,
    current_path: Option<&str>,
    data: &CompletionData,
) -> Option<(usize, Vec<TypstCompletion>)> {
    let inside_module_path = ancestor(leaf, SyntaxKind::ModuleImport).is_some()
        || ancestor(leaf, SyntaxKind::ModuleInclude).is_some();
    if !inside_module_path || data.sources.is_empty() {
        return None;
    }

    let (start, closed) = string_body(leaf, cursor)?;
    let typed = text.get(start..cursor).unwrap_or("");
    if typed.starts_with('@') {
        return None;
    }

    let insert = if closed { Insert::Closed } else { Insert::Open };
    let absolute = typed.starts_with('/');
    let current = current_path.map(|path| path.trim_start_matches('/'));
    let mut completions = Vec::new();

    for item in &data.sources {
        let target = item.value.trim_start_matches('/');
        if current == Some(target) {
            continue;
        }

        let value = if absolute {
            format!("/{target}")
        } else if let Some(current) = current {
            let relative = relative_path(current, target);
            if typed.starts_with("./") && !relative.starts_with("../") {
                format!("./{relative}")
            } else {
                relative
            }
        } else {
            target.to_string()
        };

        completions.push(TypstCompletion {
            kind: TypstCompletionKind::Path,
            label: value.clone(),
            apply: Some(match insert {
                Insert::Closed => value,
                Insert::Open => format!("{value}\""),
            }),
            detail: item.detail.clone(),
        });
    }

    (!completions.is_empty()).then_some((start, completions))
}

fn relative_path(current_path: &str, target: &str) -> String {
    let mut current: Vec<&str> = current_path.split('/').collect();
    current.pop();
    let target_parts: Vec<&str> = target.split('/').filter(|part| !part.is_empty()).collect();

    let common = current
        .iter()
        .zip(&target_parts)
        .take_while(|(left, right)| left == right)
        .count();

    let mut parts: Vec<&str> = Vec::new();
    parts.extend(std::iter::repeat_n("..", current.len() - common));
    parts.extend(target_parts[common..].iter().copied());

    if parts.is_empty() {
        target.to_string()
    } else {
        parts.join("/")
    }
}

fn build(
    slot: Slot,
    start: usize,
    cursor: usize,
    text: &str,
    kind: Option<&str>,
    insert: Insert,
    data: &CompletionData,
) -> Option<(usize, Vec<TypstCompletion>)> {
    let (from, completions) = match slot {
        Slot::Kind => (start, kind_completions(insert)),
        Slot::Filter => filter_completions(start, cursor, text, kind, insert, data)?,
        Slot::Page => (start, item_completions(&data.pages, insert)),
        Slot::CalloutKind => (start, callout_kind_completions(insert)),
        Slot::Image => (start, item_completions(&data.images, insert)),
    };

    (!completions.is_empty()).then_some((from, completions))
}

fn kind_completions(insert: Insert) -> Vec<TypstCompletion> {
    KINDS
        .iter()
        .map(|(label, detail)| completion(label, detail, insert, false))
        .collect()
}

fn callout_kind_completions(insert: Insert) -> Vec<TypstCompletion> {
    CALLOUTS
        .iter()
        .map(|(label, detail)| completion(label, detail, insert, false))
        .collect()
}

fn filter_completions(
    start: usize,
    cursor: usize,
    text: &str,
    kind: Option<&str>,
    insert: Insert,
    data: &CompletionData,
) -> Option<(usize, Vec<TypstCompletion>)> {
    let typed = text.get(start..cursor)?;

    // Prefixed filters. Once the user has typed the slash, complete the value
    // from the host list.
    let prefixed: &[(&str, &[CompletionItem])] = match kind {
        Some("pages") => {
            &[
                ("by-id", &data.pages),
                ("by-category", &data.categories),
                ("by-tag", &data.tags),
                ("by-lang", &data.langs),
            ]
        }
        Some("daily") => {
            &[
                ("by-month", &data.months),
                ("by-date", &data.dates),
                ("by-tag", &data.tags),
            ]
        }
        None => {
            &[
                ("by-id", &data.pages),
                ("by-category", &data.categories),
                ("by-tag", &data.tags),
                ("by-lang", &data.langs),
                ("by-month", &data.months),
                ("by-date", &data.dates),
                ("by-tag", &data.tags),
            ]
        }
        _ => &[],
    };

    for (prefix, items) in prefixed {
        if let Some(rest) = typed.strip_prefix(prefix)
            && rest.starts_with('/')
        {
            let from = start + prefix.len() + 1;
            let completions = item_completions(items, insert);

            return Some((from, completions));
        }
    }

    if typed.contains('/') {
        return None;
    }

    // Filters that take a bare id or date.
    match kind {
        Some("sections" | "backlinks") => {
            return Some((start, item_completions(&data.pages, insert)));
        }
        Some("content") => {
            let mut completions = item_completions(&data.pages, insert);
            completions.extend(item_completions(&data.dates, insert));

            return Some((start, completions));
        }
        Some("plugin-data") => {
            return Some((start, item_completions(&data.plugins, insert)));
        }
        _ => {}
    }

    // Static prefixes. The snippet placeholder makes the editor reopen the
    // list at the value position after the slash.
    let mut seen_labels: Vec<&str> = Vec::new();
    let completions = FILTERS
        .iter()
        .filter(|(filter_kind, ..)| kind.is_none_or(|kind| kind == *filter_kind))
        .filter(|(_, label, _)| {
            if seen_labels.contains(label) {
                false
            } else {
                seen_labels.push(label);
                true
            }
        })
        .map(|(filter_kind, label, detail)| {
            let detail = if kind.is_some() {
                (*detail).to_string()
            } else {
                format!("{detail} {filter_kind} queries.")
            };

            completion(label, &detail, insert, true)
        })
        .collect();

    Some((start, completions))
}

fn item_completions(items: &[CompletionItem], insert: Insert) -> Vec<TypstCompletion> {
    items
        .iter()
        .map(|item| {
            TypstCompletion {
                kind: TypstCompletionKind::Symbol,
                label: item.label.clone(),
                apply: Some(match insert {
                    Insert::Closed => item.value.clone(),
                    Insert::Open => format!("{}\"", item.value),
                }),
                detail: item.detail.clone(),
            }
        })
        .collect()
}

fn completion(label: &str, detail: &str, insert: Insert, snippet: bool) -> TypstCompletion {
    let placeholder = if snippet { "${}" } else { "" };

    TypstCompletion {
        kind: TypstCompletionKind::Symbol,
        label: label.to_string(),
        apply: Some(match insert {
            Insert::Closed => format!("{label}{placeholder}"),
            Insert::Open => format!("{label}{placeholder}\""),
        }),
        detail: Some(detail.to_string()),
    }
}

/// First ancestor of `leaf` with `kind`, including `leaf` itself.
fn ancestor<'a>(leaf: &LinkedNode<'a>, kind: SyntaxKind) -> Option<LinkedNode<'a>> {
    let mut node = Some(leaf.clone());
    while let Some(current) = node {
        if current.kind() == kind {
            return Some(current);
        }
        node = current.parent().cloned();
    }

    None
}

/// The named argument `leaf` is under, when it belongs to `args`.
fn named_arg<'a>(
    leaf: &LinkedNode<'a>,
    args: &LinkedNode<'a>,
    name: &str,
) -> Option<LinkedNode<'a>> {
    let mut node = Some(leaf.clone());
    while let Some(current) = node {
        if current.kind() == SyntaxKind::Named {
            let named = current.get().cast::<ast::Named>()?;
            if named.name().as_str() != name {
                return None;
            }

            let parent = current.parent()?;
            return (parent.kind() == SyntaxKind::Args && parent.offset() == args.offset())
                .then_some(current);
        }

        if current.kind() == SyntaxKind::Args {
            return None;
        }

        node = current.parent().cloned();
    }

    None
}

/// True when `leaf` sits in the first positional argument of `args`.
fn first_positional(leaf: &LinkedNode, args: &LinkedNode) -> bool {
    let mut node = leaf.clone();
    loop {
        let Some(parent) = node.parent().cloned() else {
            return false;
        };

        if parent.kind() == SyntaxKind::Args && parent.offset() == args.offset() {
            for child in args.children() {
                if child.index() == node.index() {
                    return true;
                }

                if !child.kind().is_trivia() && child.kind() == SyntaxKind::Comma {
                    return false;
                }
            }

            return false;
        }

        node = parent;
    }
}

/// The closed or unfinished string that contains the cursor, as the offset just
/// inside its opening quote and whether it has a closing quote.
fn string_body(leaf: &LinkedNode, cursor: usize) -> Option<(usize, bool)> {
    let text = leaf.get().leaf_text();
    if !text.starts_with('"') {
        return None;
    }

    let start = leaf.offset() + 1;
    if cursor < start {
        return None;
    }

    let closed = text.len() >= 2 && text.ends_with('"');
    let end = leaf.range().end - usize::from(closed);

    (cursor <= end).then_some((start, closed))
}

/// The kind from the first positional string, when it is already written.
fn query_kind(args: &LinkedNode) -> Option<String> {
    let args = args.get().cast::<ast::Args>()?;

    match args.items().next()? {
        ast::Arg::Pos(ast::Expr::Str(value)) => Some(value.get().to_string()),
        _ => None,
    }
}

fn call_function(call: &LinkedNode) -> Option<Function> {
    let call = call.get().cast::<ast::FuncCall>()?;

    match call.callee() {
        ast::Expr::Ident(ident) if ident.as_str() == "image" => Some(Function::Image),
        ast::Expr::FieldAccess(access) => {
            let ast::Expr::Ident(target) = access.target() else {
                return None;
            };

            if target.as_str() != "typbase" {
                return None;
            }

            match access.field().as_str() {
                "query" => Some(Function::Query),
                "page-link" => Some(Function::PageLink),
                "embed" => Some(Function::Embed),
                "callout" => Some(Function::Callout),
                _ => None,
            }
        }
        _ => None,
    }
}

fn string_slot(leaf: &LinkedNode, args: &LinkedNode, function: Function) -> Option<Slot> {
    if function == Function::Query && named_arg(leaf, args, "filter").is_some() {
        return Some(Slot::Filter);
    }

    if function == Function::Callout {
        return named_arg(leaf, args, "kind").map(|_| Slot::CalloutKind);
    }

    if !first_positional(leaf, args) {
        return None;
    }

    match function {
        Function::Query => Some(Slot::Kind),
        Function::PageLink | Function::Embed => Some(Slot::Page),
        Function::Image => Some(Slot::Image),
        Function::Callout => None,
    }
}
