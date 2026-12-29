import type { Extension, Range } from "@codemirror/state";
import type {
  CM5RangeInterface,
  CodeMirrorV,
  ExParams,
  OperatorArgs,
  Pos,
} from "@replit/codemirror-vim";

import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin } from "@codemirror/view";
import { Vim, getCM, vim } from "@replit/codemirror-vim";
import { enterRenderedBlock, vimKeymapFacet } from "@typbase/codemirror";

import { editorRedo, editorUndo } from "~/lib/editorUndo";
import { requestSave } from "~/lib/saveRequest";

const YANK_HIGHLIGHT_MS = 400;

interface YankSpan {
  from: number;
  to: number;
  line: boolean;
}

const yankHighlightEffect = StateEffect.define<YankSpan[] | null>();
const yankMark = Decoration.mark({ class: "cm-vim-yanked" });
const yankLine = Decoration.line({ class: "cm-vim-yanked-line" });

const yankHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);

    for (const effect of transaction.effects) {
      if (!effect.is(yankHighlightEffect)) continue;
      if (!effect.value?.length) {
        next = Decoration.none;
        continue;
      }

      const marks: Range<Decoration>[] = [];
      for (const span of effect.value) {
        if (span.line) marks.push(yankLine.range(span.from));
        else if (span.to > span.from) marks.push(yankMark.range(span.from, span.to));
      }
      next = Decoration.set(marks, true);
    }

    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const yankTimers = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

const yankLifecycle = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {}

    destroy() {
      const timer = yankTimers.get(this.view);
      if (timer !== undefined) clearTimeout(timer);
      yankTimers.delete(this.view);
    }
  },
);

function flashYank(view: EditorView, spans: YankSpan[]) {
  if (!spans.length) return;

  const previous = yankTimers.get(view);
  if (previous !== undefined) clearTimeout(previous);
  view.dispatch({ effects: yankHighlightEffect.of(spans) });
  yankTimers.set(
    view,
    setTimeout(() => {
      yankTimers.delete(view);
      if (!view.dom.isConnected) return;
      view.dispatch({ effects: yankHighlightEffect.of(null) });
    }, YANK_HIGHLIGHT_MS),
  );
}

function position(line: number, ch = 0): Pos {
  return { line, ch };
}

function minPosition(a: Pos, b: Pos): Pos {
  return a.line < b.line || (a.line === b.line && a.ch <= b.ch) ? a : b;
}

function lineSpans(view: EditorView, first: number, last: number): YankSpan[] {
  const doc = view.state.doc;
  const start = Math.max(0, Math.min(first, last));
  const end = Math.min(doc.lines - 1, Math.max(first, last));
  const spans: YankSpan[] = [];

  for (let line = start; line <= end; line++) {
    const info = doc.line(line + 1);
    spans.push({ from: info.from, to: info.to, line: true });
  }

  return spans;
}

function yankSpans(
  cm: CodeMirrorV,
  ranges: readonly CM5RangeInterface[],
  linewise: boolean,
): YankSpan[] {
  const view = cm.cm6 as EditorView;
  const doc = view.state.doc;
  const spans: YankSpan[] = [];

  if (linewise) {
    const seen = new Set<number>();
    for (const range of ranges) {
      const start = range.anchor.line <= range.head.line ? range.anchor : range.head;
      const end = start === range.anchor ? range.head : range.anchor;
      let last = end.line;
      // linewise selections end at the start of the following line
      if (last > start.line && end.ch === 0) last--;

      for (const span of lineSpans(view, start.line, last)) {
        const line = doc.lineAt(span.from).number;
        if (seen.has(line)) continue;
        seen.add(line);
        spans.push(span);
      }
    }
    return spans;
  }

  for (const range of ranges) {
    let from = cm.indexFromPos(range.anchor);
    let to = cm.indexFromPos(range.head);
    if (from > to) [from, to] = [to, from];
    if (to > from) spans.push({ from, to, line: false });
  }

  return spans;
}

function notifyYank(cm: CodeMirrorV, count: number, registerName: string | null | undefined) {
  const message = document.createElement("div");
  message.className = "cm-vim-message";
  message.textContent = `${count} lines yanked${registerName ? ` into "${registerName}"` : ""}`;
  cm.openNotification(message, { bottom: true, duration: 1500 });
}

// Vim's `:w` goes through the same handler as Mod-S so the page snapshot flushes.
Vim.defineEx("write", "w", () => void requestSave());

// Undo/redo route through the page's Loro UndoManager instead of CodeMirror.
Vim.defineAction("undo", (cm) => {
  editorUndo(cm.cm6 as EditorView);
});
Vim.defineAction("redo", (cm) => {
  editorRedo(cm.cm6 as EditorView);
});

// Arrow keys move by display line so wrapped source navigates row by row.
Vim.noremap("<Up>", "gk", "normal");
Vim.noremap("<Down>", "gj", "normal");
Vim.noremap("<Up>", "gk", "visual");
Vim.noremap("<Down>", "gj", "visual");

Vim.defineOperator("yank", (cm, args: OperatorArgs, ranges, oldAnchor) => {
  const vimState = cm.state.vim;
  const text = cm.getSelection();
  const endPos = vimState.visualMode
    ? minPosition(
        minPosition(vimState.sel.anchor, vimState.sel.head),
        minPosition(ranges[0]!.head, ranges[0]!.anchor),
      )
    : oldAnchor;
  const view = cm.cm6 as EditorView;

  Vim.getRegisterController().pushText(
    args.registerName,
    "yank",
    text,
    args.linewise,
    vimState.visualBlock,
  );
  flashYank(view, yankSpans(cm, ranges, !!args.linewise));

  const lineCount = Math.abs(cm.getCursor("end").line - cm.getCursor("start").line) || 1;
  notifyYank(cm, lineCount, args.registerName);
  return position(endPos.line, endPos.ch);
});

Vim.defineEx("yank", "y", (cm, params: ExParams) => {
  let first = params.selectionLine;
  let last =
    params.selectionLineEnd === undefined || Number.isNaN(params.selectionLineEnd)
      ? first
      : params.selectionLineEnd;
  if (last < first) [first, last] = [last, first];

  const text = cm.getRange(position(first), position(last + 1));
  const registerName = params.args?.[0] || "0";
  Vim.getRegisterController().pushText(registerName, "yank", text, true, false);
  const view = cm.cm6 as EditorView;
  flashYank(view, lineSpans(view, first, last));
  notifyYank(cm, last + 1 - first, registerName);
});

const swallowTabInNormal = (view: EditorView): boolean => {
  const state = getCM(view)?.state.vim;
  return Boolean(state && !state.insertMode);
};

function vimCanEnterBlock(view: EditorView): boolean {
  const cm = getCM(view);
  const vimState = cm?.state.vim;
  if (!cm || !vimState || vimState.insertMode || vimState.visualMode || cm.state.overwrite) {
    return false;
  }
  if (vimState.mode && vimState.mode !== "normal") return false;

  const input = vimState.inputState;
  if (!input) return false;

  return !(
    input.operator ||
    input.motion ||
    input.operatorShortcut ||
    input.registerName ||
    input.selectedCharacter ||
    input.keyBuffer?.length ||
    input.prefixRepeat?.length ||
    input.motionRepeat?.length
  );
}

const verticalGoals = new WeakMap<EditorView, number>();

const vimBlockNavigation = Prec.highest(
  EditorView.domEventHandlers({
    mousedown(_event, view) {
      verticalGoals.delete(view);
      return false;
    },
    keydown(event, view) {
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const direction: -1 | 0 | 1 = !plain
        ? 0
        : event.key === "ArrowUp" || event.key === "k"
          ? -1
          : event.key === "ArrowDown" || event.key === "j"
            ? 1
            : 0;
      if (!direction || !vimCanEnterBlock(view)) {
        verticalGoals.delete(view);
        return false;
      }

      const selection = view.state.selection.main;
      const line = view.state.doc.lineAt(selection.head);
      let goal = verticalGoals.get(view);
      if (line.length > 0 || goal === undefined) {
        const content = view.contentDOM.getBoundingClientRect();
        const coords = view.coordsAtPos(selection.head);
        if (coords) goal = coords.left - content.left;
      }
      if (goal !== undefined) verticalGoals.set(view, goal);

      if (enterRenderedBlock(view, direction, goal)) {
        verticalGoals.delete(view);
        return true;
      }
      return false;
    },
  }),
);

/**
 * Vim needs the first look at keydowns. Its keymap handles arrows, Enter,
 * Backspace, and Ctrl chords that the editor keymap would otherwise consume.
 * Plain vertical motion enters adjacent block renders before vim sees it.
 * Tab stays with the editor in insert mode and is swallowed in normal mode.
 */
export const vimEditorExtension = (): Extension => [
  vimBlockNavigation,
  Prec.highest(vim()),
  Prec.highest(keymap.of([{ key: "Tab", run: swallowTabInNormal, shift: swallowTabInNormal }])),
  vimKeymapFacet.of(true),
  yankHighlightField,
  yankLifecycle,
];

/** Ctrl chords go to vim while an editor is in normal, visual, or replace mode. */
export function isVimCtrlChord(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  return Boolean((event.target as Element | null)?.closest?.(".cm-vimMode"));
}
