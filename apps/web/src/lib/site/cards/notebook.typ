// Typbase notebook social card. The caller owns the 1200 x 630 page shell.
#let render(card) = {
  let palette = card.palette
  let fontFamily = card.at("fontFamily", default: "Iosevka Concrete Text")
  set text(font: fontFamily, fill: palette.text)
  let title = card.at("title", default: "Untitled page")
  let kind = card.at("kind", default: "")
  let description = card.at("description", default: "")
  let author = card.at("author", default: "")
  let icon = card.at("icon", default: "")
  let iconGlyph = card.at("iconGlyph", default: "")
  let muted = palette.at("textSecondary", default: rgb("#66716f"))
  let star = palette.at("yellow", default: rgb("#b98a2e"))
  let thread = palette.at("orange", default: rgb("#9f5520"))

  // notebook spine and stitches
  place(dx: 0pt, dy: 0pt, rect(width: 44pt, height: 630pt, fill: palette.accent))
  for i in range(11) {
    place(dx: 16pt, dy: 26pt + i * 55pt, rect(width: 12pt, height: 28pt, radius: 6pt, fill: palette.surface))
  }

  // sky drawn from the title
  let seed = title.codepoints().map(str.to-unicode).sum(default: 1)
  let point(i) = (720pt + i * 66pt, 56pt + calc.rem(seed * 13 + i * i * 57 + i * 101, 150) * 1pt)
  for i in range(6) {
    place(line(start: point(i), end: point(i + 1), stroke: (paint: star, thickness: 2pt, dash: "dashed")))
  }
  for i in range(7) {
    let (x, y) = point(i)
    let r = (6 + calc.rem(seed + i * 5, 7)) * 1pt
    place(dx: x - r, dy: y - r, circle(radius: r, fill: star))
  }

  if icon != "" {
    place(dx: 94pt, dy: 54pt, image(icon, width: 92pt))
  } else if iconGlyph != "" {
    place(dx: 94pt, dy: 54pt, text(font: "Material Symbols Rounded", size: 76pt, fill: palette.accent, iconGlyph))
  }

  if kind != "" {
    place(dx: 106pt, dy: 204pt, text(size: 28pt, fill: palette.accent, kind))
  }
  let titleSize = if title.len() > 40 or (description != "" and title.len() > 20) { 58pt } else { 76pt }
  place(dx: 106pt, dy: 262pt, block(width: 980pt, height: 235pt, clip: true, {
    set par(leading: 0.4em)
    block(below: 36pt, text(size: titleSize, weight: "bold", title))
    if description != "" {
      text(size: 24pt, fill: muted, description)
    }
  }))

  place(curve(
    stroke: (paint: thread, thickness: 5pt, cap: "round", dash: (12pt, 9pt)),
    curve.move((44pt, 540pt)),
    curve.cubic((320pt, 496pt), (540pt, 584pt), (800pt, 540pt)),
    curve.cubic((980pt, 510pt), (1100pt, 528pt), (1200pt, 534pt)),
  ))
  if author != "" {
    place(dx: 106pt, dy: 570pt, text(size: 28pt, fill: muted, author))
  }
  place(dx: 1052pt, dy: 570pt, text(size: 28pt, weight: "bold")[Typ#text(fill: palette.accent)[base]])
}
