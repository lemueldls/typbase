export const CARD_TEMPLATE_SCHEMA = "typbase.card.v1";
export const CARD_TEMPLATE_FORMAT = "typst";
export const MAX_CARD_TEMPLATE_BYTES = 64 * 1024;

export const STARTER_CARD_TEMPLATE = `// Local Typst card template.
#let render(card) = {
  let palette = card.palette
  set text(fill: palette.text)
  let title = card.at("title", default: "Untitled page")
  let description = card.at("description", default: "")
  let kind = card.at("kind", default: "")
  let author = card.at("author", default: "")
  let host = card.at("host", default: "")
  let icon = card.at("icon", default: "")

  place(rect(width: 1200pt, height: 630pt, fill: palette.surface))
  place(rect(width: 18pt, height: 630pt, fill: palette.accent))
  if icon != "" {
    place(dx: 72pt, dy: 56pt, image(icon, width: 72pt))
  }
  if kind != "" {
    place(dx: 72pt, dy: 204pt, text(size: 26pt, fill: palette.accent, kind))
  }
  place(dx: 72pt, dy: 262pt, block(width: 1056pt, height: 230pt, clip: true, {
    set par(leading: 0.4em)
    text(size: if title.len() > 40 { 54pt } else { 72pt }, weight: "bold", title)
    if description != "" {
      v(16pt)
      text(size: 24pt, fill: palette.textSecondary, description)
    }
  }))
  place(dx: 72pt, dy: 560pt, block(width: 1056pt, height: 34pt, {
    if host != "" {
      place(top + left, text(size: 26pt, fill: palette.textSecondary, host))
    }
    if author != "" {
      place(top + right, text(size: 26pt, fill: palette.textSecondary, author))
    } else {
      place(top + right, text(size: 26pt, weight: "bold")[Typ#text(fill: palette.accent)[base]])
    }
  }))
}
`;
