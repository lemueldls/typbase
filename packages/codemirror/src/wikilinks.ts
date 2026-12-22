import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { WikilinkPage } from "@typbase/typing";

import { pickedCompletion } from "@codemirror/autocomplete";
import { formatEmbed, formatPageLink, matchWikilink, rankWikilinkPages } from "@typbase/typing";

export interface WikilinkOptions {
  pages: () => readonly WikilinkPage[];
  createPage?: (title: string) => Promise<WikilinkPage | null> | WikilinkPage | null;
  /** Rechecked when completions open so read-only changes hide page creation. */
  canCreatePage?: () => boolean;
  labels?: {
    createPage?: (title: string) => string;
    createPageDetail?: string;
  };
  onError?: (error: unknown) => void;
}

/** Completion for `[[page]]`, `[[page|alias]]`, and `![[page]]` snippets. */
export function wikilinkCompletion(
  context: CompletionContext,
  options?: WikilinkOptions,
  isProse?: (text: string, pos: number) => boolean,
): CompletionResult | null {
  if (!options) return null;
  const text = context.state.doc.toString();
  const match = matchWikilink(text, context.pos);
  if (!match) return null;
  if (isProse && !isProse(text, context.pos)) return null;

  const pages = options.pages();
  const needle = match.query.toLocaleLowerCase();
  const matches = rankWikilinkPages(pages, match.query);
  const completions: Completion[] = matches.map((page) => {
    const alias = needle
      ? (page.aliases ?? []).find(
          (entry) =>
            entry.toLocaleLowerCase() === needle || entry.toLocaleLowerCase().includes(needle),
        )
      : undefined;

    return {
      label: page.title || page.path,
      detail: alias,
      info: page.path,
      type: "page",
      apply(view: EditorView, completion: Completion, from: number, to: number) {
        const insert = match.embed ? formatEmbed(page.id) : formatPageLink(page.id, match.alias);
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          annotations: pickedCompletion.of(completion),
          userEvent: "input.complete",
        });
      },
    };
  });

  const exact = matches.some(
    (page) =>
      (page.title || page.path).toLocaleLowerCase() === needle ||
      page.id.toLocaleLowerCase() === needle ||
      (page.aliases ?? []).some((alias) => alias.toLocaleLowerCase() === needle),
  );
  const create = options.createPage;
  if (!match.embed && create && match.query && !exact && options.canCreatePage?.() !== false) {
    const title = match.query;
    const label = options.labels?.createPage?.(title) ?? `Create “${title}”`;
    const detail = options.labels?.createPageDetail ?? "New page";
    completions.push({
      label,
      detail,
      type: "page-create",
      apply(view: EditorView, completion: Completion, from: number, to: number) {
        const doc = view.state.doc;
        void Promise.resolve()
          .then(() => create(title))
          .then((page) => {
            if (!page || view.state.doc !== doc) return;
            const link = formatPageLink(page.id, match.alias);
            view.dispatch({
              changes: { from, to, insert: link },
              selection: { anchor: from + link.length },
              annotations: pickedCompletion.of(completion),
              userEvent: "input.complete",
            });
            view.focus();
          })
          .catch((error) => options.onError?.(error));
      },
    });
  }

  if (!completions.length) return null;

  return {
    from: match.from,
    to: match.to,
    options: completions,
    filter: false,
  };
}
