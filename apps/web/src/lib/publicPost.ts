import type { PostValue, PublicPostsClient } from "@typbase/spaces";

/** The record key a public post URI points at. */
export function postRkey(uri: string): string {
  return uri.split("/").filter(Boolean).pop() ?? uri;
}

/** App-relative path for one public post. */
export function postPath(did: string, rkey: string): string {
  return `/p/${did}/${rkey}`;
}

/** Reads the rendered HTML blob behind a public post, or null when missing. */
export async function fetchPostHtml(
  client: PublicPostsClient,
  value: PostValue,
): Promise<string | null> {
  const url = await client.blobs.url(value.html);
  if (!url) return null;

  const response = await fetch(url);
  if (!response.ok) return null;

  return response.text();
}

/** Adds document-head content to a full or fragment HTML document. */
export function injectHead(html: string, head: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${head}`);
  }

  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html([^>]*)>/i, `<html$1><head>${head}</head>`);
  }

  return `${head}${html}`;
}
