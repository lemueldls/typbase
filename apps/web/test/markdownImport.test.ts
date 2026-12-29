import { MemoryBackend, WorkspaceStore } from "@typbase/storage";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import type { ImportBundle } from "../src/lib/import/types";

import { applyImportPlan } from "../src/lib/import/apply";
import { readObsidianDirectory, readObsidianZip } from "../src/lib/import/obsidian";
import { buildImportPlan } from "../src/lib/import/plan";
import { htmlToMarkdown } from "../src/lib/markdown/export";
import { parseFrontmatter } from "../src/lib/markdown/frontmatter";
import { markdownToTypst, scanMarkdownAnchors } from "../src/lib/markdown/import";

describe("markdown to typst", () => {
  it("converts core markdown constructs and links", () => {
    const result = markdownToTypst(
      `# Heading

Hello **bold** and *em* and \`code\`.

- one
- two

> [!warning] Careful
> Body

| A | B |
|---|---|
| 1 | 2 |

\`\`\`ts
const x = 1
\`\`\`

$E = mc^2$

See [[Target#Intro|the intro]] and [[Missing]].
`,
      {
        currentPageId: "page-a",
        resolvePage(target) {
          if (target !== "Target") return null;
          return {
            id: "page-b",
            title: "Target",
            resolveAnchor(anchor) {
              return anchor.toLowerCase() === "intro" ? "intro" : undefined;
            },
          };
        },
        resolveCurrentAnchor: () => undefined,
        resolveAsset: () => null,
      },
    );

    expect(result.source).toContain("= Heading");
    expect(result.source).toContain("*bold*");
    expect(result.source).toContain("_em_");
    expect(result.source).toContain("`code`");
    expect(result.source).toContain('typbase.callout(kind: "warning", title: [Careful])');
    expect(result.source).toContain("#table(");
    expect(result.source).toContain("```ts\nconst x = 1\n```");
    expect(result.source).toContain("$E = m c^2$");
    expect(result.source).toContain('typbase.page-link("page-b#intro")[the intro]');
    expect(result.source).toContain("Missing");
    expect(result.warnings.some((warning) => warning.includes("Unresolved page link"))).toBe(true);
  });

  it("converts assets, task items, footnotes, and wikilink embeds", () => {
    const result = markdownToTypst(
      `- [ ] todo
- [x] done

![[image.png|300]]

![[Other]]

Footnote[^1].

[^1]: Note text.
`,
      {
        currentPageId: "page-a",
        currentSourcePath: "Note.md",
        resolvePage(target) {
          return target === "Other"
            ? { id: "page-b", title: "Other", resolveAnchor: () => undefined }
            : null;
        },
        resolveCurrentAnchor: () => undefined,
        resolveAsset(source) {
          return source === "image.png"
            ? { reference: "/typbase/blob/abcdef0123456789.png", mime: "image/png" }
            : null;
        },
      },
    );

    expect(result.source).toContain("[ ] todo");
    expect(result.source).toContain("[x] done");
    expect(result.source).toContain(
      '#image("/typbase/blob/abcdef0123456789.png", alt: "image", width: 300pt)',
    );
    expect(result.source).toContain('typbase.embed("page-b")');
    expect(result.source).toContain("#footnote[Note text.]");
  });

  it("scans headings and block anchors", () => {
    const anchors = scanMarkdownAnchors(`# Hello, World!\n\nText ^block-1\n\n# Hello, World!\n`);
    expect(anchors.headings.map((heading) => heading.id)).toEqual(["hello-world", "hello-world-2"]);
    expect(anchors.blockIds).toEqual(["block-1"]);
  });
});

describe("obsidian import", () => {
  const vault = zipSync({
    "Vault/Home.md": strToU8(
      `---\ntitle: Home\naliases: [Start, Main]\ntags: [one, two]\ndescription: Vault home\n---\n\nSee [[Folder/Target#Intro|intro]] and ![[pic.png]].\n`,
    ),
    "Vault/Folder/Target.md": strToU8(`# Target\n\n## Intro\n\nBody.\n`),
    "Vault/pic.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "Vault/.obsidian/app.json": strToU8("{}"),
  });

  it("plans, applies, and writes blobs and links", async () => {
    const bundle = await readObsidianZip(Object.assign(new Blob([vault]), { name: "Vault.zip" }));
    expect(bundle.name).toBe("Vault");
    expect(bundle.notes).toHaveLength(2);

    const plan = await buildImportPlan(bundle);
    expect(plan.pages.map((page) => page.path)).toEqual([
      "pages/home.typ",
      "pages/folder/target.typ",
    ]);
    expect(plan.categories).toEqual(["Folder"]);

    const store = await WorkspaceStore.open(new MemoryBackend(), "import-test", { seed: false });
    const applied = await applyImportPlan(store, plan, { name: "Custom Workspace" });
    expect(store.getSettings().name).toBe("Custom Workspace");
    expect(applied.pages).toHaveLength(2);
    const home = applied.pages.find((page) => page.title === "Home");
    const target = applied.pages.find((page) => page.title === "Target");
    expect(home).toBeDefined();
    expect(target).toBeDefined();
    expect(store.getSettings().homePageId).toBe(home!.id);
    expect(home?.aliases).toEqual(["Start", "Main"]);
    expect(home?.tags).toEqual(["one", "two"]);
    const source = await store.loadPageText(home!.id);
    expect(source).toContain(`typbase.page-link("${target!.id}#intro")`);
    expect(source).toContain("#image(");
    const blobs = await store.listBlobs();
    expect(blobs.length).toBeGreaterThan(0);
  });

  it("reads folder handles through entries()", async () => {
    const file = (name: string, text: string): FileSystemFileHandle =>
      ({
        kind: "file",
        name,
        getFile: async () => new File([text], name),
      }) as unknown as FileSystemFileHandle;
    const folder = (name: string, entries: Array<[string, FileSystemHandle]>) =>
      ({
        kind: "directory",
        name,
        async *entries() {
          yield* entries;
        },
      }) as unknown as FileSystemDirectoryHandle;

    const directory = folder("Vault", [
      ["Home.md", file("Home.md", "# Home\n")],
      ["Guides", folder("Guides", [["Guide.md", file("Guide.md", "# Guide\n")]])],
    ]);
    const bundle = await readObsidianDirectory(directory);
    expect(bundle.name).toBe("Vault");
    expect(bundle.notes.map((note) => note.sourcePath).sort()).toEqual([
      "Guides/Guide.md",
      "Home.md",
    ]);
  });

  it("consumes the existing Obsidian export frontmatter and links", async () => {
    const exported = await htmlToMarkdown(
      `<html><body><h2>Roundtrip Note</h2><p>See <a href="typbase://page/page-b">Target</a>.</p></body></html>`,
      {
        dialect: "obsidian",
        page: {
          id: "page-a",
          title: "Roundtrip Note",
          path: "pages/roundtrip-note.typ",
          tags: ["one"],
          aliases: ["Old Name"],
          description: "Summary",
          lang: "en-GB",
          cover: "https://example.com/cover.png",
        },
        pages: [
          {
            id: "page-a",
            title: "Roundtrip Note",
            path: "pages/roundtrip-note.typ",
            stem: "roundtrip-note",
            exported: true,
          },
          {
            id: "page-b",
            title: "Target",
            path: "pages/target.typ",
            stem: "target",
            exported: true,
          },
        ],
        store: {
          async getBlob() {
            return null;
          },
        },
      },
    );
    const bundle: ImportBundle = {
      kind: "obsidian",
      name: "Roundtrip",
      notes: [
        { key: "n1", sourcePath: "Roundtrip Note.md", markdown: exported.markdown },
        { key: "n2", sourcePath: "Target.md", markdown: "= Target\n" },
      ],
      assets: [],
      warnings: [],
    };
    const plan = await buildImportPlan(bundle);
    expect(plan.pages[0]).toMatchObject({
      title: "Roundtrip Note",
      description: "Summary",
      tags: ["one"],
      aliases: ["Old Name"],
      lang: "en-GB",
      cover: "https://example.com/cover.png",
    });
    const store = await WorkspaceStore.open(new MemoryBackend(), "roundtrip", { seed: false });
    const applied = await applyImportPlan(store, plan);
    const source = await store.loadPageText(applied.pages[0]!.id);
    expect(source).toContain("typbase.page-link");
  });

  it("maps exported frontmatter back into page metadata", async () => {
    const bundle: ImportBundle = {
      kind: "obsidian",
      name: "Roundtrip",
      notes: [
        {
          key: "n1",
          sourcePath: "Note.md",
          markdown: `---\ntitle: "My Note"\ndescription: "Summary"\ntags: ["a","b"]\naliases: ["Old Name"]\nlang: "en-GB"\ncover: "https://example.com/cover.png"\n---\n\nBody.\n`,
        },
      ],
      assets: [],
      warnings: [],
    };
    const parsed = parseFrontmatter(bundle.notes[0]!.markdown);
    expect(parsed.data.title).toBe("My Note");
    const plan = await buildImportPlan(bundle);
    expect(plan.pages[0]).toMatchObject({
      title: "My Note",
      description: "Summary",
      tags: ["a", "b"],
      aliases: ["Old Name"],
      lang: "en-GB",
      cover: "https://example.com/cover.png",
    });
  });
});
