#import "/apps/web/src/lib/site/cards/notebook.typ": render

#let input(key, fallback) = sys.inputs.at(key, default: fallback)
#let surface = rgb(input("surface", "#f9f9f8"))

#set page(width: 1200pt, height: 630pt, margin: 0pt, fill: surface)

#let card = (
  title: input("title", "Untitled page"),
  kind: input("kind", "Note"),
  description: input("description", ""),
  author: input("author", ""),
  icon: input("icon", ""),
  iconGlyph: input("iconGlyph", ""),
  fontFamily: input("fontFamily", "Iosevka Concrete Text"),
  theme: input("theme", "light"),
  palette: (
    surface: surface,
    surface2: rgb(input("surface2", "#f1f3f2")),
    border: rgb(input("border", "#dbe0dd")),
    text: rgb(input("text", "#293133")),
    textSecondary: rgb(input("textSecondary", "#66716f")),
    accent: rgb(input("accent", "#1f6f6b")),
    orange: rgb(input("orange", "#9f5520")),
    yellow: rgb(input("yellow", "#85600e")),
  ),
)

#render(card)
