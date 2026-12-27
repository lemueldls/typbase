//! The document prelude: the app's Typst stdlib module and the style block
//! every compile prepends.

use indoc::formatdoc;
use wasm_bindgen::prelude::*;

use crate::{bindings::TypstFileId, source::RenderTarget, state::TypstState, theme::ThemeColors};

/// Effective font families for one document style.
#[derive(Clone, Debug)]
pub(crate) struct FontFamilies {
    pub(crate) text: String,
    pub(crate) math: String,
    pub(crate) code: String,
}

impl FontFamilies {
    pub(crate) fn resolve(text: &str, math: Option<&str>, code: Option<&str>) -> Self {
        Self {
            text: text.to_owned(),
            math: math.unwrap_or(text).to_owned(),
            code: code.unwrap_or(text).to_owned(),
        }
    }
}

const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

fn feed_font_hash(mut hash: u64, value: &str) -> u64 {
    hash ^= 0xff;
    hash = hash.wrapping_mul(FNV_PRIME);
    for byte in value.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    hash
}

/// Virtual path of the generated stdlib module for one style.
pub(crate) fn typbase_lib_path(theme: &ThemeColors, fonts: &FontFamilies) -> String {
    let mut hash = theme.hash();
    for value in [&fonts.text, &fonts.math, &fonts.code] {
        hash = feed_font_hash(hash, value);
    }

    format!("typbase/lib-{hash:016x}.typ")
}

fn typst_string(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

// The stdlib module body, generated with a theme's colors as `theme` and the
// effective families as `fonts`. The per-style file is inserted into the world
// and imported by the generated prelude as `typbase`, which also imports
// `theme` and `fonts` from it.
//
// Paths are root-absolute so the same source compiles both in the wasm world
// and in a plain Typst project rooted at the workspace (see `typbase/`).
const TYPBASE_LIB_BODY: &str = r##"
// Queries the workspace for data.
#let query(
  /// The workspace data to load. One of `config`, `pages`, `categories`,
  /// `daily`, `backlinks`, `sections`, `content`, or `plugin-data`.
  kind,
  /// Optional filter, such as `by-id/<page-id>`, `by-category/<category-id>`,
  /// `by-tag/<tag>`, `by-lang/<bcp47>`, `by-month/<YYYY-MM>`, or
  /// `by-date/<YYYY-MM-DD>`. The value after the first slash is percent-encoded.
  filter: none,
) = {
  let encode = value => {
    let digits = "0123456789ABCDEF"
    let out = ""
    for byte in bytes(value) {
      let unreserved = (
        (byte >= 48 and byte <= 57)
          or (byte >= 65 and byte <= 90)
          or (byte >= 97 and byte <= 122)
          or byte == 45
          or byte == 46
          or byte == 95
          or byte == 126
      )
      if unreserved {
        out += str.from-unicode(byte)
      } else {
        out += "%" + digits.at(calc.quo(byte, 16)) + digits.at(calc.rem(byte, 16))
      }
    }
    out
  }
  let target = if filter == none {
    "/typbase/query/" + kind + ".json"
  } else {
    let parts = str(filter).split("/")
    let path = if parts.len() > 1 {
      parts.at(0) + "/" + encode(parts.slice(1).join("/"))
    } else {
      encode(parts.at(0))
    }
    "/typbase/query/" + kind + "/" + path + ".json"
  }
  json(target)
}

// A link to another page. Supports heading or label anchor.
#let page-link(
  /// The target page id, optionally followed by `#anchor`, or `none` for an
  /// empty link.
  page-id,
  /// Link text. Defaults to the target page's title.
  body: none,
  /// A trailing content block, used instead of `body` when present.
  ..rest,
) = {
  let body = rest.pos().at(0, default: body)
  let target = if page-id == none { "none" } else { str(page-id) }
  let parts = target.split("#")
  let id = parts.at(0, default: target)
  let anchor = parts.at(1, default: none)
  let meta = json("/typbase/query/pages/by-id/" + id + ".json")
  if meta == none {
    if body == none [none] else [#body]
  } else {
    let url = "typbase://page/" + id + if anchor == none or anchor == "" { "" } else { "#" + anchor }
    if body == none [#link(url)[#meta.title]] else [#link(url)[#body]]
  }
}

// Includes another page's raw source in place.
#let embed(
  /// The page id to include, or `none` for nothing.
  id,
) = if id == none { [] } else { include("/typbase/src/" + str(id) + ".typ") }

// A semantic callout block.
#let callout(
  /// Callout kind, such as `note`, `tip`, `warning`, `danger`, `question`, or
  /// `quote`. Unknown kinds render with the neutral note style.
  kind: "note",
  /// Optional title shown above the body.
  title: none,
  /// The callout body.
  body,
) = {
  let kind = str(kind)
  if sys.inputs.at("target", default: "") == "html" {
    let content = if title == none {
      body
    } else {
      html.elem("div", attrs: (class: "callout-title"), title) + body
    }
    html.elem(
      "aside",
      attrs: (
        class: "callout callout-" + kind,
        "data-callout": kind,
        role: "note",
      ),
      content,
    )
  } else {
    let kind-colors = (
      note: (accent: palette.accent, soft: palette.accent-soft),
      info: (accent: palette.info, soft: palette.info-soft),
      tip: (accent: palette.ok, soft: palette.ok-soft),
      success: (accent: palette.ok, soft: palette.ok-soft),
      warning: (accent: palette.warning, soft: palette.warning-soft),
      danger: (accent: palette.danger, soft: palette.danger-soft),
      question: (accent: palette.violet, soft: palette.surface-2),
      quote: (accent: palette.text-secondary, soft: palette.surface-2),
    )
    let colors = kind-colors.at(kind, default: kind-colors.note)
    block(
      width: 100%,
      fill: colors.soft,
      stroke: (left: 2.5pt + colors.accent),
      inset: (left: 0.8em, right: 0.6em, top: 0.5em, bottom: 0.5em),
      above: 1em,
      below: 1em,
      {
        if title != none {
          text(weight: 700, fill: colors.accent, title)
          v(0.35em, weak: true)
        }
        body
      },
    )
  }
}

// A named block for app-side consumers.
#let section(
  /// Section kind, used by app-side consumers.
  kind: none,
  /// The section body.
  body,
) = body
"##;

/// Typst source for the stdlib module with this style's theme and fonts.
pub(crate) fn typbase_lib(theme: &ThemeColors, fonts: &FontFamilies) -> String {
    format!(
        "// Active workspace theme colors.\n#let palette = {theme}\n// Active workspace fonts.\n#let fonts = (text: {}, math: {}, code: {})\n{TYPBASE_LIB_BODY}",
        typst_string(&fonts.text),
        typst_string(&fonts.math),
        typst_string(&fonts.code),
    )
}

/// The canonical document style: theme, body text, fonts, and the code-block
/// theme. `styled` adds the Typbase rules for headings, links, quotes, shapes,
/// math, and code blocks. Live compiles append the render-target page config in
/// [`TypstState::prelude`]. Exports and the project mirror call it through the
/// `stylePrelude` binding, so the app and the files it writes cannot drift.
fn style_prelude(
    theme: &ThemeColors,
    text_size: f64,
    fonts: &FontFamilies,
    locale: &str,
    ligatures: bool,
    kerning: bool,
    styled: bool,
) -> String {
    let h1 = text_size * 2.0;
    let h2 = text_size * 1.75;
    let h3 = text_size * 1.5;
    let h4 = text_size * 1.375;
    let h5 = text_size;
    let h6 = text_size * 0.875;

    let decorations = if styled {
        formatdoc!(
            r#"
                #show heading.where(level:1):set text(fill:theme.accent,size:{h1}pt,weight:400)
                #show heading.where(level:2):set text(fill:theme.violet,size:{h2}pt,weight:400)
                #show heading.where(level:3):set text(fill:theme.cyan,size:{h3}pt,weight:400)
                #show heading.where(level:4):set text(fill:theme.green,size:{h4}pt,weight:400)
                #show heading.where(level:5):set text(fill:theme.yellow,size:{h5}pt,weight:500)
                #show heading.where(level:6):set text(fill:theme.red,size:{h6}pt,weight:500)

                #show link:set text(fill:theme.accent)
                #show link:it=>underline(offset:0.15em,it)

                #show quote.where(block:true):it=>{{
                  if sys.inputs.at("target",default:"") == "html" {{
                    let quote=html.elem("blockquote",it.body)
                    if it.attribution == none {{
                      quote
                    }} else {{
                      quote+html.elem("footer",attrs:(class:"quote-attribution"),[— #it.attribution])
                    }}
                  }} else {{
                    let quote=block(
                      width:100%,
                      stroke:(left:3pt+theme.accent),
                      inset:(left:1em,right:1em,top:0.1em,bottom:0.1em),
                      above:1.5em,
                      below:1.5em,
                    )[#text(fill:theme.text-secondary,it.body)]
                    if it.attribution == none {{
                      quote
                    }} else {{
                      quote+v(0.9em,weak:true)+align(right)[— #it.attribution]
                    }}
                  }}
                }}

                #set line(stroke:theme.border)
                #set table(stroke:theme.border)
                #set circle(stroke:theme.border)
                #set ellipse(stroke:theme.border)
                #set curve(stroke:theme.border)
                #set polygon(stroke:theme.border)
                #set rect(stroke:theme.border)
                #set square(stroke:theme.border)

                #show math.equation:set text(size:1.125em)
                #show math.equation.where(block:true):set text(size:1em)
                #show math.equation.where(block:true):set par(leading:0.5em)

                #show raw:set text(size:1.125em)
                #show raw.where(block:false):it=>box(
                  fill:theme.code,
                  inset:(x:0.3em,y:0.1em),
                  radius:0.25em,
                  it,
                )
                #show raw.where(block:true):it=>block(
                  fill:theme.code,
                  stroke:1pt+theme.border,
                  inset:1em,
                  radius:0.5em,
                  width:100%,
                  it,
                )
            "#
        )
    } else {
        String::new()
    };

    formatdoc!(
        r#"
            #import "/{typbase_lib}" as typbase
            #import typbase: palette as theme, fonts

            #set text(fill:theme.text,size:{text_size}pt,lang:"{locale}",font:fonts.text,ligatures:{ligatures},kerning:{kerning})

            #show math.equation:set text(font:fonts.math)

            #set raw(lang:"typst",theme:"/{syntax_theme}")
            #show raw:set text(font:fonts.code)

            {decorations}
        "#,
        typbase_lib = typbase_lib_path(theme, fonts),
        syntax_theme = theme.syntax_theme_path(),
    )
}

/// Text metrics the paged renderer uses.
const PAGED_TEXT_RULES: &str = r#"#set text(top-edge:"ascender",bottom-edge:"descender")
#set par(leading:0.08em)"#;

#[comemo::track]
impl TypstState {
    /// The complete prelude for one note and render target: the canonical
    /// style block plus the render-target page config.
    pub fn prelude(&self, id: &TypstFileId, render_target: RenderTarget) -> String {
        let source_ctx = self.source_context_map.get(id).unwrap();
        let space_ctx = self.space_context_map.get(&source_ctx.space_id).unwrap();

        let page_config = match render_target {
            RenderTarget::Svg => {
                formatdoc!(
                    r#"
                        #set page(fill:rgb(0,0,0,0),width:{width},height:auto,margin:0pt)
                        {PAGED_TEXT_RULES}
                    "#,
                    width = source_ctx.width,
                )
            }
            RenderTarget::Pdf => {
                formatdoc!(
                    r"
                        #set page(width:{width},height:auto,margin:16pt)
                    ",
                    width = source_ctx.width,
                )
            }
            RenderTarget::Html => {
                // `html.frame` lays out paged content inside the HTML document,
                // so it needs the same text metrics as the SVG target.
                formatdoc!(
                    r#"
                        {PAGED_TEXT_RULES}
                    "#,
                )
            }
        };

        let cached = { space_ctx.style_cache.borrow().clone() };
        let style = cached.unwrap_or_else(|| {
            let fonts = FontFamilies::resolve(
                &space_ctx.font,
                space_ctx.math_font.as_deref(),
                space_ctx.code_font.as_deref(),
            );
            let style = style_prelude(
                &space_ctx.theme,
                space_ctx.text_size,
                &fonts,
                &space_ctx.locale,
                space_ctx.ligatures,
                space_ctx.kerning,
                space_ctx.document_style,
            );
            *space_ctx.style_cache.borrow_mut() = Some(style.clone());
            style
        });

        formatdoc!(
            r#"
                {style}

                {page_config}
            "#,
        )
    }
}

#[wasm_bindgen]
impl TypstState {
    /// The stdlib source for the default theme and fonts, for writing a
    /// compilable project to disk without a theme context.
    #[wasm_bindgen(js_name = "typbaseLib")]
    #[must_use]
    pub fn typbase_lib(&self) -> String {
        let defaults = crate::source::SpaceContext::new();
        let fonts = crate::prelude::FontFamilies::resolve(
            &defaults.font,
            defaults.math_font.as_deref(),
            defaults.code_font.as_deref(),
        );

        crate::prelude::typbase_lib(&ThemeColors::default(), &fonts)
    }

    /// The style block alone, for exports and the project mirror: the same
    /// text the engine prepends, minus the render-target page config.
    #[must_use]
    #[wasm_bindgen(js_name = "stylePrelude")]
    pub fn style_prelude_export(
        theme: ThemeColors,
        text_size: f64,
        font: String,
        math_font: Option<String>,
        code_font: Option<String>,
        locale: String,
        ligatures: bool,
        kerning: bool,
        styled: bool,
    ) -> String {
        let fonts = FontFamilies::resolve(&font, math_font.as_deref(), code_font.as_deref());

        style_prelude(
            &theme, text_size, &fonts, &locale, ligatures, kerning, styled,
        )
    }
}
