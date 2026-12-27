#import "/apps/web/src/lib/site/cards/notebook.typ": render

#let input(key, fallback) = sys.inputs.at(key, default: fallback)
#let theme = input("theme", "light")
#let dark = theme == "dark"
#let color(key, light, night) = rgb(input(key, if dark { night } else { light }))

#let palette = (
  backdrop: color("backdrop", "#fcfcfc", "#0d0e0f"),
  surface: color("surface", "#f9f9f8", "#18191a"),
  surface2: color("surface2", "#f1f3f2", "#202223"),
  surface3: color("surface3", "#e7eae8", "#292c2d"),
  border: color("border", "#dbe0dd", "#35393a"),
  borderStrong: color("borderStrong", "#c6ccc8", "#4a4f50"),
  text: color("text", "#293133", "#e8e9e8"),
  textSecondary: color("textSecondary", "#66716f", "#a0a8a5"),
  accent: color("accent", "#1f6f6b", "#7fc4bc"),
  accentSoft: color("accentSoft", "#dee8e7", "#242e2d"),
  ok: color("ok", "#3f704e", "#a3c794"),
  okSoft: color("okSoft", "#e3e9e4", "#292e29"),
  warning: color("warning", "#85600e", "#d8b46b"),
  warningSoft: color("warningSoft", "#ebe7dc", "#2f2c24"),
  danger: color("danger", "#b3443e", "#e28f87"),
  dangerSoft: color("dangerSoft", "#f1e3e2", "#302727"),
  info: color("info", "#2f6f9f", "#8bb6e0"),
  infoSoft: color("infoSoft", "#e1e8ed", "#262c32"),
  red: color("red", "#b3443e", "#e28f87"),
  orange: color("orange", "#9f5520", "#dc9d6d"),
  yellow: color("yellow", "#85600e", "#d8b46b"),
  green: color("green", "#3f704e", "#a3c794"),
  cyan: color("cyan", "#2d7582", "#8ec9d1"),
  blue: color("blue", "#2f6f9f", "#8bb6e0"),
  violet: color("violet", "#6b538f", "#b99bc7"),
  code: color("code", "#f1f4f2", "#121414"),
  overlay: color("overlay", "#00000059", "#0000008c"),
)

#set page(width: 1200pt, height: 630pt, margin: 0pt, fill: palette.surface)

#let card = (
  title: input("title", "Untitled page"),
  description: input("description", ""),
  siteName: input("siteName", "Typbase"),
  kind: input("kind", "Note"),
  author: input("author", ""),
  host: input("host", "typbase.at"),
  theme: theme,
  fontFamily: input("fontFamily", "Iosevka Concrete Text"),
  icon: input("icon", ""),
  palette: palette,
  palettes: (light: palette, dark: palette),
)

#render(card)
