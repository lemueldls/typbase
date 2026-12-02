import {
  HighlightStyle,
  LanguageSupport,
  StreamLanguage,
  type StreamParser,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";

/**
 * Small language support for the plugin studio's JSON and CSS files. The
 * studio only needs token colors and indentation, so a stream scanner is
 * enough. Typst keeps using the engine-free scanner from @typbase/codemirror.
 */

type JsonState = Record<string, never>;

const jsonParser: StreamParser<JsonState> = {
  name: "json",
  startState: () => ({}),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^\/\/.*/)) return "comment";

    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) {
      // A string followed by a colon is a key, not a value.
      return /^\s*:/.test(stream.string.slice(stream.pos)) ? "property" : "string";
    }

    if (stream.match(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^(?:true|false|null)\b/)) return "atom";
    if (stream.match(/^[{}[\],:]/)) return "punctuation";

    stream.next();

    return null;
  },
};

interface CssState {
  comment: boolean;
}

const cssParser: StreamParser<CssState> = {
  name: "css",
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.match("*/")) {
        state.comment = false;
      } else {
        stream.skipToEnd();
      }

      return "comment";
    }

    if (stream.eatSpace()) return null;

    if (stream.match("/*")) {
      state.comment = true;

      return "comment";
    }

    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'(?:[^'\\]|\\.)*'/)) {
      return "string";
    }

    if (stream.match(/^#[0-9a-fA-F]{3,8}\b/)) return "atom";
    if (stream.match(/^!important\b/i)) return "keyword";
    if (stream.match(/^@[a-zA-Z-]+/)) return "keyword";
    if (stream.match(/^--[\w-]+/)) return "property";
    if (stream.match(/^[a-zA-Z-]+(?=\s*:)/)) return "property";
    if (stream.match(/^::?[a-zA-Z-]+/)) return "atom";
    if (stream.match(/^[.#][a-zA-Z_][\w-]*/)) return "type";
    if (stream.match(/^-?(?:\d+\.?\d*|\.\d+)(?:[a-z%]+)?/i)) return "number";
    if (stream.match(/^[{}();,]/)) return "punctuation";
    if (stream.match(/^[>+~*=/]/)) return "operator";
    if (stream.match(/^[a-zA-Z_][\w-]*/)) return "variable";

    stream.next();

    return null;
  },
};

export const jsonLanguage = new LanguageSupport(StreamLanguage.define(jsonParser));
export const cssLanguage = new LanguageSupport(StreamLanguage.define(cssParser));

/** Theme-aware colors for the stream languages. */
export const studioHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--color-text-secondary)", fontStyle: "italic" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--color-warning)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--color-warning)" },
  { tag: [tags.keyword, tags.atom], color: "var(--color-accent)" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--color-violet)" },
  { tag: [tags.typeName, tags.tagName, tags.className], color: "var(--color-cyan)" },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: "var(--color-text)" },
  { tag: tags.operator, color: "var(--color-danger)" },
  { tag: tags.punctuation, color: "var(--color-text-secondary)" },
  { tag: tags.invalid, color: "var(--color-danger)" },
]);
