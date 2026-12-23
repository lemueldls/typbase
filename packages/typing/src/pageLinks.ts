/** A page link target with an optional heading or label fragment. */
export interface PageLinkTarget {
  pageId: string;
  anchor?: string;
}

/** Splits `page-id#anchor` at the first `#`. */
export function splitPageTarget(value: string): PageLinkTarget {
  const hash = value.indexOf("#");
  if (hash < 0) return { pageId: value };

  const pageId = value.slice(0, hash);
  const anchor = value.slice(hash + 1);

  return anchor ? { pageId, anchor } : { pageId };
}

/** Parses a `typbase://page/<id>#<anchor>` link, or null for other URLs. */
export function parsePageHref(href: string): PageLinkTarget | null {
  const prefix = "typbase://page/";
  if (!href.startsWith(prefix)) return null;

  const target = splitPageTarget(href.slice(prefix.length));
  return target.pageId ? target : null;
}

/** Formats a page target as the app's internal URL. */
export function formatPageHref(pageId: string, anchor?: string): string {
  return `typbase://page/${pageId}${anchor ? `#${anchor}` : ""}`;
}
