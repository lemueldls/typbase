//! Standard library documentation lookup for Mod+click.

use typst::{
    World,
    foundations::{Repr, Value},
    syntax::{LinkedNode, Side, SyntaxKind, SyntaxMode},
};
use typst_ide::{Definition, NamedItem};
use typst_syntax::Source;

use crate::{
    bindings::{TypstDocs, TypstDocsDefinition, TypstDocsParam, TypstFileId},
    renderer::html::document::render_html_ctx,
    source::{RenderTarget, SynthLayout, SynthResult, sync_source_state_with_layout},
    state::TypstState,
};

/// Documentation-only helpers used by the Typst standard library docs markup.
const DOCS_PRELUDE: &str = r#"
#let short-or-long(short, long) = long

#let docs-table(header, ..args) = table(
  columns: header.children.len(),
  inset: 6pt,
  stroke: 0.5pt + theme.border,
  table.hline(stroke: 0.75pt + theme.border, position: bottom),
  table.header(..header.children.map(cell => table.cell(
    inset: (bottom: 0.5em, rest: 4pt),
    strong(cell.body),
  ))),
  ..args,
)

#let example(it, title: none, ..args) = {
  let display = ""
  let compile = ""
  for line in it.text.split("\n") {
    if not line.starts-with(">>>") {
      let shown = if line.starts-with("<<< ") { line.slice(4) } else { line }
      display += shown
      display += "\n"
    }
    if not line.starts-with("<<< ") {
      let compiled = if line.starts-with(">>>") { line.slice(3) } else { line }
      compile += compiled
      compile += "\n"
    }
  }

  let title-el = if title != none {
    html.elem("div", attrs: (class: "docs-example-title"), strong(title))
  } else { [] }

  html.elem(
    "div",
    attrs: (
      class: "docs-example",
      "data-docs-example": "",
      "data-docs-code": compile,
    ),
    [#title-el #raw(display, lang: "typst", block: true)],
  )
}

#show raw.where(lang: "example"): it => example(it)
"#;

impl TypstState {
    /// Plain-Rust core of [`Self::builtin_docs`].
    pub fn builtin_docs_at(
        &mut self,
        id: &TypstFileId,
        raw_cursor_utf16: usize,
        side: i8,
    ) -> Option<TypstDocs> {
        let synth_id = self.source_context_map.get(id)?.synth_id;
        let raw_cursor = {
            let raw_source = self.source_context_map.get(id)?.raw_source(&self.world)?;
            Self::raw_cursor_byte(raw_source, raw_cursor_utf16)
        };

        let (main_id, parse_source) = self.ide_query_sources(id, raw_cursor)?;
        self.world.main_id = Some(main_id);

        let result = self.resolve_builtin_docs(id, &parse_source, raw_cursor, side);

        self.world.main_id = Some(synth_id);

        result
    }

    fn resolve_builtin_docs(
        &self,
        id: &TypstFileId,
        source: &Source,
        raw_cursor: usize,
        side: i8,
    ) -> Option<TypstDocs> {
        let context = self.source_context_map.get(id)?;
        let synth_cursor = context.map_raw_to_synth(raw_cursor, crate::source::Side::Before);
        let side = if side == -1 {
            Side::Before
        } else {
            Side::After
        };

        let root = LinkedNode::new(source.root());
        let leaf = root.leaf_at(synth_cursor, side.clone())?;
        let definition = if let Some(document) = context.html_document.as_ref() {
            typst_ide::definition(&self.world, Some(document), source, synth_cursor, side.clone())
        } else {
            typst_ide::definition(
                &self.world,
                context.paged_document.as_ref(),
                source,
                synth_cursor,
                side.clone(),
            )
        };
        let value = match definition {
            Some(Definition::Std(value)) => value,
            // typst-ide's definition matcher casts identifiers to `ast::Ident`,
            // which rejects math idents even when they resolve to std functions.
            _ if leaf.kind() == SyntaxKind::MathIdent => {
                let name = source.text().get(leaf.range())?;
                let shadowed = typst_ide::named_items(&self.world, leaf.clone(), |item| {
                    let bound = match item {
                        NamedItem::Var(ident) | NamedItem::Fn(ident) => ident.get().as_str(),
                        NamedItem::Module(name, ..) | NamedItem::Import(name, ..) => name.as_str(),
                    };
                    (bound == name).then_some(())
                })
                .is_some();
                if shadowed {
                    return None;
                }

                let library = self.world.library();
                library
                    .math
                    .scope()
                    .get(name)
                    .or_else(|| library.global.scope().get(name))?
                    .read()
                    .clone()
            }
            _ => return None,
        };

        let docs = value.docs()?.trim();
        if docs.is_empty() {
            return None;
        }

        let range = leaf.range();
        let raw_start = context.map_synth_to_raw(range.start);
        let raw_end = context.map_synth_to_raw(range.end);
        let raw_source = context.raw_source(&self.world)?;
        let lines = raw_source.lines();
        let start = lines.byte_to_utf16(raw_start)?;
        let end = lines.byte_to_utf16(raw_end)?;
        let leaf_name = source.text().get(range.clone())?.to_string();

        let (name, title, params): (String, String, Box<[TypstDocsParam]>) = match &value {
            Value::Func(func) => {
                let name = func.name().unwrap_or(&leaf_name).to_string();
                let title = func.title().unwrap_or(&name).to_string();

                (name, title, collect_params(func))
            }
            Value::Type(ty) => {
                (
                    ty.short_name().to_string(),
                    ty.title().to_string(),
                    Vec::new().into_boxed_slice(),
                )
            }
            _ => return None,
        };

        let library = self.world.library();
        let scope = if leaf.mode_after() == Some(SyntaxMode::Math) {
            library.math.scope()
        } else {
            library.global.scope()
        };
        let category = scope.get(&name).and_then(|binding| binding.category());
        let url = category.map(|category| {
            format!(
                "https://typst.app/docs/reference/{}/{}/",
                category.name(),
                name
            )
        });

        Some(TypstDocs {
            start,
            end,
            name: leaf_name,
            title,
            docs: docs.to_string(),
            html: None,
            params,
            definitions: None,
            url,
        })
    }

    /// Resolves docs at a raw cursor and renders their markup to HTML.
    pub fn builtin_docs_html_at(
        &mut self,
        id: &TypstFileId,
        raw_cursor_utf16: usize,
        side: i8,
    ) -> Option<TypstDocs> {
        let mut docs = self.builtin_docs_at(id, raw_cursor_utf16, side)?;
        let library = self.world.library();
        let value = library
            .global
            .scope()
            .get(&docs.name)
            .or_else(|| library.math.scope().get(&docs.name))?
            .read()
            .clone();
        let mut definitions = collect_definitions(&value);
        let space_id = self.source_context_map.get(id)?.space_id.clone();
        let docs_id = self.create_source_id("typbase/builtin-docs", space_id);

        docs.html = Some(self.render_docs_snippet(&docs_id, &docs.docs));
        for param in docs.params.iter_mut() {
            param.html = Some(self.render_docs_snippet(&docs_id, &param.docs));
        }
        for definition in definitions.iter_mut() {
            definition.html = Some(self.render_docs_snippet(&docs_id, &definition.docs));
            for param in definition.params.iter_mut() {
                param.html = Some(self.render_docs_snippet(&docs_id, &param.docs));
            }
        }
        docs.definitions = Some(definitions);

        Some(docs)
    }

    fn render_docs_snippet(&mut self, docs_id: &TypstFileId, markup: &str) -> String {
        if markup.trim().is_empty() {
            return String::new();
        }

        let source = prepare_docs_markup(markup);
        let previous_main = self.world.main_id;
        let SynthResult { blocks, .. } = sync_source_state_with_layout(
            docs_id,
            &source,
            DOCS_PRELUDE,
            RenderTarget::Html,
            SynthLayout::document(false),
            self,
        );
        let html = {
            let mut ctx = self.render_context(docs_id).unwrap();
            let (document, _diagnostics) = render_html_ctx(&mut ctx, &blocks, false);
            document.as_deref().map(body_inner_html).unwrap_or_default()
        };
        self.world.main_id = previous_main;

        html
    }

    /// Renders one standard library example snippet to an HTML fragment.
    pub fn render_example_html(&mut self, id: &TypstFileId, code: &str) -> Option<String> {
        if code.trim().is_empty() {
            return None;
        }

        let space_id = self.source_context_map.get(id)?.space_id.clone();
        let example_id = self.create_source_id("typbase/builtin-docs-example", space_id);
        let previous_main = self.world.main_id;
        let SynthResult { blocks, .. } = sync_source_state_with_layout(
            &example_id,
            code,
            "",
            RenderTarget::Html,
            SynthLayout::document(false),
            self,
        );
        let (html, diagnostics) = {
            let mut ctx = self.render_context(&example_id).unwrap();
            let (document, diagnostics) = render_html_ctx(&mut ctx, &blocks, true);
            (document.as_deref().map(body_inner_html), diagnostics)
        };
        self.world.main_id = previous_main;

        if diagnostics.iter().any(|diagnostic| {
            matches!(
                diagnostic.severity,
                crate::bindings::TypstDiagnosticSeverity::Error
            )
        }) {
            return None;
        }

        let html = html?;
        (!html.trim().is_empty()).then_some(html)
    }
}

fn collect_params(func: &typst::foundations::Func) -> Box<[TypstDocsParam]> {
    func.params()
        .map(|param| {
            TypstDocsParam {
                name: param.name().unwrap_or_default().to_string(),
                docs: param
                    .to_native()
                    .map(|native| native.docs.to_string())
                    .unwrap_or_default(),
                html: None,
                required: param.required(),
                positional: param.positional(),
                named: param.named(),
                variadic: param.variadic(),
                default: param.default().map(|value| value.repr().to_string()),
            }
        })
        .collect::<Box<[_]>>()
}

fn collect_definitions(value: &Value) -> Box<[TypstDocsDefinition]> {
    let scope = match value {
        Value::Func(func) => func.scope(),
        Value::Type(ty) => Some(ty.scope()),
        _ => None,
    };
    let Some(scope) = scope else {
        return Vec::new().into_boxed_slice();
    };

    scope
        .iter()
        .filter_map(|(name, binding)| {
            let value = binding.read();
            match value {
                Value::Func(func) => {
                    let docs = func.docs().unwrap_or_default().to_string();
                    Some(TypstDocsDefinition {
                        name: name.to_string(),
                        title: func.title().unwrap_or(name).to_string(),
                        docs,
                        html: None,
                        params: collect_params(func),
                    })
                }
                Value::Type(ty) => {
                    Some(TypstDocsDefinition {
                        name: name.to_string(),
                        title: ty.title().to_string(),
                        docs: ty.docs().to_string(),
                        html: None,
                        params: Vec::new().into_boxed_slice(),
                    })
                }
                _ => None,
            }
        })
        .collect::<Box<[_]>>()
}

fn body_inner_html(document: &str) -> String {
    let Some(body_start) = document.find("<body") else {
        return document.to_string();
    };
    let Some(tag_end) = document[body_start..].find('>') else {
        return document.to_string();
    };
    let content_start = body_start + tag_end + 1;
    let Some(content_end) = document.rfind("</body>") else {
        return document[content_start..].to_string();
    };

    document[content_start..content_end].to_string()
}

/// Converts docs references into compilable Typst without touching raw blocks.
fn prepare_docs_markup(raw: &str) -> String {
    let mut lines = Vec::new();
    let mut fence: Option<usize> = None;

    for line in raw.split('\n') {
        if let Some(length) = fence {
            if fence_length(line).is_some_and(|run| run >= length) {
                fence = None;
            }
            lines.push(line.to_string());
            continue;
        }

        if let Some(length) = fence_length(line) {
            fence = Some(length);
            lines.push(line.to_string());
            continue;
        }

        lines.push(replace_doc_references(line));
    }

    lines.join("\n")
}

fn fence_length(line: &str) -> Option<usize> {
    let text = line.trim_start();
    let length = text.bytes().take_while(|byte| *byte == b'`').count();
    if length < 3 {
        return None;
    }

    // A run that closes on the same line is inline raw, not a block fence.
    if text[length..].contains('`') {
        return None;
    }

    Some(length)
}

fn replace_doc_references(line: &str) -> String {
    let chars: Vec<(usize, char)> = line.char_indices().collect();
    let mut out = String::with_capacity(line.len());
    let mut index = 0;
    let mut raw_fence: Option<usize> = None;
    let mut in_string = false;
    let mut escaped = false;
    let mut previous: Option<char> = None;

    while index < chars.len() {
        let (byte, ch) = chars[index];

        if let Some(length) = raw_fence {
            if ch == '`' {
                let mut run = 1;
                while index + run < chars.len() && chars[index + run].1 == '`' {
                    run += 1;
                }
                for _ in 0..run {
                    out.push('`');
                }
                index += run;
                if run >= length {
                    raw_fence = None;
                }
                previous = Some('`');
                continue;
            }

            out.push(ch);
            index += 1;
            previous = Some(ch);
            continue;
        }

        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            index += 1;
            previous = Some(ch);
            continue;
        }

        if ch == '`' {
            let mut run = 1;
            while index + run < chars.len() && chars[index + run].1 == '`' {
                run += 1;
            }
            for _ in 0..run {
                out.push('`');
            }
            index += run;
            raw_fence = Some(run);
            previous = Some('`');
            continue;
        }

        if ch == '"' {
            in_string = true;
            out.push(ch);
            index += 1;
            previous = Some(ch);
            continue;
        }

        if ch == '@' && !previous.is_some_and(char::is_alphanumeric) {
            if let Some((consumed, replacement)) = parse_doc_reference(&line[byte..]) {
                out.push_str(&replacement);
                let next = byte + consumed;
                index = chars.partition_point(|(offset, _)| *offset < next);
                previous = None;
                continue;
            }
        }

        out.push(ch);
        index += 1;
        previous = Some(ch);
    }

    out
}

fn parse_doc_reference(rest: &str) -> Option<(usize, String)> {
    let bytes = rest.as_bytes();
    if bytes.len() < 2 || bytes[0] != b'@' {
        return None;
    }

    let mut end = 1;
    while end < bytes.len() {
        let byte = bytes[end];
        if byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-') {
            end += 1;
        } else if matches!(byte, b'.' | b':')
            && bytes
                .get(end + 1)
                .is_some_and(|next| next.is_ascii_alphanumeric() || *next == b'_')
        {
            end += 1;
        } else {
            break;
        }
    }
    if end == 1 {
        return None;
    }

    let target = &rest[1..end];
    let mut consumed = end;

    if bytes.get(end) == Some(&b'[') {
        let mut depth = 0usize;
        let mut close = end;
        while close < bytes.len() {
            match bytes[close] {
                b'[' => depth += 1,
                b']' => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            close += 1;
        }

        if depth == 0 && close < bytes.len() {
            let label = &rest[end + 1..close];
            if !label.is_empty() {
                return Some((close + 1, label.to_string()));
            }
            consumed = close + 1;
        }
    }

    Some((consumed, format!("`{target}`")))
}

#[cfg(test)]
mod tests {
    use super::prepare_docs_markup;

    #[test]
    fn docs_markup_expands_references_outside_raw() {
        let output = prepare_docs_markup(
            "Use @figure.placement[`placement`] and @bytes, `@no` and \"@no\".",
        );

        assert_eq!(output, "Use `placement` and `bytes`, `@no` and \"@no\".");
    }

    #[test]
    fn docs_markup_leaves_raw_fences_untouched() {
        let source = "```example\n>>> #let hidden = 1\n<<< #let shown = 1\n@here\n```\n@outside\n";
        let output = prepare_docs_markup(source);

        assert_eq!(
            output,
            "```example\n>>> #let hidden = 1\n<<< #let shown = 1\n@here\n```\n`outside`\n"
        );
    }
}
