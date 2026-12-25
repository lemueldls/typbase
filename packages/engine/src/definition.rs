//! Go-to-definition, current-document references, and symbol rename.
//!
//! These queries share Typst IDE's definition resolver so local scope, imports,
//! labels, and shadowing follow the compiler instead of a second parser. The
//! results are mapped back to raw UTF-16 ranges for the editor.

use std::ops::Range;

use typst::{
    World, WorldExt,
    foundations::{ClosureParamInfo, ParamInfo, Value},
    syntax::{
        FileId, LinkedNode, Side, Span, SyntaxKind, VirtualRoot,
        ast::{self, AstNode},
    },
};
use typst_ide::{Definition, NamedItem, analyze_expr};
use typst_syntax::Source;

use crate::{
    bindings::{TypstDefinition, TypstFileId, TypstRename, TypstRenameKind},
    source::SourceContext,
    state::TypstState,
};

#[derive(Clone, PartialEq, Eq)]
struct DefinitionTarget {
    file: FileId,
    range: Range<usize>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum IdentRole {
    Value,
    NamedArg,
    ParamName,
    Invalid,
}

impl TypstState {
    /// Plain-Rust core of [`Self::definition`].
    pub fn definition_at(
        &mut self,
        id: &TypstFileId,
        raw_cursor_utf16: usize,
        side: i8,
    ) -> Option<TypstDefinition> {
        let synth_id = self.source_context_map.get(id)?.synth_id;
        let raw_cursor = {
            let raw_source = self.source_context_map.get(id)?.raw_source(&self.world)?;
            Self::raw_cursor_byte(raw_source, raw_cursor_utf16)
        };

        let (main_id, parse_source) = self.ide_query_sources(id, raw_cursor)?;
        self.world.main_id = Some(main_id);

        let result = self.resolve_definition(id, &parse_source, raw_cursor, side);

        self.world.main_id = Some(synth_id);

        result
    }

    fn resolve_definition(
        &self,
        id: &TypstFileId,
        source: &Source,
        raw_cursor: usize,
        side: i8,
    ) -> Option<TypstDefinition> {
        let context = self.source_context_map.get(id)?;
        let cursor = context.map_raw_to_synth(raw_cursor, crate::source::Side::Before);
        let side = if side < 0 { Side::Before } else { Side::After };
        let root = LinkedNode::new(source.root());
        let leaf = root.leaf_at(cursor, side.clone())?;

        if leaf.kind() == SyntaxKind::Label || is_binding_declaration(&leaf) {
            let raw_lines = context.raw_source(&self.world)?.lines();
            let range = map_synth_range(context, &raw_lines, leaf.range())?;

            return Some(TypstDefinition::References { range });
        }

        let definition =
            typst_ide::definition(&self.world, context.recent_output(), source, cursor, side);

        let target = match definition {
            Some(Definition::Span(span)) => self.span_target(span),
            Some(Definition::File(file)) => return self.file_definition(file, 0),
            Some(Definition::Std(_)) => None,
            None if leaf.kind() == SyntaxKind::MathIdent => {
                self.math_binding_span(source, &leaf)
                    .and_then(|span| self.span_target(span))
            }
            None => None,
        };

        let target = target?;

        if (target.file == context.synth_id || target.file == context.ide_id)
            && target.range.start < context.index_map.prefix_len()
        {
            return None;
        }

        let target = self.normalize_target(context, target);
        if target.file == context.raw_id {
            if target.range.start >= target.range.end {
                return self.file_definition(context.synth_id, target.range.start);
            }
            let lines = context.raw_source(&self.world)?.lines();
            let start = lines.byte_to_utf16(target.range.start)?;
            let end = lines.byte_to_utf16(target.range.end)?;

            return Some(TypstDefinition::Local { range: start..end });
        }

        self.file_definition(target.file, target.range.start)
    }

    /// Plain-Rust core of [`Self::references`], scoped to the current note.
    pub fn references_at(
        &mut self,
        id: &TypstFileId,
        raw_cursor_utf16: usize,
    ) -> Vec<Range<usize>> {
        let Some(synth_id) = self
            .source_context_map
            .get(id)
            .map(|context| context.synth_id)
        else {
            return Vec::new();
        };
        let Some(raw_cursor) = self
            .source_context_map
            .get(id)
            .and_then(|context| context.raw_source(&self.world))
            .map(|source| Self::raw_cursor_byte(source, raw_cursor_utf16))
        else {
            return Vec::new();
        };
        let Some((main_id, parse_source)) = self.ide_query_sources(id, raw_cursor) else {
            return Vec::new();
        };

        self.world.main_id = Some(main_id);
        let result = self
            .resolve_references(id, &parse_source, main_id, raw_cursor)
            .unwrap_or_default();
        self.world.main_id = Some(synth_id);

        result
    }

    fn resolve_references(
        &self,
        id: &TypstFileId,
        source: &Source,
        main_id: FileId,
        raw_cursor: usize,
    ) -> Option<Vec<Range<usize>>> {
        let context = self.source_context_map.get(id)?;
        let cursor = context.map_raw_to_synth(raw_cursor, crate::source::Side::Before);
        let root = LinkedNode::new(source.root());
        let raw_source = context.raw_source(&self.world)?;
        let raw_text = raw_source.text();
        let raw_lines = raw_source.lines();

        for side in [Side::After, Side::Before] {
            let Some(leaf) = root.leaf_at(cursor, side) else {
                continue;
            };

            if let Some(label) = label_name(&leaf) {
                return Some(self.label_references(&raw_lines, source, context, &label));
            }

            if ident_role(&leaf) == IdentRole::Invalid {
                continue;
            }
            let Some(name) = identifier_name(&leaf) else {
                continue;
            };
            let Some(target) = self.resolve_identifier_target(context, source, main_id, &leaf)
            else {
                continue;
            };
            let target = self.normalize_target(context, target);

            return Some(self.collect_identifier_references(
                context, source, main_id, &raw_lines, raw_text, &target, &name,
            ));
        }

        None
    }

    /// Plain-Rust core of [`Self::rename`].
    pub fn rename_at(&mut self, id: &TypstFileId, raw_cursor_utf16: usize) -> Option<TypstRename> {
        let synth_id = self.source_context_map.get(id)?.synth_id;
        let raw_cursor = {
            let raw_source = self.source_context_map.get(id)?.raw_source(&self.world)?;
            Self::raw_cursor_byte(raw_source, raw_cursor_utf16)
        };

        let (main_id, parse_source) = self.ide_query_sources(id, raw_cursor)?;
        self.world.main_id = Some(main_id);

        let result = self.resolve_rename(id, &parse_source, main_id, raw_cursor);

        self.world.main_id = Some(synth_id);

        result
    }

    fn resolve_rename(
        &self,
        id: &TypstFileId,
        source: &Source,
        main_id: FileId,
        raw_cursor: usize,
    ) -> Option<TypstRename> {
        let context = self.source_context_map.get(id)?;
        let raw_source = context.raw_source(&self.world)?;
        let raw_text = raw_source.text();
        let raw_lines = raw_source.lines();
        let cursor = context.map_raw_to_synth(raw_cursor, crate::source::Side::Before);
        let root = LinkedNode::new(source.root());
        let leaf = [Side::After, Side::Before].into_iter().find_map(|side| {
            let leaf = root.leaf_at(cursor, side)?;
            is_rename_leaf(&leaf).then_some(leaf)
        })?;

        leaf_raw_bytes(context, raw_text, &leaf)?;

        if let Some(name) = label_name(&leaf) {
            label_name_raw_range(context, raw_text, &leaf, &name)?;
            let ranges = self.label_rename_ranges(context, source, raw_text, raw_lines, &name)?;

            return Some(TypstRename {
                kind: TypstRenameKind::Label,
                name,
                ranges: ranges
                    .into_iter()
                    .map(|range| [range.start, range.end])
                    .collect(),
            });
        }

        let name = identifier_name(&leaf)?;
        if ident_role(&leaf) == IdentRole::Invalid {
            return None;
        }

        let target = self.resolve_identifier_target(context, source, main_id, &leaf)?;
        let target_range = self.normalize_local_target(context, target)?;
        let target_leaf = root.leaf_at(
            context.map_raw_to_synth(target_range.start, crate::source::Side::After),
            Side::After,
        )?;
        if leaf_raw_bytes(context, raw_text, &target_leaf) != Some(target_range.clone())
            || identifier_name(&target_leaf).as_deref() != Some(name.as_str())
            || !is_binding_declaration(&target_leaf)
        {
            return None;
        }

        let target = DefinitionTarget {
            file: context.raw_id,
            range: target_range,
        };
        let ranges = self.collect_identifier_references(
            context, source, main_id, &raw_lines, raw_text, &target, &name,
        );
        if ranges.is_empty() {
            return None;
        }

        Some(TypstRename {
            kind: TypstRenameKind::Ident,
            name,
            ranges: ranges
                .into_iter()
                .map(|range| [range.start, range.end])
                .collect(),
        })
    }

    fn collect_identifier_references(
        &self,
        context: &SourceContext,
        source: &Source,
        main_id: FileId,
        raw_lines: &typst_syntax::Lines<String>,
        raw_text: &str,
        target: &DefinitionTarget,
        name: &str,
    ) -> Vec<Range<usize>> {
        let mut ranges = Vec::new();
        let mut stack = vec![LinkedNode::new(source.root())];
        while let Some(node) = stack.pop() {
            if node.children().next().is_none()
                && matches!(node.kind(), SyntaxKind::Ident | SyntaxKind::MathIdent)
                && node.get().leaf_text().as_str() == name
                && ident_role(&node) != IdentRole::Invalid
            {
                if let Some(candidate) =
                    self.resolve_identifier_target(context, source, main_id, &node)
                {
                    let candidate = self.normalize_target(context, candidate);
                    if candidate == *target {
                        if let Some(raw) = leaf_raw_bytes(context, raw_text, &node) {
                            if let (Some(start), Some(end)) = (
                                raw_lines.byte_to_utf16(raw.start),
                                raw_lines.byte_to_utf16(raw.end),
                            ) {
                                ranges.push(start..end);
                            }
                        }
                    }
                }
            }
            for child in node.children() {
                stack.push(child);
            }
        }
        ranges.sort_by_key(|range| range.start);
        ranges.dedup();
        ranges
    }

    fn resolve_identifier_target(
        &self,
        context: &SourceContext,
        source: &Source,
        main_id: FileId,
        leaf: &LinkedNode<'_>,
    ) -> Option<DefinitionTarget> {
        let name = identifier_name(leaf)?;
        match ident_role(leaf) {
            IdentRole::Invalid => return None,
            IdentRole::NamedArg => return self.resolve_named_arg_target(context, leaf, &name),
            IdentRole::ParamName | IdentRole::Value => {}
        }

        if is_binding_declaration(leaf) {
            return Some(DefinitionTarget {
                file: main_id,
                range: leaf.range(),
            });
        }

        match typst_ide::definition(
            &self.world,
            context.recent_output(),
            source,
            leaf.range().start,
            Side::After,
        ) {
            Some(Definition::Span(span)) => self.span_target(span),
            Some(Definition::Std(_) | Definition::File(_)) => None,
            None => {
                self.scope_binding_span(leaf, &name)
                    .and_then(|span| self.span_target(span))
            }
        }
    }

    fn resolve_named_arg_target(
        &self,
        context: &SourceContext,
        leaf: &LinkedNode<'_>,
        name: &str,
    ) -> Option<DefinitionTarget> {
        let named_node = leaf.parent()?;
        let named = named_node.get().cast::<ast::Named>()?;
        if named.name().span() != leaf.get().span() {
            return None;
        }
        let args_node = named_node.parent()?;
        let call_node = args_node.parent()?;
        let callee = if let Some(call) = call_node.get().cast::<ast::FuncCall>() {
            call_node.find(call.callee().span())?
        } else if let Some(call) = call_node.get().cast::<ast::MathCall>() {
            let span = match call.callee() {
                ast::MathAccess::MathIdent(ident) => ident.span(),
                ast::MathAccess::MathFieldAccess(access) => access.span(),
            };
            call_node.find(span)?
        } else {
            return None;
        };

        let value = analyze_expr(&self.world, &callee).into_iter().next()?.0;
        let Value::Func(func) = value else {
            return None;
        };
        for param in func.params() {
            let ParamInfo::Closure(spanned) = param else {
                continue;
            };
            let ClosureParamInfo::Named {
                name: param_name, ..
            } = &spanned.v
            else {
                continue;
            };
            if param_name.as_str() != name {
                continue;
            }
            let range = self.world.range(spanned.span)?;
            let target = DefinitionTarget {
                file: spanned.span.id()?,
                range,
            };
            let Some(raw) = self.normalize_local_target(context, target) else {
                continue;
            };
            let Some(end) = raw.start.checked_add(name.len()) else {
                continue;
            };
            let Some(raw_text) = context.raw_source(&self.world).map(|source| source.text()) else {
                continue;
            };
            if end <= raw.end && raw_text.get(raw.start..end) == Some(name) {
                return Some(DefinitionTarget {
                    file: context.raw_id,
                    range: raw.start..end,
                });
            }
        }

        None
    }

    fn label_rename_ranges(
        &self,
        context: &SourceContext,
        source: &Source,
        raw_text: &str,
        raw_lines: &typst_syntax::Lines<String>,
        name: &str,
    ) -> Option<Vec<Range<usize>>> {
        let mut ranges = Vec::new();
        let mut has_definition = false;
        let mut stack = vec![LinkedNode::new(source.root())];
        while let Some(node) = stack.pop() {
            if node.children().next().is_none()
                && label_name(&node).as_deref() == Some(name)
                && let Some(raw) = label_name_raw_range(context, raw_text, &node, name)
            {
                if node.kind() == SyntaxKind::Label {
                    has_definition = true;
                }
                let start = raw_lines.byte_to_utf16(raw.start)?;
                let end = raw_lines.byte_to_utf16(raw.end)?;
                ranges.push(start..end);
            }
            for child in node.children() {
                stack.push(child);
            }
        }
        if !has_definition {
            return None;
        }
        ranges.sort_by_key(|range| range.start);
        ranges.dedup();
        Some(ranges)
    }

    fn label_references(
        &self,
        raw_lines: &typst_syntax::Lines<String>,
        source: &Source,
        context: &SourceContext,
        label: &str,
    ) -> Vec<Range<usize>> {
        let mut ranges = Vec::new();
        let mut stack = vec![LinkedNode::new(source.root())];
        while let Some(node) = stack.pop() {
            if node.children().next().is_none() && label_name(&node).as_deref() == Some(label) {
                if let Some(raw) = map_synth_range(context, raw_lines, node.range()) {
                    ranges.push(raw);
                }
            }
            for child in node.children() {
                stack.push(child);
            }
        }
        ranges.sort_by_key(|range| range.start);
        ranges.dedup();
        ranges
    }

    fn math_binding_span(&self, source: &Source, leaf: &LinkedNode<'_>) -> Option<Span> {
        let name = source.text().get(leaf.range())?;
        self.scope_binding_span(leaf, name)
    }

    fn scope_binding_span(&self, leaf: &LinkedNode<'_>, name: &str) -> Option<Span> {
        typst_ide::named_items(&self.world, leaf.clone(), |item| {
            let (bound, span) = match item {
                NamedItem::Var(ident) | NamedItem::Fn(ident) => {
                    (ident.get().as_str(), ident.span())
                }
                NamedItem::Module(name, span, _) | NamedItem::Import(name, span, _) => {
                    (name.as_str(), span)
                }
            };
            (bound == name).then_some(span)
        })
    }

    fn span_target(&self, span: Span) -> Option<DefinitionTarget> {
        Some(DefinitionTarget {
            file: span.id()?,
            range: self.world.range(span)?,
        })
    }

    fn normalize_target(
        &self,
        context: &SourceContext,
        target: DefinitionTarget,
    ) -> DefinitionTarget {
        if target.file == context.raw_id {
            return target;
        }
        let raw = self.target_raw_range(context, target.file, target.range.clone());

        raw.map_or(target, |range| {
            DefinitionTarget {
                file: context.raw_id,
                range,
            }
        })
    }

    fn normalize_local_target(
        &self,
        context: &SourceContext,
        target: DefinitionTarget,
    ) -> Option<Range<usize>> {
        if is_generated_library_path(&display_path(target.file)) {
            return None;
        }
        if (target.file == context.synth_id || target.file == context.ide_id)
            && target.range.start < context.index_map.prefix_len()
        {
            return None;
        }
        if target.file == context.render_id && target.range.start < context.render_map.prefix_len()
        {
            return None;
        }
        let target = self.normalize_target(context, target);
        if target.file != context.raw_id || target.range.start >= target.range.end {
            return None;
        }
        let raw_text = context.raw_source(&self.world)?.text();
        raw_text.get(target.range.clone())?;

        Some(target.range)
    }

    fn target_raw_range(
        &self,
        context: &SourceContext,
        file: FileId,
        range: Range<usize>,
    ) -> Option<Range<usize>> {
        if file == context.raw_id {
            Some(range)
        } else if file == context.synth_id || file == context.ide_id {
            Some(context.map_synth_to_raw(range.start)..context.map_synth_to_raw(range.end))
        } else if file == context.render_id {
            Some(context.map_render_to_raw(range.start)..context.map_render_to_raw(range.end))
        } else {
            None
        }
    }

    fn file_definition(&self, file: FileId, offset: usize) -> Option<TypstDefinition> {
        let path = display_path(file);
        if is_generated_library_path(&path) {
            return None;
        }

        Some(TypstDefinition::File {
            path,
            line: self.line_for(file, offset),
        })
    }

    fn line_for(&self, file: FileId, offset: usize) -> usize {
        self.world
            .source(file)
            .ok()
            .and_then(|source| source.lines().byte_to_line(offset))
            .map_or(1, |line| line + 1)
    }
}

/// Whether `name` can replace a symbol of the given kind.
pub(crate) fn valid_rename_name(kind: &str, name: &str) -> bool {
    match kind {
        "ident" => is_valid_ident_name(name),
        "label" => typst_syntax::is_valid_label_literal_id(name),
        _ => false,
    }
}

fn is_valid_ident_name(name: &str) -> bool {
    name != "_" && typst_syntax::is_ident(name) && !is_keyword(name)
}

fn is_keyword(name: &str) -> bool {
    matches!(
        name,
        "none"
            | "auto"
            | "true"
            | "false"
            | "not"
            | "and"
            | "or"
            | "let"
            | "set"
            | "show"
            | "context"
            | "if"
            | "else"
            | "for"
            | "in"
            | "while"
            | "break"
            | "continue"
            | "return"
            | "import"
            | "include"
            | "as"
    )
}

fn is_rename_leaf(leaf: &LinkedNode<'_>) -> bool {
    matches!(
        leaf.kind(),
        SyntaxKind::Ident | SyntaxKind::MathIdent | SyntaxKind::Label | SyntaxKind::RefMarker
    )
}

fn ident_role(leaf: &LinkedNode<'_>) -> IdentRole {
    if is_field_name(leaf) {
        return IdentRole::Invalid;
    }
    let Some(parent) = leaf.parent() else {
        return IdentRole::Value;
    };
    let Some(named) = parent.get().cast::<ast::Named>() else {
        return IdentRole::Value;
    };
    if named.name().span() != leaf.get().span() {
        return IdentRole::Value;
    }

    match parent.parent_kind() {
        Some(SyntaxKind::Params) => IdentRole::ParamName,
        Some(SyntaxKind::Args | SyntaxKind::MathArgs) => IdentRole::NamedArg,
        _ => IdentRole::Invalid,
    }
}

fn is_field_name(leaf: &LinkedNode<'_>) -> bool {
    let span = leaf.get().span();
    let Some(parent) = leaf.parent() else {
        return false;
    };
    if let Some(access) = parent.get().cast::<ast::FieldAccess>() {
        return access.field().span() == span;
    }
    if let Some(access) = parent.get().cast::<ast::MathFieldAccess>() {
        return access.field().span() == span;
    }
    false
}

fn identifier_name(leaf: &LinkedNode<'_>) -> Option<String> {
    match leaf.kind() {
        SyntaxKind::Ident | SyntaxKind::MathIdent => Some(leaf.get().leaf_text().to_string()),
        _ => None,
    }
}

fn label_name(leaf: &LinkedNode<'_>) -> Option<String> {
    match leaf.kind() {
        SyntaxKind::Label => {
            let text = leaf.get().leaf_text();
            Some(
                text.strip_prefix('<')
                    .and_then(|text| text.strip_suffix('>'))
                    .unwrap_or(text)
                    .to_string(),
            )
        }
        SyntaxKind::RefMarker => {
            let text = leaf.get().leaf_text();
            Some(text.trim_start_matches('@').to_string())
        }
        _ => None,
    }
}

fn leaf_raw_bytes(
    context: &SourceContext,
    raw_text: &str,
    leaf: &LinkedNode<'_>,
) -> Option<Range<usize>> {
    if leaf.range().start < context.index_map.prefix_len() {
        return None;
    }
    let start = context.map_synth_to_raw(leaf.range().start);
    let end = context.map_synth_to_raw(leaf.range().end);
    let raw = raw_text.get(start..end)?;
    if raw != leaf.get().leaf_text().as_str() {
        return None;
    }
    Some(start..end)
}

fn label_name_raw_range(
    context: &SourceContext,
    raw_text: &str,
    leaf: &LinkedNode<'_>,
    name: &str,
) -> Option<Range<usize>> {
    if leaf.range().start < context.index_map.prefix_len() {
        return None;
    }
    let start = context.map_synth_to_raw(leaf.range().start);
    let end = context.map_synth_to_raw(leaf.range().end);
    let raw = raw_text.get(start..end)?;
    match leaf.kind() {
        SyntaxKind::Label => {
            if raw.strip_prefix('<')?.strip_suffix('>')? != name {
                return None;
            }
            Some(start + 1..end - 1)
        }
        SyntaxKind::RefMarker => {
            if raw.strip_prefix('@')? != name {
                return None;
            }
            Some(start + 1..end)
        }
        _ => None,
    }
}

fn is_binding_declaration(leaf: &LinkedNode<'_>) -> bool {
    let leaf_span = leaf.get().span();
    let mut current = leaf.parent().cloned();
    while let Some(node) = current {
        if let Some(binding) = node.get().cast::<ast::LetBinding>()
            && binding
                .kind()
                .bindings()
                .iter()
                .any(|ident| ident.span() == leaf_span)
        {
            return true;
        }
        if let Some(loop_node) = node.get().cast::<ast::ForLoop>()
            && loop_node
                .pattern()
                .bindings()
                .iter()
                .any(|ident| ident.span() == leaf_span)
        {
            return true;
        }
        if let Some(closure) = node.get().cast::<ast::Closure>() {
            if closure
                .name()
                .is_some_and(|ident| ident.span() == leaf_span)
            {
                return true;
            }
            for param in closure.params().children() {
                let bound = match param {
                    ast::Param::Pos(pattern) => {
                        pattern
                            .bindings()
                            .iter()
                            .any(|ident| ident.span() == leaf_span)
                    }
                    ast::Param::Named(named) => named.name().span() == leaf_span,
                    ast::Param::Spread(spread) => {
                        spread
                            .sink_ident()
                            .is_some_and(|ident| ident.span() == leaf_span)
                    }
                };
                if bound {
                    return true;
                }
            }
        }
        current = node.parent().cloned();
    }

    false
}

fn map_synth_range(
    context: &SourceContext,
    raw_lines: &typst_syntax::Lines<String>,
    range: Range<usize>,
) -> Option<Range<usize>> {
    let start = context.map_synth_to_raw(range.start);
    let end = context.map_synth_to_raw(range.end);
    Some(raw_lines.byte_to_utf16(start)?..raw_lines.byte_to_utf16(end)?)
}

fn display_path(file: FileId) -> String {
    match file.root() {
        VirtualRoot::Project => file.vpath().get_with_slash().to_string(),
        VirtualRoot::Package(spec) => {
            format!(
                "@{}/{}:{}{}",
                spec.namespace,
                spec.name,
                spec.version,
                file.vpath().get_with_slash()
            )
        }
    }
}

fn is_generated_library_path(path: &str) -> bool {
    path.starts_with("/typbase/lib") && path.ends_with(".typ")
}
