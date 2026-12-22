import type { WorkspaceStore } from "@typbase/storage";
import type { PublishSettings } from "@typbase/typing";

import type { AtprotoService } from "~/lib/atproto";

import { pageContextBinding } from "~/lib/pageContext";
import { customFontCss } from "~/lib/postFonts";
import { summarize } from "~/lib/postSummary";
import { injectHead, postPath } from "~/lib/publicPost";
import { publishPrelude, publishThemePalette } from "~/lib/publishPrelude";
import { renderInWorker, setPublishRequestStore } from "~/lib/renderWorker";
import { paletteCss, typstCalloutCss } from "~/lib/typstHtmlStyle";

export interface PublishOptions {
  /** Overrides the workspace publish defaults for this one publish. */
  langs?: string[];
  tags?: string[];
  includePdf?: boolean;
}

export interface PublishResult {
  uri: string;
  publishedAt: number;
}

/**
 * Renders a page and publishes it. The rendered artifacts become blobs on the
 * signed-in PDS. The `at.typbase.post` record is first written as a draft in
 * the workspace space and then copied to the public repo by airspace's
 * `publish()`, so a failed publish leaves the draft behind instead of a
 * half-written public record.
 */
export async function publishPage(
  store: WorkspaceStore,
  atproto: AtprotoService,
  pageId: string,
  options: PublishOptions = {},
): Promise<PublishResult> {
  const page = store.getPage(pageId);
  if (!page) throw new Error(`No page named ${pageId}`);

  const settings = store.getPublishSettings();
  const effective: Required<PublishSettings> = {
    langs: options.langs ?? (page.lang ? [page.lang] : (settings.langs ?? [])),
    tags: options.tags ?? (page.tags.length ? page.tags : (settings.tags ?? [])),
    includePdf: options.includePdf ?? settings.includePdf ?? false,
  };

  const source = await store.loadPageText(pageId);
  const appSettings = store.getSettings();
  // Published pages are read on white in the public reader, so they get the
  // light palette and real page geometry rather than the workspace theme.
  const palette = publishThemePalette(appSettings, { theme: "light" });
  const context = pageContextBinding(store, pageId);
  const htmlPrelude = await publishPrelude(appSettings, {
    theme: "light",
    paged: false,
    context,
  });
  const pdfPrelude = await publishPrelude(appSettings, {
    theme: "light",
    pageSize: "a4",
    paged: true,
    context,
  });

  setPublishRequestStore(store);
  const rendered = await renderInWorker({
    pagePath: page.path,
    source,
    prelude: htmlPrelude,
    wants: "html",
    documentStyle: appSettings.documentStyle,
    spaceId: store.workspaceId,
    pageId,
    theme: palette,
  });
  if (!rendered.html) {
    throw new Error("Render produced no HTML; check the page diagnostics");
  }

  const airspace = atproto.requireWorkspace();
  const fontCss = await customFontCss(store);
  const injected = `<style>:root{${paletteCss(palette)}}</style>${fontCss ? `<style data-typbase-fonts>${fontCss}</style>` : ""}<style data-typbase-callouts>${typstCalloutCss()}.callout{margin-block:1em}</style>`;
  const postHtml = injectHead(rendered.html, injected);
  const html = await airspace.blobs.upload(new TextEncoder().encode(postHtml), {
    mimeType: "text/html",
  });

  let pdf: Awaited<ReturnType<typeof airspace.blobs.upload>> | undefined;
  if (effective.includePdf) {
    const renderedPdf = await renderInWorker({
      pagePath: page.path,
      source,
      prelude: pdfPrelude,
      wants: "pdf",
      documentStyle: appSettings.documentStyle,
      spaceId: store.workspaceId,
      theme: palette,
    });
    if (renderedPdf.pdf) {
      pdf = await airspace.blobs.upload(renderedPdf.pdf, { mimeType: "application/pdf" });
    }
  }

  const now = new Date().toISOString();
  const origin = (atproto.appUrl || window.location.origin).replace(/\/+$/, "");
  const did = atproto.requireSession().did;

  await airspace.workspace.post.put(pageId, {
    title: page.title,
    summary: page.description?.trim() || summarize(source),
    html: html.blob,
    ...(pdf ? { pdf: pdf.blob } : {}),
    source,
    sourceUri: `${origin}${postPath(did, pageId)}`,
    langs: effective.langs,
    tags: effective.tags,
    createdAt: now,
    updatedAt: now,
  });

  // The first publish has no public record to guard. Later ones swap the CID
  // the reader just saw.
  const live = await airspace.post.get(pageId);
  const published = await airspace.workspace.post.publish(pageId, {
    ...(live ? { ifMatch: live.cid } : {}),
    transform: (value) => ({ ...value, publishedAt: now }),
  });

  const publishedAt = Date.now();
  await store.setPagePublished(pageId, publishedAt, published.uri);

  return { uri: published.uri, publishedAt };
}

export async function unpublishPage(
  store: WorkspaceStore,
  atproto: AtprotoService,
  pageId: string,
): Promise<void> {
  const page = store.getPage(pageId);
  if (!page) return;

  const airspace = atproto.requireWorkspace();
  await airspace.post.delete(pageId);
  await store.setPagePublished(pageId, null, null);
}
