import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { WikilinkAnchor, WikilinkPage } from "@typbase/typing";

import { pickedCompletion } from "@codemirror/autocomplete";
import { formatEmbed, formatPageLink, matchWikilink, rankWikilinkPages } from "@typbase/typing";

export interface WikilinkOptions {
  pages: () => readonly WikilinkPage[];
  /** Anchors for one page, used after `#`. */
  anchors?: (pageId: string) => readonly WikilinkAnchor[];
  /** The open page, so `[[#Heading]]` can target it. */
  currentPageId?: () => string | undefined;
  createPage?: (title: string) => Promise<WikilinkPage | null> | WikilinkPage | null;
  /** Rechecked when completions open so read-only changes hide page creation. */
  canCreatePage?: () => boolean;
  labels?: {
    createPage?: (title: string) => string;
    createPageDetail?: string;
  };
  onError?: (error: unknown) => void;
}

function findWikilinkPage(pages: readonly WikilinkPage[], query: string): WikilinkPage | undefined {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return undefined;

  const exact = pages.find(
    (page) =>
      (page.title || page.path).toLocaleLowerCase() === needle ||
      page.id.toLocaleLowerCase() === needle ||
      (page.aliases ?? []).some((alias) => alias.toLocaleLowerCase() === needle),
  );
  if (exact) return exact;

  return rankWikilinkPages(pages, query)[0];
}

/** Completion for `[[page]]`, `[[page#anchor|alias]]`, and `![[page]]` snippets. */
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

  if (match.hasAnchor) {
    if (match.embed) return null;
    const page = findWikilinkPage(pages, match.query);
    const pageId = page?.id ?? (match.query ? undefined : options.currentPageId?.());
    if (!pageId) return null;

    const needle = match.anchor.toLocaleLowerCase();
    const anchorOptions = options.anchors?.(pageId) ?? [];
    const anchors = anchorOptions
      .filter(
        (anchor) =>
          !needle ||
          (anchor.title || anchor.id).toLocaleLowerCase().includes(needle) ||
          anchor.id.toLocaleLowerCase().includes(needle),
      )
      .sort((left, right) => {
        const leftTitle = (left.title || left.id).toLocaleLowerCase();
        const rightTitle = (right.title || right.id).toLocaleLowerCase();
        const leftStarts = leftTitle.startsWith(needle) ? 0 : 1;
        const rightStarts = rightTitle.startsWith(needle) ? 0 : 1;

        return leftStarts - rightStarts || leftTitle.localeCompare(rightTitle);
      });

    const completions = anchors.map((anchor: WikilinkAnchor): Completion => {
      const title = anchor.title || anchor.id;

      return {
        label: title,
        info: anchor.id,
        type: anchor.kind === "heading" ? "heading" : "label",
        apply(view: EditorView, completion: Completion, from: number, to: number) {
          const insert = formatPageLink(pageId, match.alias || title, anchor.id);
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + insert.length },
            annotations: pickedCompletion.of(completion),
            userEvent: "input.complete",
          });
        },
      };
    });

    if (!completions.length) return null;

    return {
      from: match.from,
      to: match.to,
      options: completions,
      filter: false,
    };
  }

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
  if (
    !match.embed &&
    !match.hasAnchor &&
    create &&
    match.query &&
    !exact &&
    options.canCreatePage?.() !== false
  ) {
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
