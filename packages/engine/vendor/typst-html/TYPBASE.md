# Vendored typst-html

Base: typst-html 0.15.1 from crates.io.

Local changes:

- Adds `HtmlStyleMode::Visual` and `VisualHtmlDocument`. Visual documents keep
  Typst text and container styling in inline CSS: text fill/size/font/weight/
  style/tracking/spacing, block and box fill/stroke/inset/radius/width/height,
  highlight backgrounds, and math size/font/color.
- Reads the visual base style from the first paragraph or text run. Body text
  then gets no wrapper span per run.
- Backports the MathML matrix spacing selector fix from upstream db9b1de.
- Keeps a lone HTML frame inline inside `box`, aligning its baseline from the
  frame's descent and text size.
- Applies Typst block-equation alignment to the exported MathML.
- Emits positioned HTML math from Typst's layout for visual and semantic
  documents. Glyphs use raw text nodes and shared CSS classes; large delimiter
  assemblies keep their vertical advances. Block equations use a fixed 600px
  layout width for multiline rows and equation numbers. Inline equations become
  breakable clips at Typst's permitted math break points, with the equation CSS
  emitted in the document head.
- Equations carry `role="math"`, use `alt` as `aria-label`, and unencodable
  equations fall back to a paged SVG frame. Semantic documents keep a hidden
  MathML copy for assistive technology; editor documents emit no MathML.
- Emits Typst lengths in CSS pixels at 1pt = 1px, the app's layout convention.

The crate is patched through the workspace `[patch.crates-io]` entry. Its
normalized manifest depends on crates.io versions. The patch then does not
duplicate `typst-library`.
