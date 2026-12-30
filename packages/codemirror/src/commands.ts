import type { SelectionRange } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { startCompletion } from "@codemirror/autocomplete";
import { indentMore } from "@codemirror/commands";
import {
  ChangeSet,
  EditorSelection,
  EditorState,
  countColumn,
  findColumn,
} from "@codemirror/state";

export function toggleStrong(view: EditorView) {
  toggleAroundSelection(view, ["*"], ["*"]);

  return true;
}

export function toggleEmph(view: EditorView) {
  toggleAroundSelection(view, ["_"], ["_"]);

  return true;
}

export function toggleUnderline(view: EditorView) {
  toggleAroundSelection(view, ["#underline["], ["]"]);

  return true;
}

export function toggleStrike(view: EditorView) {
  toggleAroundSelection(view, ["#strike["], ["]"]);

  return true;
}

export function toggleMath(view: EditorView) {
  toggleAroundSelection(view, ["$", "$ "], ["$", " $"]);

  return true;
}

export function insertTabLike(view: EditorView) {
  return view.state.selection.ranges.some((range) => !range.empty)
    ? indentMore(view)
    : (
        view.dispatch(
          view.state.changeByRange(({ from: pos }) => {
            const line = view.state.doc.lineAt(pos);
            const spaces = countColumn(line.text, 2, pos - line.from) % 2 == 0 ? "  " : " ";

            return {
              changes: {
                from: pos,
                insert: spaces,
              },
              range: EditorSelection.cursor(pos + spaces.length),
            };
          }),
        ),
        true
      );
}

export function toggleCode(view: EditorView) {
  return (
    toggleAroundSelection(
      view,
      [
        "`",
        {
          regex: /(`{3,}([a-z0-9][a-z0-9-]*)?(\s*)*)/i,
          replacement: "```\n",
        },
      ],
      [
        "`",
        {
          regex: /((\s*)*`{3,})/,
          replacement: "\n```",
        },
      ],
      true,
    ) === 0 &&
      view.state.selection.ranges.every((range) => range.empty) &&
      startCompletion(view),
    true
  );
}

export function insertFontFamily(view: EditorView, font: string) {
  return (wrapOrInsert(view, `#text(font: "${font}")[`, "]", `#set text(font: "${font}")\n`), true);
}

export function cycleHeading(view: EditorView) {
  if (view.state.facet(EditorState.readOnly)) return true;

  const { state } = view;

  return (
    view.dispatch(
      state.changeByRange((range) => {
        let from = range.from;
        let to = range.to;

        const startLine = state.doc.lineAt(from);
        const lineStart = startLine.from;

        if (range.empty) {
          const leading = state.doc.sliceString(startLine.from, from).match(/^\s*/);
          if (leading) from = startLine.from + leading[0].length;
          else {
            from = startLine.from;
            to = startLine.to;
          }
        }

        const match = state.sliceDoc(lineStart, to).match(/^(\s*)(=+)/);
        if (match) {
          if (!range.empty) {
            const leading = state.doc.sliceString(startLine.from, from).match(/^\s*/);
            if (leading) from = startLine.from + leading[0].length;
            else from = startLine.from;
          }

          const level = match[2]!.length;

          return level < 6
            ? {
                range: EditorSelection.range(range.from + 1, range.to + 1),
                changes: [
                  {
                    from: from + level,
                    insert: "=",
                  },
                ],
              }
            : {
                range: EditorSelection.range(range.from - level - 1, range.to - level - 1),
                changes: [
                  {
                    from: from,
                    to: from + level + 1,
                    insert: "",
                  },
                ],
              };
        }

        const line = state.doc.lineAt(from);
        let blankLines: number;
        const previousLine = line.from === 0 ? undefined : state.doc.lineAt(line.from - 1);
        const previousBlank =
          previousLine === undefined ||
          state.sliceDoc(previousLine.from, previousLine.to).trim().length === 0;

        if (line.from === from || state.sliceDoc(line.from, from).trim().length === 0)
          blankLines = previousBlank ? 0 : 1;
        else {
          blankLines = 2;
          if (!previousBlank) blankLines++;
        }

        const indent = line.text.match(/^\s*/)?.[0] ?? "";
        const lines = state.sliceDoc(from, to).split("\n");
        const isBlock =
          lines.length > 1 &&
          !lines[0]!.startsWith("#[") &&
          !lines[lines.length - 1]!.endsWith("]");
        const prefix = (blankLines > 0 ? "\n".repeat(blankLines) + indent : "") + "= ";
        const innerIndent = indent + "  ";

        let body = lines
          .map((lineText, index) =>
            index === 0
              ? isBlock
                ? "#[\n" + indent + "  " + lineText
                : lineText
              : lineText.trim() != "]" && !lineText.startsWith(innerIndent)
                ? innerIndent + lineText
                : lineText,
          )
          .join("\n");
        if (isBlock) body += "\n" + indent + "]";

        let insert = prefix + body;
        const nextLine = state.doc.length === to ? undefined : state.doc.lineAt(to + 1);

        if (!nextLine || nextLine.from >= to) {
          if (nextLine && state.sliceDoc(nextLine.from, nextLine.to).match(/^\s*$/) === null)
            insert += "\n";
        }

        return {
          range: range.empty
            ? EditorSelection.cursor(from + prefix.length + body.length)
            : EditorSelection.range(from + prefix.length, from + prefix.length + body.length),
          changes: [
            {
              from: from,
              to: to,
              insert: insert,
            },
          ],
        };
      }),
    ),
    view.focus(),
    true
  );
}

export function insertAtCursor(view: EditorView, text: string) {
  const pos = view.state.selection.main.head;
  view.dispatch({
    selection: EditorSelection.cursor(pos + text.length),
    changes: ChangeSet.of(
      {
        from: pos,
        insert: text,
      },
      view.state.doc.length,
    ),
  });
}

export function wrapOrInsert(view: EditorView, prefix: string, suffix: string, insert: string) {
  if (view.state.facet(EditorState.readOnly)) return;

  const state = view.state;
  if (state.selection.main.empty) {
    view.dispatch(
      state.changeByRange((range) => ({
        range: EditorSelection.cursor(range.from + insert.length),
        changes: [
          {
            from: range.from,
            insert: insert,
          },
        ],
      })),
    );
  } else toggleAroundSelection(view, [prefix], [suffix]);
}

export interface Replacement {
  regex: RegExp;
  replacement: string;
}

export interface MatchResult {
  before: string;
  after: string;
  match: boolean;
}

export function toggleAroundSelection(
  view: EditorView,
  prefixes: (string | Replacement)[],
  suffixes: (string | Replacement)[],
  preferNextLevel?: boolean,
) {
  if (view.state.facet(EditorState.readOnly)) return null;

  const state = view.state;
  const doc = state.doc;
  let matchIndex: number | null = null;

  return (
    view.dispatch(
      state.changeByRange((range) => {
        let selectionRange = range;
        if (range.empty) {
          const line = doc.lineAt(range.from);
          const wordMatches = line.text.matchAll(/[\p{L},.]+/gu);
          // If cursor is within a word, select the whole word
          for (const match of wordMatches) {
            const wordStart = line.from + (match.index ?? 0);
            const wordEnd = wordStart + match[0].length;
            if (wordStart <= range.from && range.from <= wordEnd)
              selectionRange = EditorSelection.range(wordStart, wordEnd);
          }
        }

        const matchResults: MatchResult[] = [];
        // Check each prefix-suffix pair
        for (let i = 0; i < prefixes.length; i++) {
          const prefix = prefixes[i]!;
          const suffix = suffixes[i]!;
          let isMatch: boolean;
          let beforeText = "";
          let afterText = "";
          const CONTEXT_SIZE = 50;
          let beforeOffset = 0;
          let afterOffset = 0;

          // Check prefix
          if (typeof prefix === "string") {
            beforeText = state.sliceDoc(
              Math.max(selectionRange.from - prefix.length, 0),
              selectionRange.from,
            );
            isMatch = beforeText === prefix;
          } else {
            const beforeContext = state.sliceDoc(
              Math.max(selectionRange.from - CONTEXT_SIZE, 0),
              selectionRange.from,
            );
            const prefixMatch = beforeContext.match(prefix.regex);
            if (prefixMatch) {
              beforeText = prefixMatch[1]!;
              beforeOffset =
                beforeContext.length - (beforeText.length + beforeContext.indexOf(beforeText));
              isMatch = true;
            } else {
              isMatch = false;
            }
          }

          // Check suffix
          if (typeof suffix === "string") {
            afterText = state.sliceDoc(
              selectionRange.to,
              Math.min(selectionRange.to + suffix.length, doc.length),
            );
            isMatch = isMatch && afterText === suffix;
          } else {
            const afterContext = state.sliceDoc(
              selectionRange.to,
              Math.min(selectionRange.to + CONTEXT_SIZE, doc.length),
            );
            const suffixMatch = afterContext.match(suffix.regex);
            if (suffixMatch) {
              afterText = suffixMatch[1]!;
              afterOffset = afterContext.indexOf(afterText);
              isMatch = isMatch && true;
            }
          }

          // Update selection range if needed for regex matches
          if (isMatch && (beforeOffset > 0 || afterOffset > 0)) {
            selectionRange = EditorSelection.range(
              selectionRange.from - beforeOffset,
              selectionRange.to + afterOffset,
            );
          }

          matchResults.push({
            before: beforeText,
            after: afterText,
            match: isMatch,
          });
        }

        // Process match results
        for (let i = 0; i < matchResults.length; i++) {
          if (
            matchResults[i]!.match &&
            preferNextLevel &&
            matchResults.slice(i + 1).some((result) => result.match)
          )
            continue;

          const { before, after, match } = matchResults[i]!;
          if (match) {
            matchIndex = i;
            if (i + 1 < prefixes.length) {
              const nextPrefix = prefixes[i + 1]!;
              const nextSuffix = suffixes[i + 1]!;
              const newPrefix =
                typeof nextPrefix === "string" ? nextPrefix : nextPrefix.replacement;
              const newSuffix =
                typeof nextSuffix === "string" ? nextSuffix : nextSuffix.replacement;
              const prefixOffset = newPrefix.length - before.length;

              return {
                range:
                  preferNextLevel && range.empty && i === 0
                    ? EditorSelection.cursor(selectionRange.from + prefixOffset - 1)
                    : EditorSelection.range(
                        selectionRange.from + prefixOffset,
                        selectionRange.to + prefixOffset,
                      ),
                changes: [
                  {
                    from: selectionRange.from - before.length,
                    to: selectionRange.from,
                    insert: newPrefix,
                  },
                  {
                    from: selectionRange.to,
                    to: selectionRange.to + before.length,
                    insert: newSuffix,
                  },
                ],
              };
            }
            // Remove existing delimiters
            return {
              range: EditorSelection.range(
                selectionRange.from - before.length,
                selectionRange.to - before.length,
              ),
              changes: [
                {
                  from: selectionRange.from - before.length,
                  to: selectionRange.from,
                  insert: "",
                },
                {
                  from: selectionRange.to,
                  to: selectionRange.to + after.length,
                  insert: "",
                },
              ],
            };
          }
        }

        // Apply first level of delimiters if no matches
        const firstPrefix = prefixes[0]!;
        const firstSuffix = suffixes[0]!;
        const prefixText = typeof firstPrefix === "string" ? firstPrefix : firstPrefix.replacement;
        const suffixText = typeof firstSuffix === "string" ? firstSuffix : firstSuffix.replacement;

        return {
          range: EditorSelection.range(
            selectionRange.from + prefixText.length,
            selectionRange.to + prefixText.length,
          ),
          changes: [
            {
              from: selectionRange.from,
              insert: prefixText,
            },
            {
              from: selectionRange.to,
              insert: suffixText,
            },
          ],
        };
      }),
    ),
    // Reset match index if multiple selections
    state.selection.ranges.length > 1 && (matchIndex = null),
    view.focus(),
    matchIndex
  );
}

export function toggleList(view: EditorView) {
  toggleListLike(view, "- ");

  return true;
}

export function toggleEnum(view: EditorView) {
  toggleListLike(view, "+ ");

  return true;
}

export function toggleListLike(view: EditorView, prefix: string) {
  if (view.state.facet(EditorState.readOnly)) return;

  const doc = view.state.doc;

  view.dispatch(
    view.state.changeByRange((range) => {
      const changes: { from: number; to: number; insert: string }[] = [];
      let fromOffset = 0;
      let toOffset = 0;

      const calculateOffset = (pos: number, change: { from: number; to: number; insert: string }) =>
        change.from <= pos ? change.insert.length - (Math.min(change.to, pos) - change.from) : 0;

      const addChange = (change: { from: number; to: number; insert: string }) => {
        changes.push(change);
        fromOffset += calculateOffset(range.from, change);
        toOffset += calculateOffset(range.to, change);
      };

      const getLineStart = (lineNum: number) => {
        const line = doc.line(lineNum);
        const indentMatch = line.text.match(/^\s*/);

        return line.from + (indentMatch?.[0].length ?? 0);
      };

      const startLine = doc.lineAt(range.from);
      const endLine = doc.lineAt(range.to);
      const listMarkers: [number, number][] = [];

      let currentLineNum = startLine.number;
      let hasListMarkers = false;

      const lineIter = doc.iterLines(startLine.number, endLine.number + 1);
      while (lineIter.next() && !lineIter.done) {
        const listMatch = lineIter.value.trimStart().match(/^(-|\+|\d*\.)\s?/);
        if (listMatch !== null) {
          listMarkers.push([currentLineNum, listMatch[0].length]);
          hasListMarkers = true;
        }
        currentLineNum++;
      }

      if (hasListMarkers) {
        // Remove existing list markers
        for (const [lineNum, markerLength] of listMarkers) {
          const lineStart = getLineStart(lineNum);
          addChange({
            from: lineStart,
            to: lineStart + markerLength,
            insert: "",
          });
        }
      } else {
        // Add list markers
        for (let lineNum = startLine.number; lineNum <= endLine.number; lineNum++) {
          const lineStart = getLineStart(lineNum);
          addChange({
            from: lineStart,
            to: lineStart,
            insert: prefix,
          });
        }
      }

      return {
        range: EditorSelection.range(range.from + fromOffset, range.to + toOffset),
        changes,
      };
    }),
  );

  view.focus();
}

export function cursorAddVertical(view: EditorView, offset: number) {
  const state = view.state;
  const newCursors: SelectionRange[] = [];

  for (const range of state.selection.ranges) {
    const currentLine = state.doc.lineAt(range.from);
    const currentColumn = countColumn(
      currentLine.text,
      state.tabSize,
      range.from - currentLine.from,
    );
    const targetLineNum = currentLine.number + offset;

    if (targetLineNum >= 1 && targetLineNum <= state.doc.lines) {
      const targetLine = state.doc.line(currentLine.number + offset);
      const targetPos = targetLine.from + findColumn(targetLine.text, currentColumn, state.tabSize);
      newCursors.push(EditorSelection.cursor(targetPos));
    }
  }

  if (offset > 0) newCursors.reverse();

  newCursors.push(...state.selection.ranges);

  view.dispatch({
    selection: EditorSelection.create(newCursors),
    scrollIntoView: true,
    userEvent: "select",
  });

  return true;
}
