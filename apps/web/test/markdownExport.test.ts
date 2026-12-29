import { hashBytes } from "@typbase/storage";
import { describe, expect, it } from "vitest";

import {
  allocateMarkdownStems,
  htmlToMarkdown,
  markdownStem,
  resolveAssetPlaceholders,
  type MarkdownPageRef,
} from "../src/lib/markdown/export";

const pages: MarkdownPageRef[] = [
  {
    id: "page-a",
    title: "My Note",
    path: "pages/my-note.typ",
    stem: "my-note",
    exported: true,
  },
  {
    id: "page-b",
    title: "Other Page",
    path: "pages/other-page.typ",
    stem: "other-page",
    exported: true,
  },
];

const page = {
  id: "page-a",
  title: "My Note",
  path: "pages/my-note.typ",
  tags: ["test"],
};

function html(body: string): string {
  return `<html><head><style>body{}</style></head><body>${body}</body></html>`;
}

const store = {
  async getBlob(): Promise<Uint8Array | null> {
    return null;
  },
};

describe("markdown export", () => {
  it("writes Obsidian frontmatter, wikilinks, code, and math", async () => {
    const result = await htmlToMarkdown(
      html(`
        <h2>My Note</h2>
        <p>Hello <strong>world</strong>. See <a href="typbase://page/page-b">Other Page</a>.</p>
        <pre><code class="language-ts">const x = 1;</code></pre>
        <math><mi>x</mi><mo>+</mo><mn>1</mn></math>
      `),
      { dialect: "obsidian", page, pages, store },
    );

    expect(result.markdown).toContain('title: "My Note"');
    expect(result.markdown).toContain('tags: ["test"]');
    expect(result.markdown).not.toContain("# My Note");
    expect(result.markdown).toContain("[[other-page]]");
    expect(result.markdown).toContain("```ts\nconst x = 1;\n```");
    expect(result.markdown).toContain("$x + 1$");
    expect(result.warnings).toEqual([]);
  });

  it("writes GFM links only for pages in the bundle", async () => {
    const result = await htmlToMarkdown(
      html(`
        <h2>My Note</h2>
        <p><a href="typbase://page/page-b">Other Page</a> and
        <a href="typbase://page/page-c">Missing</a>.</p>
      `),
      {
        dialect: "gfm",
        page,
        pages: [
          pages[0]!,
          pages[1]!,
          {
            id: "page-c",
            title: "Not Exported",
            path: "pages/not-exported.typ",
            stem: "not-exported",
            exported: false,
          },
        ],
        store,
      },
    );

    expect(result.markdown).toContain("# My Note");
    expect(result.markdown).toContain("[Other Page](<other-page.md>)");
    expect(result.markdown).not.toContain("not-exported.md");
    expect(result.markdown).toContain("Missing");
    expect(result.warnings.some((warning) => warning.includes("Not Exported"))).toBe(true);
  });

  it("keeps anchor fragments in exported page links", async () => {
    const gfm = await htmlToMarkdown(
      html('<h2 id="intro">Intro</h2><p><a href="typbase://page/page-b#intro">Intro</a></p>'),
      { dialect: "gfm", page, pages, store },
    );
    expect(gfm.markdown).toContain("[Intro](<other-page.md#intro>)");

    const obsidian = await htmlToMarkdown(
      html('<h2 id="intro">Intro</h2><p><a href="typbase://page/page-b#intro">Other Page</a></p>'),
      { dialect: "obsidian", page, pages, store },
    );
    expect(obsidian.markdown).toContain("[[other-page#Intro]]");
  });

  it("extracts blob images into attachments", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const hash = (await hashBytes(bytes)).slice(0, 16);
    const result = await htmlToMarkdown(
      html(`<p><img src="/typbase/blob/${hash}.png" alt="Pixel"></p>`),
      {
        dialect: "obsidian",
        page,
        pages,
        store: {
          async getBlob(requested: string) {
            return requested === hash ? bytes : null;
          },
        },
      },
    );

    expect(result.markdown).toContain(`![Pixel](attachments/${hash}.png)`);
    expect(result.assets.get(`attachments/${hash}.png`)).toEqual(bytes);
  });

  it("uses the MathML copy instead of the positioned glyphs", async () => {
    const result = await htmlToMarkdown(
      html(`
        <div class="tb-math" role="math" aria-label="x plus one">
          <div class="tb-math-html" aria-hidden="true">
            <span class="tb-math-g">x</span>
            <span class="tb-math-g">+</span>
            <span class="tb-math-g">1</span>
          </div>
          <span class="tb-math-mathml">
            <math><mi>x</mi><mo>+</mo><mn>1</mn></math>
          </span>
        </div>
      `),
      { dialect: "obsidian", page, pages, store },
    );

    expect(result.markdown).toContain("$x + 1$");
    expect(result.markdown).not.toContain("x+1");
    expect(result.markdown.match(/\$x \+ 1\$/g)).toHaveLength(1);
  });

  it("exports callouts as Obsidian syntax and GitHub alerts", async () => {
    const aside = `
      <aside class="callout callout-warning" data-callout="warning">
        <div class="callout-title">Careful</div>
        <p>Check the <strong>wiring</strong>.</p>
      </aside>
    `;
    const obsidian = await htmlToMarkdown(html(aside), {
      dialect: "obsidian",
      page,
      pages,
      store,
    });
    expect(obsidian.markdown).toContain("> [!warning] Careful\n> Check the **wiring**.");

    const gfm = await htmlToMarkdown(html(aside), {
      dialect: "gfm",
      page,
      pages,
      store,
    });
    expect(gfm.markdown).toContain("> [!WARNING]\n> **Careful**\n> Check the **wiring**.");

    const unknown = await htmlToMarkdown(
      html(`<aside class="callout callout-question"><p>Why?</p></aside>`),
      { dialect: "gfm", page, pages, store },
    );
    expect(unknown.markdown).toContain("> **Question**\n> Why?");
    expect(unknown.warnings.some((warning) => warning.includes("not a GitHub alert"))).toBe(true);
  });

  it("keeps sanitized embedded HTML only when asked", async () => {
    const svg = `<svg viewBox="0 0 10 10"><script>alert(1)</script><text>Frame</text></svg>`;
    const plain = await htmlToMarkdown(html(`<p>Before</p>${svg}`), {
      dialect: "obsidian",
      page,
      pages,
      store,
    });
    expect(plain.markdown).not.toContain("<svg");
    expect(plain.warnings.some((warning) => warning.includes("framed block"))).toBe(true);

    const embedded = await htmlToMarkdown(
      html(`<p><a href="typbase://page/page-b">Other Page</a></p>${svg}`),
      { dialect: "obsidian", page, pages, store, embedHtml: true },
    );
    expect(embedded.markdown).toContain("<svg");
    expect(embedded.markdown.toLowerCase()).toContain('viewbox="0 0 10 10"');
    expect(embedded.markdown).not.toContain("<script");
    expect(embedded.markdown).not.toContain("typbase://");

    const lichen = await htmlToMarkdown(html(svg), {
      dialect: "lichen",
      page,
      pages,
      store,
      embedHtml: true,
    });
    expect(lichen.markdown).not.toContain("<svg");
    expect(lichen.warnings.some((warning) => warning.includes("Lichen disables raw HTML"))).toBe(
      true,
    );
  });

  it("keeps merged-cell tables as HTML when embedded HTML is enabled", async () => {
    const table = `<table><tr><td colspan="2"><a href="typbase://page/page-b">Other Page</a></td></tr><tr><td>A</td><td>B</td></tr></table>`;
    const plain = await htmlToMarkdown(html(table), {
      dialect: "gfm",
      page,
      pages,
      store,
    });
    expect(plain.warnings.some((warning) => warning.includes("merged cells"))).toBe(true);

    const embedded = await htmlToMarkdown(html(table), {
      dialect: "gfm",
      page,
      pages,
      store,
      embedHtml: true,
    });
    expect(embedded.markdown).toContain('colspan="2"');
    expect(embedded.markdown).toContain('href="other-page.md"');
  });

  it("drops framed SVG with a warning", async () => {
    const result = await htmlToMarkdown(
      html(`<p>Before</p><svg viewBox="0 0 10 10"><text>Frame</text></svg><p>After</p>`),
      { dialect: "lichen", page, pages, store },
    );

    expect(result.markdown).not.toContain("<svg");
    expect(result.markdown).toContain("Before");
    expect(result.warnings.some((warning) => warning.includes("framed block"))).toBe(true);
  });

  it("writes page metadata into frontmatter", async () => {
    const result = await htmlToMarkdown(html(`<p>Body</p>`), {
      dialect: "obsidian",
      page: {
        ...page,
        description: "A short summary",
        aliases: ["Old Name", "Another"],
        lang: "en-GB",
        cover: "https://example.com/cover.png",
      },
      pages,
      store,
    });

    expect(result.markdown).toContain('description: "A short summary"');
    expect(result.markdown).toContain('aliases: ["Old Name","Another"]');
    expect(result.markdown).toContain('lang: "en-GB"');
    expect(result.markdown).toContain('cover: "https://example.com/cover.png"');
  });

  it("uses link targets and asset placeholders for direct Lichen export", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const hash = (await hashBytes(bytes)).slice(0, 16);
    const result = await htmlToMarkdown(
      html(
        `<p><a href="typbase://page/page-b">Other Page</a></p><p><img src="/typbase/blob/${hash}.png" alt="Pixel"></p>`,
      ),
      {
        dialect: "lichen",
        page,
        pages: [
          { ...pages[0]!, linkTarget: "overview" },
          { ...pages[1]!, linkTarget: "other-slug" },
        ],
        store: {
          async getBlob() {
            return bytes;
          },
        },
        frontmatter: false,
        assetMode: "placeholder",
      },
    );

    expect(result.markdown).not.toContain("---");
    expect(result.markdown).toContain("[[other-slug]]");
    expect(result.markdown).toContain(`typbase-asset://attachments/${hash}.png`);
    expect(result.assets.has(`attachments/${hash}.png`)).toBe(true);

    const resolved = resolveAssetPlaceholders(
      result.markdown,
      new Map([[`attachments/${hash}.png`, `/blob/did:plc:me/bafypng`]]),
    );
    expect(resolved.markdown).toContain(`![Pixel](/blob/did:plc:me/bafypng)`);
    expect(resolved.missing).toEqual([]);
  });

  it("unlinks Lichen targets that are not in the export", async () => {
    const result = await htmlToMarkdown(
      html(`<p><a href="typbase://page/page-b">Other Page</a></p>`),
      {
        dialect: "lichen",
        page,
        pages: [pages[0]!, { ...pages[1]!, linkTarget: undefined }],
        store,
        frontmatter: false,
      },
    );

    expect(result.markdown).toContain("Other Page");
    expect(result.markdown).not.toContain("[[");
    expect(result.warnings.some((warning) => warning.includes("not in this export"))).toBe(true);
  });

  it("allocates stable unique stems", () => {
    const stems = allocateMarkdownStems(
      [
        { id: "a", title: "Same", path: "pages/a.typ" },
        { id: "b", title: "Same", path: "pages/b.typ" },
        { id: "c", title: "選項", path: "pages/c.typ" },
        { id: "d", title: "README", path: "pages/readme.typ" },
      ],
      new Set(["b"]),
    );

    expect(stems.get("b")).toBe("same");
    expect(stems.get("a")).toBe("same-2");
    expect(stems.get("c")).toBe("選項");
    expect(stems.get("d")).toBe("readme-2");
    expect(markdownStem("", "pages/Fallback.typ")).toBe("fallback");
  });
});
