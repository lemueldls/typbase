import type { NuxtPage } from "@nuxt/test-utils/e2e";

import { createPage, setup, url } from "@nuxt/test-utils/e2e";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Full-app e2e: a real dev server, a real Chromium, a real OPFS workspace.
 * State is created through `window.__typbase.store` (dev-only) instead of the
 * UI, so tests exercise the engine and the editor rather than dialogs.
 */

describe("typbase app", async () => {
  await setup({
    rootDir: fileURLToPath(new URL("../", import.meta.url)),
    dev: true,
    browser: true,
    browserOptions: { type: "chromium" },
    // Own build dir and no lock check, so a running `pnpm dev` does not block
    // the suite and the two servers do not share `.nuxt`.
    nuxtConfig: { buildDir: ".nuxt-e2e" },
    env: { NUXT_IGNORE_LOCK: "1" },
    setupTimeout: 300_000,
  });

  /** First run shows the storage chooser, so set the mode before the app boots. */
  async function openApp(page: NuxtPage, path = "/app"): Promise<void> {
    await page.addInitScript(() => localStorage.setItem("typbase:storageMode", "opfs"));
    // NuxtPage.goto does not resolve the path. `url()` does.
    await page.goto(url(path), { waitUntil: "load" });

    await page.waitForSelector(".sidebar", { timeout: 180_000 });
    await page.waitForSelector(".cm-editor", { timeout: 180_000 });
    await page.waitForFunction(() => document.fonts.status === "loaded", null, {
      timeout: 60_000,
    });
  }

  async function createTestPage(
    page: NuxtPage,
    input: { title: string; content: string; kind?: "document" | "notebook" },
  ): Promise<string> {
    const id = await page.evaluate(async (pageInput) => {
      const store = window.__typbase.store;
      const meta = await store.createPage(pageInput);

      return meta.id;
    }, input);

    return id;
  }

  async function showPage(page: NuxtPage, id: string, mode: string): Promise<void> {
    await page.evaluate(
      ({ pageId, viewMode }) => {
        window.__typbase.openPage(pageId);
        window.__typbase.setMode(viewMode);
      },
      { pageId: id, viewMode: mode },
    );

    await page.waitForSelector(".cm-editor", { timeout: 120_000 });
  }

  /** A cursor popup sits beside the caret line and stays inside the pane. */
  async function expectPopupNearCursor(page: NuxtPage, selector: string): Promise<void> {
    await expect
      .poll(() =>
        page.evaluate((popupSelector) => {
          const view = window.__typbase.view!;
          const pane = document.querySelector(".editable-pane");
          const popup = document.querySelector(popupSelector)?.closest(".ui-cursor-popup");
          if (!pane || !popup) return false;

          const coords = view.coordsAtPos(view.state.selection.main.from);
          if (!coords) return false;

          const paneRect = pane.getBoundingClientRect();
          const box = popup.getBoundingClientRect();
          const gap = Math.min(
            Math.abs(box.top - coords.bottom),
            Math.abs(coords.top - box.bottom),
          );

          return (
            gap <= 12 &&
            Math.abs(box.left - coords.left) <= 2 &&
            box.left >= paneRect.left - 1 &&
            box.right <= paneRect.right + 1
          );
        }, selector),
      )
      .toBe(true);
  }

  /**
   * Graph settings persist across the shared context. Local mode from an
   * earlier test would scope the graph to a single page.
   */
  async function resetGraphLocal(page: NuxtPage): Promise<void> {
    await page.evaluate(() => {
      window.__typbase.store.updateSettings({ graph: { local: false } });
    });
    await page.waitForTimeout(300);
  }

  /** The app bar is on by default. Tests that hide it use the same switch. */
  async function setAppBar(page: NuxtPage, visible: boolean): Promise<void> {
    const present = (await page.locator(".app-bar").count()) > 0;
    if (present === visible) return;

    await page.keyboard.press("Control+Comma");
    await page.waitForSelector(".settings", { timeout: 30_000 });
    await page.locator(".settings__tab", { hasText: "Appearance" }).click();
    await page.getByRole("switch", { name: "App bar" }).click();
    await page.keyboard.press("Escape");

    if (visible) await page.waitForSelector(".app-bar", { timeout: 30_000 });
    else
      await page.waitForFunction(() => !document.querySelector(".app-bar"), null, {
        timeout: 30_000,
      });
  }

  async function enableAppBar(page: NuxtPage): Promise<void> {
    await setAppBar(page, true);
  }

  async function disableAppBar(page: NuxtPage): Promise<void> {
    await setAppBar(page, false);
  }

  /**
   * Opens a page whose first paragraph has tall inline math and checks that
   * entering it keeps the prose baseline and the following block where the
   * render had them. With `font`, the workspace text face switches first and
   * the same check runs against the recompiled frame.
   */
  async function checkInlineMathBaseline(font?: string): Promise<void> {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: font ? `Inline math ${font}` : "Inline math stability",
      content: "A $x^2 + y^2 = z^2$ inline.\n\nAfter.\n",
    });
    await showPage(page, id, "write");

    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 2, null, {
      timeout: 60_000,
    });

    if (font) {
      await page.evaluate((requested) => {
        const store = window.__typbase.store!;
        const current = store.getSettings().font;

        store.updateSettings({
          font: current === requested ? "Iosevka Concrete Text" : requested,
        });
      }, font);

      // HTML text follows the workspace face through CSS. The render does not
      // need a new frame for a font swap, only the browser font stack.
      await page.waitForFunction(
        (requested) => getComputedStyle(document.body).fontFamily.includes(requested),
        font,
        { timeout: 60_000 },
      );
    }

    await page.waitForTimeout(800);

    const rendered = await page.evaluate(() => {
      const widgets = document.querySelectorAll(".typst-render");
      const widget = widgets[0]!;
      const rect = widget.getBoundingClientRect();
      const piece = widget.querySelector<HTMLElement>(".tb-math-piece")!;
      const mathRect = piece.getBoundingClientRect();
      const shift = Number.parseFloat(getComputedStyle(piece).verticalAlign) || 0;

      return {
        top: rect.top,
        baseline: mathRect.bottom + shift - rect.top,
        nextTop: widgets[1]!.getBoundingClientRect().top,
      };
    });

    const target = await page.evaluate(() => {
      const widget = document.querySelector(".typst-render")!;
      const rect = widget.getBoundingClientRect();

      return { x: rect.left + 5, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(500);

    const source = await page.evaluate(() => {
      const line = [...document.querySelectorAll(".cm-line")].find((element) =>
        element.textContent.startsWith("A "),
      )!;
      const rect = line.getBoundingClientRect();
      const probe = document.createElement("span");
      probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      line.append(probe);
      const baseline = probe.getBoundingClientRect().top - rect.top;
      probe.remove();
      const next = [...document.querySelectorAll(".typst-render")].at(-1)!;

      return {
        top: rect.top,
        baseline,
        paddingTop: getComputedStyle(line).paddingTop,
        nextTop: next.getBoundingClientRect().top,
      };
    });

    // The block's top and the text's baseline both stay where the render had
    // them; only the source's natural line box differs.
    expect(Math.abs(source.top - rendered.top)).toBeLessThan(0.5);
    expect(
      Math.abs(source.top + source.baseline - (rendered.top + rendered.baseline)),
    ).toBeLessThan(1);
    // Padding the first line must not push the next block down.
    expect(Math.abs(source.nextTop - rendered.nextTop)).toBeLessThan(0.5);
    await page.close();
  }

  it("boots into a workspace with an editor", async () => {
    const page = await createPage();
    await openApp(page);

    await expect(page.locator(".sidebar").count()).resolves.toBeGreaterThan(0);
    await expect(page.locator(".cm-editor").count()).resolves.toBeGreaterThan(0);
    await page.close();
  });

  it("publishes and exports positioned HTML math", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Math export",
      content:
        '= Math\n\nInline $a_1 + a_2 = b$.\n\n#math.equation(block: true, alt: "one half", $ frac(1, 2) $)\n',
    });

    const site = await page.evaluate(async (pageId) => {
      const store = window.__typbase.store;
      const settings = store.getSiteSettings();
      settings.pages[pageId] = { ...(settings.pages[pageId] ?? {}), visibility: "public" };
      store.updateSettings({ site: settings });
      return window.__typbase.siteBuild({ baseUrl: "https://example.test" });
    }, id);
    const pageHtml = site.files
      .filter((file) => file.name.endsWith(".html"))
      .map((file) => file.text ?? "")
      .find((text) => text.includes("tb-math"));
    expect(pageHtml).toBeTruthy();
    expect(pageHtml).toContain("tb-math-inline");
    expect(pageHtml).toContain("tb-math-piece");
    expect(pageHtml).toContain('role="math"');
    expect(pageHtml).toContain('aria-label="one half"');
    expect(pageHtml).toContain(".tb-math-piece{");
    expect(pageHtml).toContain("var(--color-text)");
    expect(pageHtml).not.toContain("background-var");
    expect(pageHtml).toContain("tb-math-mathml");
    expect(pageHtml).toContain("<math");
    expect(pageHtml).toContain(".tb-math-mathml{");

    const exported = await page.evaluate(
      (pageId) => window.__typbase.exportPage(pageId, { html: true }),
      id,
    );
    const exportHtml = exported.files.find((file) => file.name.endsWith(".html"))?.text ?? "";
    expect(exportHtml).toContain("tb-math-inline");
    expect(exportHtml).toContain("tb-math-piece");
    expect(exportHtml).toContain(".tb-math-piece{");
    expect(exportHtml).toContain("tb-math-mathml");
    expect(exportHtml).toContain("<math");
    expect(exportHtml).toContain(".tb-math-mathml{");

    await page.close();
  });

  it("renders document flow items as HTML", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "HTML items",
      content: "= Heading\n\nA paragraph with *bold* and $x^2$.\n\n- one\n- two\n",
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".typst-render.typst-html", { timeout: 60_000 });

    const widgets = page.locator(".typst-render.typst-html");
    await expect(widgets.count()).resolves.toBeGreaterThanOrEqual(4);
    const html = await widgets.nth(1).innerHTML();
    expect(html).toContain("<strong>");
    expect(html).toContain("tb-math-html");
    expect(html).toContain("tb-math-piece");
    expect(html).not.toContain("<math");
    expect(html).not.toContain("tb-math-mathml");

    // The page renderer setting switches document pages back to SVG.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      if (!store) throw new Error("missing store");
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "svg" } });
    });
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".typst-render.typst-html").length === 0 &&
        document.querySelectorAll(".typst-render svg").length >= 4,
      null,
      { timeout: 30_000 },
    );

    await page.evaluate(() => {
      const store = window.__typbase.store;
      if (!store) throw new Error("missing store");
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "html" } });
    });
    await page.waitForFunction(
      () => document.querySelectorAll(".typst-render.typst-html").length >= 4,
      null,
      { timeout: 30_000 },
    );

    await page.evaluate(() => window.__typbase.setMode("read"));
    await page.waitForSelector(".paged-preview__item", { timeout: 60_000 });
    await expect(page.locator(".paged-preview__item").count()).resolves.toBeGreaterThanOrEqual(4);

    await page.close();
  });

  it("pins fallback HTML frames to their compiled size", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "HTML fallback frame",
      content: "#rect(width: 10pt, height: 10pt)\n",
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".cm-content .typst-html--frame svg", { timeout: 60_000 });

    const frameMetrics = (selector: string) =>
      page.evaluate((sel) => {
        const item = document.querySelector(sel);
        const svg = item?.querySelector("svg");
        if (!item || !svg) return null;

        const box = svg.getBoundingClientRect();
        const style = getComputedStyle(item);
        const viewBox = (svg.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);

        return {
          width: box.width,
          height: box.height,
          containerWidth: item.clientWidth,
          renderW: style.getPropertyValue("--render-w").trim(),
          renderH: style.getPropertyValue("--render-h").trim(),
          viewBoxW: viewBox[2],
          viewBoxH: viewBox[3],
        };
      }, selector);

    // The editor container carries the compiled size, so the old render keeps
    // it while a resize waits for the next compile.
    const write = await frameMetrics(".cm-content .typst-html--frame");
    expect(write).not.toBeNull();
    expect(write!.renderW).toBe(`${write!.viewBoxW}px`);
    expect(write!.renderH).toBe(`${write!.viewBoxH}px`);
    expect(write!.width).toBeCloseTo(write!.viewBoxW, 0);
    expect(write!.height).toBeCloseTo(write!.viewBoxH, 0);

    // The split-view preview renders the same frame in its own container.
    await page.evaluate(() => window.__typbase.setMode("read"));
    await page.waitForSelector(".paged-preview__item.typst-html--frame svg", {
      timeout: 60_000,
    });

    const read = await frameMetrics(".paged-preview__item.typst-html--frame");
    expect(read).not.toBeNull();
    expect(read!.renderW).toBe(`${read!.viewBoxW}px`);
    expect(read!.renderH).toBe(`${read!.viewBoxH}px`);
    expect(read!.width).toBeCloseTo(read!.viewBoxW, 0);
    expect(read!.height).toBeCloseTo(read!.viewBoxH, 0);

    // Narrow the preview column without resizing the scroller, so no new
    // compile lands. The pinned SVG must keep its compiled width.
    await page.evaluate(() => {
      const inner = document.querySelector<HTMLElement>(".paged-preview__inner");
      if (inner) inner.style.maxWidth = "20rem";
    });
    await page.waitForTimeout(100);
    const narrowed = await frameMetrics(".paged-preview__item.typst-html--frame");
    expect(narrowed).not.toBeNull();
    expect(narrowed!.containerWidth).toBeLessThan(read!.containerWidth);
    expect(narrowed!.width).toBeCloseTo(read!.width, 0);

    await page.close();
  });

  it("scrolls wide display math inside its own block", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 900, height: 800 });
    await openApp(page);

    const term = "1/n ( t(n-1) + sum_(k=2)^(n-2) (t(k-1) + t(k)) )";
    const id = await createTestPage(page, {
      title: "Wide display math",
      content: `Before.\n\n$ t(n) <= O(n) + ${term} + ${term} + ${term} $\n\nAfter.\n`,
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".typst-math-scroll .tb-math", {
      timeout: 60_000,
    });

    const metrics = await page.evaluate(() => {
      const wrapper = document.querySelector<HTMLElement>(".typst-math-scroll")!;
      const content = document.querySelector<HTMLElement>(".cm-content")!;
      const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;

      return {
        wrapperWidth: wrapper.getBoundingClientRect().width,
        wrapperScroll: wrapper.scrollWidth,
        contentWidth: content.getBoundingClientRect().width,
        scrollerWidth: scroller.clientWidth,
      };
    });

    // The math overflows its wrapper, but the wrapper does not widen the
    // editor column.
    expect(metrics.wrapperScroll).toBeGreaterThan(metrics.wrapperWidth + 20);
    expect(metrics.contentWidth).toBeLessThanOrEqual(metrics.scrollerWidth);

    await page.close();
  });

  it("extends selection one rendered frame at a time", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Arrow selection",
      content: "Before.\n\n- item one\n- item two\n\nAfter.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(
      () => document.querySelectorAll(".cm-content .typst-render").length >= 3,
      null,
      { timeout: 60_000 },
    );

    await page.evaluate(() => {
      const view = window.__typbase.view!;

      view.focus();
      view.dispatch({ selection: { anchor: 0 } });
    });

    await page.keyboard.down("Shift");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.up("Shift");

    const selection = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const main = view.state.selection.main;

      return {
        to: main.to,
        firstItemEnd: view.state.doc.line(3).to,
        secondItemStart: view.state.doc.line(4).from,
      };
    });

    // The second step stops at the end of the first list item, instead of
    // letting CodeMirror's atomic block widgets select both list items.
    expect(selection.to).toBe(selection.firstItemEnd);
    expect(selection.to).toBeLessThan(selection.secondItemStart);

    await page.close();
  });

  it("keeps the visual column when entering a rendered block", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 1100, height: 800 });
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Visual column",
      content: "WWWW\n\n- item one\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(
      () => document.querySelectorAll(".cm-content .typst-render").length >= 1,
      null,
      { timeout: 60_000 },
    );

    const reset = async () => {
      await page.evaluate(() => {
        const view = window.__typbase.view!;

        view.focus();
        view.dispatch({ selection: { anchor: 4 } });
      });
      await page.waitForTimeout(100);
    };
    const caret = () =>
      page.evaluate(() => {
        const view = window.__typbase.view!;
        const head = view.state.selection.main.head;

        return {
          head,
          x: view.coordsAtPos(head)?.left ?? 0,
          line: view.state.doc.lineAt(head).text,
        };
      });

    await reset();
    const before = await page.evaluate(() => window.__typbase.view!.coordsAtPos(4)?.left ?? 0);

    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(100);

    const after = await caret();

    // The caret lands at the same visual x inside the proportional source
    // line, not at the same code-unit column.
    expect(after.line).toBe("- item one");
    expect(Math.abs(after.x - before)).toBeLessThan(8);

    // Vim normal mode enters the same block with j instead of skipping it.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: true },
      });
    });
    await page.waitForTimeout(300);
    await reset();
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    await page.waitForTimeout(100);

    const vimAfter = await caret();
    expect(vimAfter.line).toBe("- item one");
    expect(Math.abs(vimAfter.x - before)).toBeLessThan(8);

    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: false },
      });
    });
    await page.close();
  });

  it("reads a public post at its permalink", async () => {
    const page = await createPage();
    const did = "did:plc:abcdefghijklmnopqrstuvwx";
    const cid = "bafkqabdiorwwy";
    const postHtml =
      "<!doctype html><html><head><title>Test post</title></head><body><h1>Test post</h1><p>Hello from the post.</p></body></html>";
    const record = {
      uri: `at://${did}/at.typbase.post/page-1`,
      cid,
      value: {
        $type: "at.typbase.post",
        title: "Test post",
        summary: "A summary.",
        html: { $type: "blob", ref: { $link: cid }, mimeType: "text/html", size: postHtml.length },
        source: "= Test post\n\nHello from the post.",
        sourceUri: `https://typbase.at/p/${did}/page-1`,
        tags: ["test"],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    };

    const cors = { "access-control-allow-origin": "*", "content-type": "application/json" };

    await page.route("https://plc.directory/**", (route) =>
      route.fulfill({
        status: 200,
        headers: cors,
        body: JSON.stringify({
          id: did,
          service: [
            {
              id: "#atproto_pds",
              type: "AtprotoPersonalDataServer",
              serviceEndpoint: "https://pds.test",
            },
          ],
        }),
      }),
    );
    await page.route("https://pds.test/**", (route) => {
      const request = route.request();
      if (request.url().includes("/com.atproto.repo.getRecord")) {
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(record) });
      }
      if (request.url().includes("/com.atproto.sync.getBlob")) {
        return route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*", "content-type": "text/html" },
          body: postHtml,
        });
      }

      return route.fulfill({ status: 404, headers: cors, body: "{}" });
    });
    await page.route("https://public.api.bsky.app/**", (route) =>
      route.fulfill({ status: 404, headers: cors, body: "{}" }),
    );

    await page.goto(url(`/p/${did}/page-1`), { waitUntil: "load" });
    await page.waitForSelector(".post__frame", { timeout: 60_000 });

    const frame = page.locator(".post__frame");
    expect(await frame.getAttribute("title")).toBe("Test post");
    expect(await frame.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(await frame.getAttribute("srcdoc")).toContain("@font-face");
    expect(await frame.getAttribute("srcdoc")).toContain('<base target="_blank">');

    await expect(page.frameLocator(".post__frame").locator("h1").innerText()).resolves.toBe(
      "Test post",
    );
    await page.locator(".post__source .ui-collapsible__trigger").click();
    await page.waitForSelector(".post__source .cm-content", { timeout: 30_000 });
    expect(await page.locator(".post__source .cm-content").innerText()).toContain(
      "Hello from the post.",
    );
    expect(await page.locator(".post__source .cm-content").getAttribute("contenteditable")).toBe(
      "false",
    );
    await page.close();
  });

  it("puts the caret at the line end when clicking past a render", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Render click end",
      content: "= Heading\n\nBody.\n",
    });
    await showPage(page, id, "write");

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    });
    await page.waitForSelector(".typst-render.typst-html [data-tb-seg]", {
      timeout: 60_000,
    });

    const point = await page.evaluate(() => {
      const widget = document.querySelector(".typst-render.typst-html")!;
      const segment = widget.querySelector("[data-tb-seg]")!;
      const widgetRect = widget.getBoundingClientRect();
      const segmentRect = segment.getBoundingClientRect();

      return {
        x: Math.min(widgetRect.right - 2, segmentRect.right + 24),
        y: segmentRect.top + segmentRect.height / 2,
      };
    });
    await page.waitForFunction(() => !document.querySelector(".app__splash"), null, {
      timeout: 30_000,
    });
    await page.mouse.click(point.x, point.y);

    const caret = await page.evaluate(() => window.__typbase.view!.state.selection.main.head);
    expect(caret).toBe("= Heading".length);

    await page.close();
  });

  it("selects rendered text by dragging inside a block", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Rendered drag selection",
      content: "= Drag\n\nAlpha beta\n\nTail.\n",
    });
    await showPage(page, id, "write");
    await page.evaluate(() => {
      const view = window.__typbase.view!;

      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".typst-render.typst-html [data-tb-seg]")].some((element) =>
          element.textContent?.includes("Alpha"),
        ),
      null,
      { timeout: 60_000 },
    );

    const drag = await page.evaluate(() => {
      const segment = [
        ...document.querySelectorAll<HTMLElement>(".typst-render.typst-html [data-tb-seg]"),
      ].find((element) => element.textContent?.includes("Alpha"));
      const node = segment?.firstChild as Text | null;
      if (!node) throw new Error("missing rendered text");
      const charRect = (index: number) => {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      };
      const first = charRect(1);
      const last = charRect(3);
      const source = window.__typbase.view!.state.doc.toString();
      const expectedFrom = source.indexOf("lph");
      return {
        startX: first.left + 1,
        startY: (first.top + first.bottom) / 2,
        endX: last.right - 1,
        endY: (last.top + last.bottom) / 2,
        expectedFrom,
        expectedTo: expectedFrom + 3,
      };
    });

    await page.waitForFunction(() => !document.querySelector(".app__splash"), null, {
      timeout: 30_000,
    });
    await page.mouse.move(drag.startX, drag.startY);
    await page.mouse.down();
    await page.mouse.move(drag.endX, drag.endY, { steps: 8 });
    await page.waitForFunction(
      () =>
        Boolean(
          (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has(
            "typst-frame-drag",
          ),
        ),
      null,
      { timeout: 5_000 },
    );

    const during = await page.evaluate(() => ({
      rendered: document.querySelectorAll(".typst-render.typst-html").length,
      highlight: Boolean(
        (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has(
          "typst-frame-drag",
        ),
      ),
    }));
    expect(during.rendered).toBeGreaterThanOrEqual(3);
    expect(during.highlight).toBe(true);

    await page.mouse.up();
    const result = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const main = view.state.selection.main;
      return {
        from: main.from,
        to: main.to,
        text: view.state.sliceDoc(main.from, main.to),
        highlight: Boolean(
          (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has(
            "typst-frame-drag",
          ),
        ),
      };
    });

    expect(result.from).toBe(drag.expectedFrom);
    expect(result.to).toBe(drag.expectedTo);
    expect(result.text).toBe("lph");
    expect(result.highlight).toBe(false);
    await page.close();
  });

  it("keeps read mode while dragging to select rendered text", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Read drag selection",
      content: "= Read drag\n\nAlpha beta\n",
    });
    await showPage(page, id, "write");
    await page.evaluate(() => window.__typbase.setMode("read"));
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".paged-preview__item [data-tb-seg]")].some((element) =>
          element.textContent?.includes("Alpha"),
        ),
      null,
      { timeout: 60_000 },
    );
    await page.waitForFunction(() => !document.querySelector(".app__splash"), null, {
      timeout: 30_000,
    });

    const drag = await page.evaluate(() => {
      const segment = [
        ...document.querySelectorAll<HTMLElement>(".paged-preview__item [data-tb-seg]"),
      ].find((element) => element.textContent?.includes("Alpha"));
      const node = segment?.firstChild as Text | null;
      if (!node) throw new Error("missing rendered text");
      const charRect = (index: number) => {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      };
      const first = charRect(1);
      const last = charRect(3);
      return {
        startX: first.left + 1,
        startY: (first.top + first.bottom) / 2,
        endX: last.right - 1,
        endY: (last.top + last.bottom) / 2,
      };
    });

    await page.mouse.move(drag.startX, drag.startY);
    await page.mouse.down();
    await page.mouse.move(drag.endX, drag.endY, { steps: 8 });
    await page.mouse.up();

    const result = await page.evaluate(() => ({
      mode: window.__typbase.mode(),
      text: window.getSelection()?.toString() ?? "",
    }));
    expect(result.mode).toBe("read");
    expect(result.text).toBe("lph");
    await page.close();
  });

  it("persists edited text across a reload", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Persistence check",
      content: "= Persistence\n\nfirst draft\n",
    });
    await showPage(page, id, "write");
    await expect(page.title()).resolves.toBe("Persistence check · My workspace");
    // The page's og:title replaces the static app default, not the other way.
    await expect(
      page.locator('head meta[property="og:title"]').getAttribute("content"),
    ).resolves.toBe("Persistence check · My workspace");
    await expect(
      page.locator('head meta[property="og:image"]').getAttribute("content"),
    ).resolves.toMatch(/\/og-image\.png$/);
    await expect(page.locator('head meta[name^="twitter:"]').count()).resolves.toBe(0);

    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" second draft");
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__typbase.store.flush());

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".cm-editor", { timeout: 120_000 });

    const text = await page.evaluate((pageId) => window.__typbase.store.loadPageText(pageId), id);
    expect(text).toContain("second draft");
    await page.close();
  });

  it("searches prefixes, phrases, and read-mode finds", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Search target",
      content: "= Café Search\n\nThe typstical searchable notebook mentions café and cafe.\n",
    });
    await showPage(page, id, "write");
    await page.locator(".cm-content").click();

    // Prefix matching: `typ` finds `typstical`.
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".search-palette", { timeout: 30_000 });
    const input = page.locator(".search-palette input").first();
    await input.fill("typ");
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".search-palette-panel__result")].some((result) =>
          result.textContent?.includes("typstical"),
        ),
      null,
      { timeout: 60_000 },
    );

    // A quoted phrase stays exact.
    await input.fill('"café search"');
    await page.waitForFunction(
      () =>
        document
          .querySelector(".search-palette-panel__result")
          ?.textContent?.includes("Café Search"),
      null,
      { timeout: 30_000 },
    );

    // One page can return more than one block.
    await input.fill("cafe");
    await page.waitForFunction(
      () => document.querySelectorAll(".search-palette-panel__hits li").length === 2,
      null,
      { timeout: 30_000 },
    );

    // The all-word query has no match, so the any-word fallback runs.
    await input.fill("typstical nonexistentword");
    await page.waitForSelector(".search-palette-panel__loose", { timeout: 30_000 });
    expect(await page.locator(".search-palette-panel__result").first().textContent()).toContain(
      "typstical",
    );

    // The reveal range is UTF-16, so an accented match lands on the word.
    await input.fill("cafe");
    await page.waitForFunction(
      () => document.querySelectorAll(".search-palette-panel__hits li").length === 2,
      null,
      { timeout: 30_000 },
    );
    await page.locator(".search-palette-panel__hits li").first().click();
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;
        const text = view && selection ? view.state.sliceDoc(selection.from, selection.to) : "";

        return /caf/i.test(text);
      },
      null,
      { timeout: 30_000 },
    );

    // A result that switches pages must still place the cursor in the new
    // editor, not only when the page was already open.
    const otherId = await createTestPage(page, {
      title: "Other target",
      content: "= Other\n\nnothing here\n",
    });
    await showPage(page, otherId, "write");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".search-palette", { timeout: 10_000 });
    await page.locator(".search-palette input").first().fill("typstical");
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".search-palette-panel__result")].some((result) =>
          result.textContent?.includes("typstical"),
        ),
      null,
      { timeout: 30_000 },
    );
    await page.locator(".search-palette-panel__result").first().click();
    await page.waitForFunction((targetId) => window.__typbase.pageId === targetId, id, {
      timeout: 30_000,
    });
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;
        const text = view && selection ? view.state.sliceDoc(selection.from, selection.to) : "";

        return /typstical/i.test(text);
      },
      null,
      { timeout: 30_000 },
    );

    // Read mode has its own find bar because the SVG frames have no text nodes.
    await page.evaluate(() => window.__typbase.setMode?.("read"));
    await page.waitForSelector(".paged-preview", { timeout: 30_000 });
    await page.keyboard.press("Control+f");
    await page.waitForSelector(".page-find", { timeout: 10_000 });
    await page.locator(".page-find input").fill("café");
    await page.waitForFunction(
      () => document.querySelector(".page-find__count")?.textContent?.includes("of"),
      null,
      { timeout: 10_000 },
    );
    await page.keyboard.press("Enter");
    await page.waitForSelector(".paged-preview__frame--flash", { timeout: 5_000 });
    await page.waitForFunction(
      () => {
        const highlight = CSS.highlights?.get("typst-find-active");
        return (
          (highlight && [...highlight].some((range) => /caf[ée]/i.test(range.toString()))) ||
          Boolean(document.querySelector(".paged-preview__mark--active"))
        );
      },
      null,
      { timeout: 5_000 },
    );

    // The bar survives a mode switch, so a touch device without Mod-F gets
    // page find in the editable modes too.
    await page.evaluate(() => window.__typbase.setMode?.("write"));
    await page.waitForFunction(() => window.__typbase.mode?.() === "write", null, {
      timeout: 30_000,
    });
    await page.locator(".page-find input").fill("typstical");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;
        const text = view && selection ? view.state.sliceDoc(selection.from, selection.to) : "";

        return /typstical/i.test(text);
      },
      null,
      { timeout: 30_000 },
    );
    await page.waitForFunction(
      () => {
        const highlight = CSS.highlights?.get("typst-find-editor-active");
        return Boolean(
          highlight && [...highlight].some((range) => /typstical/i.test(range.toString())),
        );
      },
      null,
      { timeout: 10_000 },
    );
    expect(
      await page.evaluate(
        () => document.querySelector(".page-find")?.contains(document.activeElement) ?? false,
      ),
    ).toBe(true);

    // Math has no character mapping, so the find mark lands on the matched
    // glyph span rather than the whole equation. The native selection stays
    // hidden so the browser cannot paint its default blue over the math.
    const searchPageId = await page.evaluate(() => window.__typbase.pageId);
    const mathId = await createTestPage(page, {
      title: "Math target",
      content: "$ integral_0^1 x^2 dif x $\n",
    });
    await showPage(page, mathId, "write");
    await page.waitForSelector(".typst-render.typst-html .tb-math", { timeout: 30_000 });
    if ((await page.locator(".page-find").count()) === 0) {
      await page.keyboard.press("Control+f");
    }
    await page.locator(".page-find input").fill("int");
    await page.waitForFunction(
      () => {
        const marks = [...document.querySelectorAll(".typst-html-find-mark--active")];
        return (
          marks.length === 1 &&
          marks[0].classList.contains("tb-math-g") &&
          marks[0].getAttribute("data-tb-from") === "2" &&
          marks[0].getAttribute("data-tb-to") === "10"
        );
      },
      null,
      { timeout: 10_000 },
    );

    await page.evaluate(() => window.__typbase.setMode?.("read"));
    await page.waitForSelector(".paged-preview", { timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const marks = [...document.querySelectorAll(".paged-preview__mark--inline")];
        return (
          marks.length === 1 &&
          marks[0].classList.contains("tb-math-g") &&
          marks[0].getAttribute("data-tb-from") === "2" &&
          marks[0].getAttribute("data-tb-to") === "10"
        );
      },
      null,
      { timeout: 10_000 },
    );

    // Marking a math glyph must not turn the display wrapper inline. The
    // wrapper keeps its block display, so the equation stays centered.
    await page.locator(".page-find input").fill("$");
    await page.waitForTimeout(100);
    const display = await page.evaluate(
      () => getComputedStyle(document.querySelector(".paged-preview__item .tb-math")!).display,
    );
    expect(display).toBe("block");

    await page.evaluate((targetId) => {
      window.__typbase.openPage(targetId);
      window.__typbase.setMode("read");
    }, searchPageId);
    await page.waitForFunction((targetId) => window.__typbase.pageId === targetId, searchPageId, {
      timeout: 30_000,
    });

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".page-find"), null, {
      timeout: 5_000,
    });

    await page.evaluate(() => window.__typbase.setMode?.("read"));
    await page.waitForFunction(() => window.__typbase.mode?.() === "read", null, {
      timeout: 30_000,
    });

    // A global search result stays in read mode and scrolls the preview.
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".search-palette", { timeout: 10_000 });
    await page.locator(".search-palette input").first().fill("cafe");
    await page.waitForFunction(
      () => document.querySelectorAll(".search-palette-panel__hits li").length === 2,
      null,
      { timeout: 30_000 },
    );
    await page.locator(".search-palette-panel__hits li").first().click();
    await page.waitForSelector(".paged-preview__frame--flash", { timeout: 5_000 });
    expect(await page.evaluate(() => window.__typbase.mode?.())).toBe("read");

    // The index and its content hashes survive a reload. A warm workspace
    // still finds the page without reindexing it from scratch.
    await page.reload({ waitUntil: "load" });
    // Read mode persists in the URL, so the editor is mounted but hidden.
    await page.waitForSelector(".cm-editor", { state: "attached", timeout: 120_000 });
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const items = await window.__typbase.searchQuery?.("typstical");

            return items?.some((item) => item.title === "Search target") ?? false;
          }),
        { timeout: 60_000 },
      )
      .toBe(true);

    // A warm index has no block maps in memory. Clicking a result must still
    // resolve the source range and place the cursor.
    await page.evaluate(() => window.__typbase.setMode?.("write"));
    await page.waitForSelector(".cm-editor", { timeout: 120_000 });
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".search-palette", { timeout: 10_000 });
    await page.locator(".search-palette input").first().fill("typstical");
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".search-palette-panel__result")].some((result) =>
          result.textContent?.includes("typstical"),
        ),
      null,
      { timeout: 30_000 },
    );
    await page.locator(".search-palette-panel__result").first().click();
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;
        const text = view && selection ? view.state.sliceDoc(selection.from, selection.to) : "";

        return /typstical/i.test(text);
      },
      null,
      { timeout: 30_000 },
    );

    await page.close();
  });

  it("finds page and source text from the toolbar on a touch device", async () => {
    const page = await createPage(undefined, {
      hasTouch: true,
      viewport: { width: 420, height: 800 },
    });
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Touch find",
      content:
        "= Touch find\n\nThe searchable phrase sits in a paragraph.\n\n" +
        "$ alpha + x^2 $\n\n```typ\n#let value = 1\n```\n\n// secretnote\n",
    });
    await showPage(page, id, "write");

    // A touch device has no Mod-F, so the toolbar control opens the same bar
    // in the editable modes.
    await page.getByRole("button", { name: "Find in page" }).click();
    await page.waitForSelector(".page-find", { timeout: 10_000 });
    const bar = page.locator(".page-find");
    await bar.locator("input").fill("searchable");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;
        const text = view && selection ? view.state.sliceDoc(selection.from, selection.to) : "";

        return /searchable/i.test(text);
      },
      null,
      { timeout: 30_000 },
    );
    await page.waitForSelector(".typst-find-mark--active", { timeout: 10_000 });
    expect(await bar.locator(".page-find__count").textContent()).toBe("1 of 1");

    // The bar keeps focus while the selection moves in the page.
    expect(await bar.evaluate((element) => element.contains(document.activeElement))).toBe(true);

    // Code blocks are visible page text and source text, in one hit.
    await bar.locator("input").fill("value");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;

        return selection ? /value/i.test(view.state.sliceDoc(selection.from, selection.to)) : false;
      },
      null,
      { timeout: 10_000 },
    );
    await page.waitForSelector(".typst-find-mark--active", { timeout: 10_000 });
    expect(await bar.locator(".page-find__count").textContent()).toBe("1 of 1");

    // Math renders as a glyph, so source `alpha` and the visible symbol still
    // form one result.
    await bar.locator("input").fill("alpha");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;

        return selection ? /alpha/i.test(view.state.sliceDoc(selection.from, selection.to)) : false;
      },
      null,
      { timeout: 10_000 },
    );
    await page.waitForSelector(".typst-find-mark--active", { timeout: 10_000 });
    expect(await bar.locator(".page-find__count").textContent()).toBe("1 of 1");

    // A comment has source text and no rendered glyphs.
    await bar.locator("input").fill("secretnote");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;

        return selection
          ? /secretnote/i.test(view.state.sliceDoc(selection.from, selection.to))
          : false;
      },
      null,
      { timeout: 10_000 },
    );

    // Source decorations are visible once the source pane is.
    await page.evaluate(() => window.__typbase.setMode?.("source"));
    await page.waitForFunction(() => window.__typbase.mode?.() === "source", null, {
      timeout: 30_000,
    });
    await page.waitForSelector(".cm-searchMatch", { timeout: 10_000 });

    // The toolbar action is a toggle and shows the bar's state.
    const findToggle = page.getByRole("button", { name: "Find in page" });
    expect(await findToggle.getAttribute("aria-pressed")).toBe("true");
    await findToggle.click();
    await page.waitForFunction(() => !document.querySelector(".page-find"), null, {
      timeout: 10_000,
    });
    expect(await findToggle.getAttribute("aria-pressed")).toBe("false");

    await page.close();
  });

  it("finds and replaces with options from the find bar", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Find replace",
      content: "Alpha alpha alpha\n\n#let value = 1\n",
    });
    await showPage(page, id, "write");

    await page.getByRole("button", { name: "Find in page" }).click();
    await page.waitForSelector(".page-find", { timeout: 10_000 });
    const bar = page.locator(".page-find");
    const input = bar.locator(".page-find__input input");
    const options = bar.locator(".page-find__options");

    await input.fill("alpha");
    await expect
      .poll(() => bar.locator(".page-find__count").textContent(), { timeout: 10_000 })
      .toBe("1 of 3");

    await options.getByRole("button", { name: "Match case" }).click();
    await expect
      .poll(() => bar.locator(".page-find__count").textContent(), { timeout: 10_000 })
      .toBe("1 of 2");

    await options.getByRole("button", { name: "Match case" }).click();
    await input.fill("alph");
    await options.getByRole("button", { name: "Whole word" }).click();
    await expect
      .poll(() => bar.locator(".page-find__count").textContent(), { timeout: 10_000 })
      .toBe("No matches");

    await options.getByRole("button", { name: "Whole word" }).click();
    await input.fill("a\\w+a");
    await options.getByRole("button", { name: "Regular expression" }).click();
    await expect
      .poll(() => bar.locator(".page-find__count").textContent(), { timeout: 10_000 })
      .toBe("1 of 3");

    await options.getByRole("button", { name: "Regular expression" }).click();
    await input.fill("alpha");
    await page.locator(".page-find__tools").getByRole("button", { name: "Replace" }).click();
    const replace = bar.locator(".page-find__replace");
    await replace.locator("input").fill("omega");
    await replace.getByRole("button", { name: "Replace", exact: true }).click();

    await expect
      .poll(() => page.evaluate(() => window.__typbase.view?.state.doc.toString()), {
        timeout: 10_000,
      })
      .toBe("omega alpha alpha\n\n#let value = 1\n");

    await replace.getByRole("button", { name: "Replace all" }).click();
    await expect
      .poll(() => page.evaluate(() => window.__typbase.view?.state.doc.toString()), {
        timeout: 10_000,
      })
      .toBe("omega omega omega\n\n#let value = 1\n");

    await input.fill("omega");
    await page
      .locator(".page-find__tools")
      .getByRole("button", { name: "Select all matches" })
      .click();
    await page.waitForFunction(
      () => window.__typbase.view?.state.selection.ranges.length === 3,
      null,
      { timeout: 10_000 },
    );

    await page.close();
  });

  it("keeps source find and replace working when the engine is down", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Degraded find",
      content: "#let doomed = 1\n\nDoomed text.\n",
    });
    await showPage(page, id, "write");

    await page.evaluate(() => {
      try {
        window.__typbase.crashEngine();
      } catch {
        // expected: the wasm trap surfaces as a thrown RuntimeError
      }
    });
    await page.waitForFunction(() => window.__typbase.engineStatus() === "failed", null, {
      timeout: 60_000,
    });

    await page.keyboard.press("Control+f");
    await page.waitForSelector(".page-find", { timeout: 10_000 });
    const bar = page.locator(".page-find");
    await expect
      .poll(() => bar.locator(".page-find__note").textContent(), { timeout: 10_000 })
      .toContain("Source only");

    await bar.locator(".page-find__input input").fill("doomed");
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        const selection = view?.state.selection.main;

        return selection
          ? /doomed/i.test(view.state.sliceDoc(selection.from, selection.to))
          : false;
      },
      null,
      { timeout: 10_000 },
    );

    await page.locator(".page-find__tools").getByRole("button", { name: "Replace" }).click();
    const replace = bar.locator(".page-find__replace");
    await replace.locator("input").fill("saved");
    await replace.getByRole("button", { name: "Replace all" }).click();

    await expect
      .poll(() => page.evaluate(() => window.__typbase.view?.state.doc.toString()), {
        timeout: 10_000,
      })
      .toBe("#let saved = 1\n\nsaved text.\n");

    await page.close();
  });

  it("writes the current storage layout", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Layout check",
      content: "= Layout\n\nhello\n",
    });
    await showPage(page, id, "write");
    await page.evaluate(() => window.__typbase.store.flush());

    const paths = await page.evaluate(async () => {
      const found: string[] = [];
      // The OPFS backend roots at a `typbase` directory under the origin's
      // OPFS root. The paths below are storage-relative, as the registry sees
      // them.
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("typbase");

      const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
        const entries = (
          dir as unknown as {
            entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
          }
        ).entries();
        for await (const [name, handle] of entries) {
          const path = prefix ? `${prefix}/${name}` : name;
          if (handle.kind === "directory") await walk(handle as FileSystemDirectoryHandle, path);
          else found.push(path);
        }
      };
      await walk(root, "");

      return found;
    });

    expect(paths.some((path) => /^workspaces\/[^/]+\/state\/workspace\.loro$/.test(path))).toBe(
      true,
    );
    expect(paths.some((path) => /^workspaces\/[^/]+\/state\/pages\/[^/]+\.loro$/.test(path))).toBe(
      true,
    );
    expect(paths.some((path) => /^workspaces\/[^/]+\/pages\/layout-check\.typ$/.test(path))).toBe(
      true,
    );
    expect(paths.some((path) => path.includes("/sources/"))).toBe(false);
    await page.close();
  });

  it("saves immediately on Ctrl+S with a toast", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Save shortcut",
      content: "= Save\n\nstart\n",
    });
    await showPage(page, id, "write");

    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" typed");

    // The autosave debounce has not fired yet, so the shortcut must flush now.
    await page.keyboard.press("Control+s");
    await page.waitForSelector(".ui-toast", { timeout: 10_000 });
    await expect(page.locator(".ui-toast").innerText()).resolves.toContain("Saved");

    const text = await page.evaluate((pageId) => window.__typbase.store.loadPageText(pageId), id);
    expect(text).toContain("typed");
    await page.close();
  });

  it("splits a notebook into cells at attributes and headings", async () => {
    const page = await createPage();
    await openApp(page);

    // A heading is a boundary on its own, so this is three cells without any
    // attribute lines.
    const id = await createTestPage(page, {
      title: "Cells",
      kind: "notebook",
      content: [
        "//% kind=hidden",
        '#set document(title: "Cells")',
        "",
        "= First heading",
        "",
        "Prose with $x^2$ in it.",
        "",
        "//% kind=code",
        "#let n = 6 * 7",
        "#n",
        "",
      ].join("\n"),
    });
    await showPage(page, id, "write");

    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });
    // Three boundaries: the attribute, the heading, and the second attribute.
    expect(await page.locator(".tb-cell-rail").count()).toBe(3);

    // The hidden cell shows neither source nor output, which is the point of it:
    // a directive group should read as quiet, not as a broken code block.
    expect(await page.locator(".cm-content").innerText()).not.toContain("#set document");
    // The code cell keeps its source and renders below it.
    await page.waitForSelector(".tb-cell-output svg", { timeout: 60_000 });
    expect(await page.locator(".tb-cell-output svg").count()).toBeGreaterThan(0);

    await page.close();
  });

  it("renders a notebook differently in each mode", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Modes",
      kind: "notebook",
      content: [
        "//% kind=hidden",
        '#set document(title: "Modes")',
        "",
        "= Heading",
        "",
        "Prose with $x^2$.",
        "",
        "//% kind=code",
        "#let n = 6 * 7",
        "#n",
        "",
        "//% kind=log",
        "logged line",
        "",
      ].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    const counts = async () => {
      await page.waitForTimeout(900);

      return page.evaluate(() => ({
        rails: document.querySelectorAll(".tb-cell-rail").length,
        separators: document.querySelectorAll(".tb-cell-separator").length,
        toolbar: document.querySelectorAll(".notebook-toolbar").length,
        editorFrames: document.querySelectorAll(".typst-render").length,
        previewFrames: document.querySelectorAll(".paged-preview svg").length,
        source: (document.querySelector(".cm-content") as HTMLElement | null)?.innerText ?? "",
      }));
    };

    // Write mode renders into the editor, inline for prose and below for code.
    const write = await counts();
    expect(write.rails).toBe(4);
    expect(write.editorFrames).toBeGreaterThan(0);
    expect(write.previewFrames).toBe(0);
    expect(write.source).not.toContain("#set document");
    expect(write.source).not.toContain("logged line");

    // Source mode is plain source: no cell chrome, and hidden/log cells stay
    // editable instead of being replaced.
    await page.evaluate(() => window.__typbase.setMode("source"));
    const source = await counts();
    expect(source.rails).toBe(0);
    expect(source.separators).toBe(0);
    expect(source.toolbar).toBe(0);
    expect(source.editorFrames).toBe(0);
    expect(source.previewFrames).toBe(0);
    expect(source.source).toContain("#set document");
    expect(source.source).toContain("logged line");

    // Split mode keeps the cell chrome and full source in the editor, and
    // leaves rendered output to the preview pane.
    await page.evaluate(() => window.__typbase.setMode("split"));
    const split = await counts();
    expect(split.rails).toBe(4);
    expect(split.separators).toBe(3);
    expect(split.toolbar).toBe(1);
    expect(split.editorFrames).toBe(0);
    expect(split.previewFrames).toBeGreaterThan(0);
    expect(split.source).toContain("#set document");
    expect(split.source).toContain("logged line");

    await page.close();
  });

  it("keeps a cell's output at the cell bottom when typing in the gap", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Output bottom",
      kind: "notebook",
      content: ["//% kind=code", "#let n = 6 * 7", "#n", "", "//% kind=log", "done", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-output svg", { timeout: 60_000 });

    // Type on the blank line between the code and the next cell. The output
    // stays below that line and above the next cell's header.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      if (!view) return;
      const text = view.state.doc.toString();
      const at = text.indexOf("\n\n//% kind=log") + 1;
      view.dispatch({ changes: { from: at, insert: "#n + 1" } });
      view.dispatch({ selection: { anchor: at + 7 } });
      view.focus();
    });
    await page.waitForTimeout(1400);

    const measured = await page.evaluate(() => {
      const top = (element: Element | null) =>
        element ? Math.round(element.getBoundingClientRect().top) : null;
      const lines = [...document.querySelectorAll<HTMLElement>(".cm-line")];

      return {
        typed: top(lines.find((line) => line.innerText.includes("#n + 1")) ?? null),
        output: top(document.querySelector(".tb-cell-output")),
        nextHeader: top(lines.find((line) => line.innerText.includes("//% kind=log")) ?? null),
        separator: top(document.querySelector(".tb-cell-separator")),
      };
    });

    expect(measured.typed).not.toBeNull();
    expect(measured.output).not.toBeNull();
    expect(measured.nextHeader).not.toBeNull();
    expect(measured.typed ?? 0).toBeLessThan(measured.output ?? 0);
    expect(measured.output ?? 0).toBeLessThan(measured.separator ?? 0);
    expect(measured.separator ?? 0).toBeLessThan(measured.nextHeader ?? 0);

    await page.close();
  });

  it("holds a cell's output until it is released", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Held",
      kind: "notebook",
      content: ["//% kind=code", "#let n = 1", "#n", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-output svg", { timeout: 60_000 });

    // The frame's hash is its render, so an unchanged hash is an output that did
    // not move.
    const hash = (): Promise<string | null> =>
      page.locator(".tb-cell-output .typst-render").first().getAttribute("data-hash");
    const before = await hash();

    await page.locator(".tb-cell-rail .tb-cell-btn--menu").first().click();
    await page.locator(".menu__item", { hasText: "Hold output" }).click();
    await page.waitForSelector(".tb-cell-held", { timeout: 30_000 });

    // The page is one compile, so holding works by keeping the last render.
    // Editing the source leaves it exactly where it was.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" + 41");
    await page.waitForTimeout(1200);
    expect(await hash()).toBe(before);

    // Releasing repaints from the current source.
    await page.locator(".tb-cell-rail .tb-cell-btn--menu").first().click();
    await page.locator(".menu__item", { hasText: "Release output" }).click();
    await expect.poll(hash, { timeout: 30_000 }).not.toBe(before);

    await page.close();
  });

  it("picks a cell's type from its header", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Cell types",
      kind: "notebook",
      content: [
        "//% kind=code",
        "#let x = 1",
        "",
        '//% kind=log name="done deal"',
        "done",
        "",
      ].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    // The rail labels each cell and its chip is the type menu for that cell.
    const chip = async (index: number): Promise<string> =>
      page.locator(".tb-cell-kind").nth(index).innerText();
    expect([await chip(0), await chip(1)]).toEqual(["Code", "Log"]);
    // A name is a cell attribute, so it reads beside the kind instead of
    // replacing it. Quotes keep its spaces.
    expect(await page.locator(".tb-cell-name").innerText()).toBe("done deal");

    // Leave the caret in the first cell and change the second from its own
    // header. The menu targets the cell it belongs to, not the caret cell.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      view?.dispatch({ selection: { anchor: 0 } });
      view?.focus();
    });
    const typeTrigger = page.locator(".tb-cell-chip").nth(1);
    expect(await typeTrigger.getAttribute("aria-label")).toBe("Cell type: Log, done deal");
    await typeTrigger.click();
    await page.locator(".menu__item", { hasText: "Text" }).click();

    await expect.poll(() => chip(1), { timeout: 30_000 }).toBe("Text");
    await expect
      .poll(() => typeTrigger.getAttribute("aria-label"), { timeout: 30_000 })
      .toBe("Cell type: Text, done deal");
    // The change is a rewrite of the attribute line, so it is on the undo stack
    // and the spaced name keeps its quotes.
    const source = await page.evaluate(() => window.__typbase.view?.state.doc.toString() ?? "");
    expect(source).toContain("//%");
    expect(source).toContain('name="done deal"');

    await page.close();
  });

  it("puts the caret on a cell's attribute line when its header is clicked", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Plain marker",
      kind: "notebook",
      content: ["//%", "Body", "", "//% kind=code", "#let n = 1", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-number", { timeout: 60_000 });

    // Move the caret into the second cell, then click the first cell's number.
    // The header click belongs to that cell's attribute line, not its content.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      if (!view) return;
      const pos = view.state.doc.toString().indexOf("#let n");
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    await page.locator(".tb-cell-number").first().click();

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const view = window.__typbase.view;
            return view ? view.state.doc.lineAt(view.state.selection.main.head).text : null;
          }),
        { timeout: 30_000 },
      )
      .toBe("//%");

    await page.close();
  });

  it("marks the active cell from its header and keeps it clear of the gutter", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Active cell",
      kind: "notebook",
      content: ["= Heading", "", "//% kind=code", "#let n = 6 * 7", "#n", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    // Put the caret in the code cell without depending on where a click lands.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      if (!view) return;
      const pos = view.state.doc.toString().indexOf("#let n");
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    await page.waitForSelector(".tb-cell-rail--active", { timeout: 30_000 });
    await page.waitForTimeout(500);

    const measured = await page.evaluate(() => {
      const left = (element: Element | null) =>
        element ? Math.round(element.getBoundingClientRect().left) : null;
      const right = (element: Element | null) =>
        element ? Math.round(element.getBoundingClientRect().right) : null;

      const active = document.querySelector(".cm-line.tb-cell-active");
      const attribute = document.querySelector(".cm-line.tb-cell-attribute");
      const rail = document.querySelector(".tb-cell-rail--active");
      const chip = rail?.querySelector(".tb-cell-chip");
      const lines = [...document.querySelectorAll<HTMLElement>(".cm-line")];
      const codeLine = lines.find((line) => line.innerText.includes("#let n"));
      const other = lines.find(
        (line) =>
          line !== active && !line.classList.contains("tb-cell-active") && line.innerText.trim(),
      );
      const firstToken = (line: Element | undefined) =>
        line?.querySelector("span:not(.ms-icon):not(.tb-cell-chip *)") ?? null;

      return {
        railInAttribute: !!attribute && !!rail && attribute.contains(rail),
        chipBackground: chip ? getComputedStyle(chip).backgroundColor : null,
        activeBorder: active ? getComputedStyle(active).borderLeftWidth : null,
        activeMargin: active ? getComputedStyle(active).marginLeft : null,
        gutterRight: right(document.querySelector(".cm-gutter-lint")),
        activeLeft: left(active),
        codeTextLeft: left(firstToken(codeLine)),
        otherLineLeft: left(other ?? null),
        otherTextLeft: left(firstToken(other ?? undefined)),
        outputLeft: left(document.querySelector(".tb-cell-output")),
        separators: document.querySelectorAll(".tb-cell-separator").length,
      };
    });

    // The header is one row: the rail sits on the attribute line rather than
    // adding a second header line above it.
    expect(measured.railInAttribute).toBe(true);
    // The active cell reads from its chip, not from a rule that would share the
    // gutter column with the diagnostic marker.
    expect(measured.chipBackground).not.toBe("rgba(0, 0, 0, 0)");
    expect(measured.activeBorder).toBe("0px");
    expect(measured.activeMargin).toBe("0px");
    expect(measured.gutterRight).not.toBeNull();
    expect(measured.activeLeft ?? 0).toBeGreaterThanOrEqual(measured.gutterRight ?? 0);
    // Every cell's text stays on the same left edge, including the render.
    expect(measured.codeTextLeft).not.toBeNull();
    expect(measured.otherLineLeft).toBe(measured.codeTextLeft);
    expect(measured.otherTextLeft).toBe(measured.codeTextLeft);
    expect(measured.outputLeft).toBe(measured.codeTextLeft);
    // Two cells, one rule between them. The first cell starts at the document top.
    expect(measured.separators).toBe(1);

    await page.close();
  });

  it("keeps notebook diagnostics inline and the gutter marker on its line", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Inline errors",
      kind: "notebook",
      content: [
        "//% kind=code",
        "#let n = 6 * 7",
        "#n",
        "",
        "//% kind=code",
        "#let x = nope",
        "",
      ].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-diagnostic", { timeout: 60_000 });

    const check = () =>
      page.evaluate(() => {
        const top = (element: Element | null) =>
          element ? Math.round(element.getBoundingClientRect().top) : null;
        const errorLine = [...document.querySelectorAll(".cm-line")].find((line) =>
          line.textContent.includes("#let x"),
        );

        return {
          gutter: document.querySelectorAll(".typst-lint-gutter").length,
          markers: document.querySelectorAll(".typst-lint-gutter .cm-lint-marker").length,
          markerTop: top(document.querySelector(".typst-lint-gutter .cm-lint-marker-error")),
          errorTop: top(errorLine ?? null),
          messages: [...document.querySelectorAll(".tb-cell-diagnostic")].map((el) =>
            el.textContent?.trim(),
          ),
        };
      });

    const write = await check();
    expect(write.gutter).toBe(1);
    expect(write.markers).toBe(1);
    // Block widgets above the cell once shifted this marker to the previous
    // line. The marker box and the error line must start at the same y.
    expect(write.markerTop).not.toBeNull();
    expect(write.markerTop).toBe(write.errorTop);
    expect(write.messages.some((message) => message?.includes("unknown variable"))).toBe(true);

    // The gutter marker is a severity bar again, not a dot.
    const bar = await page.evaluate(() => {
      const marker = document.querySelector(".typst-lint-gutter .cm-lint-marker-error");
      if (!marker) return null;
      const style = getComputedStyle(marker, "::after");

      return { width: style.width, radius: style.borderRadius };
    });
    expect(bar).toEqual({ width: "2px", radius: "0px" });

    // The visible gutter marker carries the diagnostic message.
    expect(
      await page.locator(".typst-lint-gutter .cm-lint-marker-error").getAttribute("aria-label"),
    ).toContain("unknown variable");

    await page.evaluate(() => window.__typbase.setMode("source"));
    await expect.poll(async () => (await check()).markers, { timeout: 30_000 }).toBe(1);
    const source = await check();
    expect(source.gutter).toBe(1);
    expect(source.markers).toBe(1);
    expect(source.markerTop).toBe(source.errorTop);
    // Plain source mode drops the inline cell widgets. The gutter marker is
    // still the diagnostic.
    expect(source.messages).toEqual([]);
    expect(
      await page.locator(".typst-lint-gutter .cm-lint-marker-error").getAttribute("aria-label"),
    ).toContain("unknown variable");

    await page.close();
  });

  it("runs a cell action on the cell whose menu was opened", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Cell target",
      kind: "notebook",
      content: ["//% kind=code", "#let a = 1", "", "//% kind=log", "done", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    // Leave the caret in the first cell, then act on the second cell's menu.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      if (!view) return;
      const pos = view.state.doc.toString().indexOf("#let a") + 3;
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    await page.locator(".tb-cell-rail .tb-cell-btn--menu").nth(1).click();
    await page.locator(".menu__item", { hasText: "Move cell up" }).click();

    await expect
      .poll(
        () =>
          page.evaluate(() =>
            [...document.querySelectorAll(".tb-cell-kind")].map((el) => el.textContent),
          ),
        { timeout: 30_000 },
      )
      .toEqual(["Log", "Code"]);

    await page.close();
  });

  it("keeps a cell action menu under the pointer until the click lands", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Cell menu",
      kind: "notebook",
      content: ["//% kind=code", "#let n = 1", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    await page.locator(".tb-cell-rail .tb-cell-btn--menu").first().click();
    await page.waitForSelector(".tb-cell-menu", { timeout: 10_000 });
    const duplicate = page.locator(".tb-cell-menu .menu__item", { hasText: "Duplicate cell" });
    const box = await duplicate.boundingBox();
    expect(box).not.toBeNull();

    await page.mouse.move((box?.x ?? 0) + 4, (box?.y ?? 0) + 4);
    await page.mouse.down();
    // The menu stays mounted while the button is held. It used to lose focus on
    // mousedown, rebuild the rail, and remove the menu before mouseup.
    expect(await page.locator(".tb-cell-menu").count()).toBe(1);
    await page.mouse.up();

    await expect.poll(() => page.locator(".tb-cell-rail").count(), { timeout: 30_000 }).toBe(2);

    await page.close();
  });

  it("sizes the cell rail's icons to the menu's", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Icon size",
      kind: "notebook",
      content: ["//% kind=code", "#let x = 1", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    /**
     * An icon's font-size in px at the default interface size. The chrome scale
     * multiplies it, so the reading divides the scale back out and 20 stays 20
     * whatever `--ui-size` is.
     */
    const pinnedSizes = (selector: string) =>
      page.evaluate((sel) => {
        const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

        return [...document.querySelectorAll(sel)].map((icon) =>
          Math.round(Number.parseFloat(getComputedStyle(icon).fontSize) / (root / 16)),
        );
      }, selector);

    // The rail's kind glyph and overflow button are pinned to 20px at the
    // default interface size. Left alone they are 1em of `--text-xs`, which is
    // 12px. The kind menu's chevron is intentionally smaller.
    const rail = await pinnedSizes(".tb-cell-rail .ms-icon:not(.tb-cell-chevron)");
    expect(rail.length).toBeGreaterThanOrEqual(2);
    expect(rail).toEqual(rail.map(() => 20));
    expect(await pinnedSizes(".tb-cell-chevron")).toEqual([16]);

    // The menu's items match the app's other menus, which `UiMenuItem` pins to 20.
    await page.locator(".tb-cell-rail .tb-cell-btn--menu").first().click();
    await page.waitForSelector(".tb-cell-menu", { timeout: 10_000 });
    const menu = await pinnedSizes(".tb-cell-menu .ms-icon");
    expect(menu.length).toBeGreaterThan(0);
    expect(menu).toEqual(menu.map(() => 20));

    await page.close();
  });

  it("shows the caret selection on a cell attribute line", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Selection",
      kind: "notebook",
      content: ["//% kind=code", "#let n = 1", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-attribute", { timeout: 60_000 });

    // The line must not be filled. An opaque `background-color`, or any
    // `background-image`, paints over CodeMirror's selection and the selected
    // attribute text loses its highlight.
    const style = await page.evaluate(() => {
      const line = document.querySelector(".cm-line.tb-cell-attribute");
      if (!line) return null;
      const cs = getComputedStyle(line);

      return {
        backgroundColor: cs.backgroundColor,
        backgroundImage: cs.backgroundImage,
        borderLeftWidth: cs.borderLeftWidth,
      };
    });
    expect(style).not.toBeNull();
    // `rgba(0, 0, 0, 0)` is the computed form of `transparent`.
    expect(style?.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(style?.backgroundImage).toBe("none");
    // Cell identity lives in the rail's chip, so the line carries no rule.
    expect(style?.borderLeftWidth).toBe("0px");

    // And the selection itself survives, which is the part a computed style
    // cannot promise: the highlight is painted by the browser, so this reads the
    // pixels either side of the caret.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Shift+End");

    const painted = await page.evaluate(() => {
      const line = document.querySelector(".cm-line.tb-cell-attribute");
      const range = window.getSelection()?.getRangeAt(0);
      if (!line || !range) return null;

      const cs = getComputedStyle(line);
      const box = line.getBoundingClientRect();
      const rects = [...range.getClientRects()];

      // The selection has to start inside the line, not in the rail's inline
      // widget, which shares the line with the attribute text.
      const inside = rects.some((r) => r.top >= box.top && r.bottom <= box.bottom + 1);

      return { inside, background: cs.backgroundColor, text: range.toString() };
    });
    expect(painted?.text).toBe("//% kind=code");
    expect(painted?.inside).toBe(true);
    expect(painted?.background).toBe("rgba(0, 0, 0, 0)");

    await page.close();
  });

  it("keeps a cell attribute from swallowing the rest of its line", async () => {
    const page = await createPage();
    await openApp(page);

    // An attribute is only an attribute when nothing else shares its line. Here it
    // is mid-line, so the heading above it has to survive as its own cell.
    const id = await createTestPage(page, {
      title: "Attribute line",
      kind: "notebook",
      content: ["= Kept //%", "", "//% kind=code", "#let x = 1", ""].join("\n"),
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });

    // Two cells: the heading text above the mid-line comment, and the code one.
    expect(await page.locator(".tb-cell-rail").count()).toBe(2);
    // The heading is still in the document. Before the line rule it was inside the
    // attribute's range, so rewriting the kind deleted the line.
    const source = await page.evaluate(() => window.__typbase.view?.state.doc.toString() ?? "");
    expect(source).toContain("= Kept //%");

    // An unknown kind is a plain comment, so the attribute after it still splits
    // the page rather than the structure collapsing.
    await page.evaluate((pageId) => {
      void window.__typbase.store.setPageText(
        pageId,
        "//% kind=nope\n#let y = 2\n\n//% kind=code\n#let z = 3\n",
      );
    }, id);
    await expect.poll(() => page.locator(".tb-cell-rail").count(), { timeout: 30_000 }).toBe(2);

    await page.close();
  });

  it("decorates a converted document as cells in every mode", async () => {
    const page = await createPage();
    await openApp(page);

    // Cells are a page property, not a view mode, so converting the page is all
    // it takes and there is no mode tab to move.
    const id = await createTestPage(page, {
      title: "Converted",
      content: "= Heading first\n\nBody line.\n",
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".cm-editor .typst-render", { timeout: 60_000 });

    await page.evaluate((pageId) => window.__typbase.store.updatePageKind(pageId, "notebook"), id);
    await page.waitForSelector(".tb-cell-rail", { timeout: 60_000 });
    await page.waitForTimeout(500);

    // The rail sits above the first content line rather than inside it: a
    // converted document has no attribute lines to borrow, and an inline rail
    // would push the heading's pane-width render off the end of the line.
    const boxes = await page.evaluate(() => {
      const rail = document.querySelector(".tb-cell-rail")?.getBoundingClientRect();
      const line = document.querySelector(".cm-line")?.getBoundingClientRect();
      const render = document.querySelector(".cm-line .typst-render")?.getBoundingClientRect();

      return {
        railBottom: rail?.bottom ?? 0,
        lineTop: line?.top ?? 0,
        renderRight: render?.right ?? 0,
        lineRight: line?.right ?? 0,
      };
    });
    expect(boxes.railBottom).toBeLessThanOrEqual(boxes.lineTop);
    expect(boxes.renderRight).toBeLessThanOrEqual(boxes.lineRight);

    // The conversion leaves the mode untouched, which is why cells are not a
    // mode.
    expect(await page.evaluate(() => window.__typbase.mode())).toBe("write");

    // And a notebook page reads as cells without source in read mode.
    await page.evaluate(() => window.__typbase.setMode("read"));
    await page.waitForTimeout(500);
    expect(await page.locator(".tb-cell-rail").count()).toBe(0);

    await page.close();
  });

  it("anchors rendered frames at their widget top", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Frame anchor",
      content: "- one\n- two\n- three\n- four\n",
    });
    // This test covers SVG frame geometry, so choose the renderer before the
    // first compile. Reset the font too: other tests may leave a different face
    // in shared OPFS storage.
    await page.evaluate(() => {
      const store = window.__typbase.store!;
      store.updateSettings({
        font: "Iosevka Concrete Text",
        mathFont: "Concrete Math",
        codeFont: "Iosevka Concrete Code",
        editor: { ...store.getSettings().editor, renderer: "svg" },
      });
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".typst-render svg", { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 4, null, {
      timeout: 60_000,
    });

    // An inline SVG sits on the container's text baseline, so a frame shorter
    // than the editor line box (the last list item, typically) would be pushed
    // down and inflate the gap before it. The SVG must be block-level. Each
    // frame puts its text on the editor's source baseline: the 16.32pt
    // ascender, the (22.4 - 21.12) / 2 half-leading, and the ink padding above
    // the frame's layout box.
    const data = await page.evaluate(() =>
      [...document.querySelectorAll(".typst-render")].map((widget) => {
        const container = widget.getBoundingClientRect();
        const svg = widget.querySelector("svg")!;
        const group = svg.querySelector("g")?.getAttribute("transform") ?? "";
        const match = group.match(/matrix\(1 0 0 -1 [\d.]+ ([\d.]+)\)/);

        return {
          offset: Math.round((svg.getBoundingClientRect().top - container.top) * 100) / 100,
          baseline: match ? Number(match[1]) : null,
        };
      }),
    );

    expect(data).toHaveLength(4);
    expect(data.every((entry) => entry.offset === 0)).toBe(true);
    for (const entry of data) {
      expect(entry.baseline).not.toBeNull();
      // Ink padding and font metrics can move the baseline by a pixel.
      expect(entry.baseline!).toBeGreaterThan(16.4);
      expect(entry.baseline!).toBeLessThan(18.2);
    }

    await page.evaluate(() => {
      const store = window.__typbase.store!;
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "html" } });
    });
    await page.close();
  });

  it("resolves every glyph a frame references", async () => {
    const page = await createPage();
    await openApp(page);

    // Prose plus a heading, so the frame set has a few dozen distinct glyphs
    // and a lot of repetition across the frames.
    const id = await createTestPage(page, {
      title: "Glyph defs",
      content:
        "= A heading in the frame set\n\n" +
        "Prose that repeats the same handful of characters over and over.\n\n" +
        "More prose, drawing on the same alphabet again.\n",
    });
    // Glyph defs are an SVG renderer concern, so choose it before the first
    // compile.
    await page.evaluate(() => {
      const store = window.__typbase.store!;
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "svg" } });
    });
    await showPage(page, id, "write");
    await page.waitForSelector(".typst-render svg", { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 3, null, {
      timeout: 60_000,
    });

    // The engine writes each glyph outline once for the whole frame set and hands
    // it over, and the frames reference it. A frame with a `use` whose id
    // nothing in the document declares draws nothing at all, with no error
    // anywhere, so the ids are checked in the DOM rather than trusted.
    const report = await page.evaluate(() => {
      const frames = [...document.querySelectorAll(".typst-render")];
      const declared = new Set<string>();

      for (const defs of document.querySelectorAll("defs > symbol")) {
        declared.add(defs.id);
      }

      const unresolved: string[] = [];
      let references = 0;

      for (const frame of frames) {
        for (const use of frame.querySelectorAll("use")) {
          const href = use.getAttribute("href") ?? use.getAttribute("xlink:href") ?? "";
          if (!href.startsWith("#")) continue;
          references++;
          if (!declared.has(href.slice(1))) unresolved.push(href);
        }
      }

      return { frames: frames.length, references, unresolved: [...new Set(unresolved)] };
    });

    expect(report.frames).toBeGreaterThanOrEqual(3);
    expect(report.references).toBeGreaterThan(10);
    expect(report.unresolved).toEqual([]);

    await page.evaluate(() => {
      const store = window.__typbase.store!;
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "html" } });
    });
    await page.close();
  });

  it("keeps the cursor when a request resolves under the editor", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Linked target",
      content: "= Linked target\n",
    });
    const sourceId = await createTestPage(page, {
      title: "Embed source",
      content: "= Embed source\n\nA paragraph.\n",
    });
    await showPage(page, sourceId, "write");

    // Wait for the page's own compile before counting its widgets.
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });

    // Type an embed at the end while the cursor sits in the first block. The
    // compile requests the target's source. Resolving it recompiles. The
    // recompile used to dispatch a no-op document replacement, which mapped
    // the selection into the replaced range and dropped it at 0.
    await page.locator(".cm-content").click();
    await page.evaluate((id) => {
      const view = window.__typbase.view!;
      const doc = view.state.doc.toString();

      view.dispatch({
        changes: { from: doc.length, insert: `\n#typbase.embed("${id}")\n` },
        selection: { anchor: 3 },
      });
    }, targetId);

    // The embed's frame only exists after the source request resolves.
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 2, null, {
      timeout: 60_000,
    });

    const cursor = await page.evaluate(() => window.__typbase.view?.state.selection.main.head);
    expect(cursor).toBe(3);

    await page.close();
  });

  it("keeps the pane stable when a heading shows its source", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Heading stability",
      content: "= Heading\n\nA paragraph.\n",
    });
    await showPage(page, id, "write");

    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 2, null, {
      timeout: 60_000,
    });
    await page.waitForTimeout(800);

    const measure = () =>
      page.evaluate(() =>
        [...document.querySelectorAll(".typst-render")].map((widget) => {
          const rect = widget.getBoundingClientRect();

          return {
            top: Math.round(rect.top * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          };
        }),
      );

    const before = await measure();
    expect(before).toHaveLength(2);
    // The heading fills its editor line box (1.4 x the 32px h1 size).
    expect(Math.abs(before[0]!.height - 44.8)).toBeLessThan(0.1);

    const target = await page.evaluate(() => {
      const widget = document.querySelectorAll(".typst-render")[0]!;
      const rect = widget.getBoundingClientRect();

      return { x: rect.left + 5, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(500);

    const after = await measure();
    // The heading is source now, so only the paragraph widget remains. Its
    // top must not move.
    expect(after).toHaveLength(1);
    expect(Math.abs(after[0]!.top - before[1]!.top)).toBeLessThan(0.5);

    // The active source line reserves the fractional render height, not a
    // rounded integer. Otherwise the 44.8px heading becomes 45px tall.
    const activeHeight = await page.evaluate(() => {
      const line = [...document.querySelectorAll(".cm-line")].find((element) =>
        element.textContent?.includes("Heading"),
      );

      return line?.getBoundingClientRect().height ?? 0;
    });
    expect(Math.abs(activeHeight - before[0]!.height)).toBeLessThan(0.1);

    await page.close();
  });

  it("scales bracket match highlights with heading text", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Bracket highlight",
      content: "= Fibonacci sequence ()\n\nBody text.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(
      () => window.__typbase.view?.state.doc.toString().includes("Fibonacci"),
      null,
      { timeout: 60_000 },
    );

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const from = view.state.doc.toString().indexOf("(");

      view.focus();
      view.dispatch({ selection: { anchor: from + 1 } });
    });

    await expect
      .poll(() => page.locator(".cm-matchingBracket").count(), { timeout: 10_000 })
      .toBe(2);
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll(".cm-matchingBracket")].map((element) => ({
        mark: element.getBoundingClientRect().height,
        line: element.closest(".cm-line")?.getBoundingClientRect().height ?? 0,
      })),
    );

    expect(heights).toHaveLength(2);
    for (const entry of heights) {
      expect(entry.line).toBeGreaterThan(30);
      expect(entry.mark).toBeCloseTo(entry.line, 0);
    }

    await page.close();
  });

  // A rendering equation popup must close as soon as the caret leaves the
  // equation or the equation is deleted. It used to stay when the editor lost
  // focus: the view plugin dispatched from inside its own update pass, which
  // CodeMirror rejects, and the throw skipped the close.
  it("closes the equation popup on blur and after the equation is deleted", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Equation popup",
      content: "#let m = $a+b$\n\n$x^2$\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });

    const select = (offset: number) =>
      page.evaluate((delta) => {
        const view = window.__typbase.view!;
        const text = view.state.doc.toString();

        view.focus();
        view.dispatch({ selection: { anchor: text.lastIndexOf("$x^2$") + delta } });
      }, offset);

    await select(2);
    await page.waitForSelector(".typst-popup-render", { timeout: 30_000 });

    // Clicking outside the editor drops focus. The popup has to go, without
    // the update pass throwing.
    await page.evaluate(() => window.__typbase.view?.contentDOM.blur());
    await page.waitForFunction(() => !document.querySelector(".typst-popup-render"), null, {
      timeout: 10_000,
    });

    // Refocus and open it again, then delete the equation.
    await page.evaluate(() => window.__typbase.view?.focus());
    await select(2);
    await page.waitForSelector(".typst-popup-render", { timeout: 30_000 });

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const text = view.state.doc.toString();
      const from = text.lastIndexOf("$x^2$");

      view.dispatch({
        changes: { from, to: from + 5, insert: "" },
        selection: { anchor: from },
      });
    });
    await page.waitForFunction(() => !document.querySelector(".typst-popup-render"), null, {
      timeout: 10_000,
    });
    await page.close();
  });

  it("keeps the equation popup while its content is selected", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Selectable equation popup",
      content: "Before.\n\n$x^2$\n\nAfter.\n",
    });
    await showPage(page, id, "write");
    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const text = view.state.doc.toString();
      const from = text.indexOf("$x^2$");

      view.focus();
      view.dispatch({ selection: { anchor: from + 2 } });
    });

    await page.waitForSelector(".typst-popup-render", { timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector(".app__splash"), null, {
      timeout: 30_000,
    });

    const box = await page.evaluate(() => {
      const popup = document.querySelector(".typst-popup-render")!.getBoundingClientRect();
      return { x: popup.left + popup.width / 2, y: popup.top + popup.height / 2 };
    });
    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x + 8, box.y, { steps: 4 });
    await page.mouse.up();

    await expect(page.locator(".typst-popup-render").count()).resolves.toBe(1);
    // Only the equation block stays in source mode. The surrounding blocks
    // must remain rendered.
    await expect(page.locator(".typst-render.typst-html").count()).resolves.toBe(2);

    await page.close();
  });

  // Clicking a rendered block moves the caret into its source, but the frames
  // come from the compile cache, which was built for the caret the user left
  // behind. The cached overlays then look final because their ranges already
  // cover the new caret, so the equation never compiles with the new focus.
  it("opens the equation popup after clicking a rendered block", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Block equation popup",
      content: "Before.\n\n$ a + b $\n\nAfter.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 2, null, {
      timeout: 60_000,
    });

    // Leave the caret in the last paragraph, so the equation is a widget.
    await page.evaluate(() => {
      const view = window.__typbase.view!;

      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    });
    await page.waitForTimeout(500);

    const target = await page.evaluate(() => {
      const widget = document.querySelectorAll(".typst-render")[1]!;
      const rect = widget.getBoundingClientRect();

      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(target.x, target.y);
    await page.waitForSelector(".typst-popup-render", { timeout: 30_000 });
    await page.close();
  });

  // An empty equation draws nothing, so its overlay list is empty while its
  // range still contains the caret. The popup asked for a recompile on every
  // compile result, which never produced an overlay and froze the tab. One
  // compile without a result has to be the end of it.
  it("does not loop compiling an empty equation", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Empty equation",
      content: "Before.\n\n$$\n\nAfter.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const text = view.state.doc.toString();

      view.focus();
      view.dispatch({ selection: { anchor: text.indexOf("$$") + 2 } });
    });

    // The tab must still answer after the caret settles in the empty equation.
    await page.waitForTimeout(1500);
    await expect(page.evaluate(() => window.__typbase.engineStatus?.())).resolves.toBe("ok");
    await expect(
      page.evaluate(() => window.__typbase.view?.state.selection.main.head),
    ).resolves.toBe("Before.\n\n$$".length);
    await expect(page.locator(".typst-popup-render").count()).resolves.toBe(0);
    await page.close();
  });

  // A block equation can span several source lines. The popup used to hang
  // below the opening `$`, covering the lines still being edited. It has to
  // stay clear of the whole equation.
  it("keeps a multiline equation popup off its source", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Multiline equation",
      content: "Before.\n\n$\n  a + b \\\n  c + d\n$\n\nAfter.\n",
    });
    await showPage(page, id, "write");

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const text = view.state.doc.toString();

      view.focus();
      view.dispatch({ selection: { anchor: text.indexOf("a + b") + 2 } });
    });
    await page.waitForSelector(".typst-popup-render", { timeout: 30_000 });

    const placement = await page.evaluate(() => {
      const popup = document.querySelector(".typst-popup-render")!.getBoundingClientRect();
      const equationLines = [...document.querySelectorAll(".cm-line")].filter((line) => {
        const text = line.textContent.trim();

        return text === "$" || text.includes("a + b") || text.includes("c + d");
      });
      const lines = equationLines.map((line) => {
        const rect = line.getBoundingClientRect();

        return {
          text: line.textContent,
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
        };
      });
      const overlaps = lines.filter((line) => {
        const vertical = popup.top < line.bottom - 1 && popup.bottom > line.top + 1;
        const horizontal = popup.left < line.right - 1 && popup.right > line.left + 1;

        return vertical && horizontal;
      });

      return {
        popup: { top: popup.top, bottom: popup.bottom },
        lines,
        first: lines[0] ?? null,
        last: lines.at(-1) ?? null,
        overlaps,
      };
    });

    expect(placement.popup.top).toBeGreaterThan(0);
    expect(placement.overlaps).toEqual([]);
    expect(
      (placement.last && placement.popup.top >= placement.last.bottom - 1) ||
        (placement.first && placement.popup.bottom <= placement.first.top + 1),
    ).toBe(true);
    await page.close();
  });

  // A taller inline element lifts the render's crop above the prose. Source
  // used to start at the crop top, so the text hopped up by the difference
  // when the block opened for editing. `textTop` carries that gap to the
  // editor, which pads the first source line by it.
  it("keeps inline math text on its rendered baseline", () => checkInlineMathBaseline());

  // The crop uses the configured font's metrics, so the same check has to
  // hold after the workspace font changes and the frame recompiles.
  it("keeps inline math text on its rendered baseline after a font change", () =>
    checkInlineMathBaseline("Iosevka Concrete Code"));

  // A completion query reads the engine's synth source, which used to be
  // rebuilt only as a side effect of a render. Write mode renders in a
  // microtask so it was always in step, but split and source mode render on a
  // debounce, so a query arriving first described the previous keystroke. The
  // editor now syncs the sources on every doc change.
  //
  // The last keystroke is the dot, which is what turns `#d` into a field access.
  // The key is already in the text, so it can only be offered by a query that read
  // the current text: a query reading the text from before the dot has no field
  // access to resolve, and answers with the variable list, where a dictionary key
  // does not appear.
  for (const mode of ["split", "source"] as const) {
    it(`completes a field access in ${mode} mode`, async () => {
      const page = await createPage();
      await openApp(page);

      const id = await createTestPage(page, {
        title: "Autocomplete",
        content: "#let d = (newname: 1)\n\n#d",
      });
      await showPage(page, id, mode);

      await page.locator(".page-view .cm-content").click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(".");

      // activateOnTypingDelay is 100ms, which lands inside the 160ms preview
      // debounce, so this is the window the sources had to be closed in.
      await page
        .locator(".cm-tooltip-autocomplete", { hasText: "newname" })
        .waitFor({ timeout: 30_000 });
      // A resolved field access, not the variable list the stale text would give.
      expect(await page.locator(".cm-tooltip-autocomplete", { hasText: "keys" }).count()).toBe(1);
      await page.close();
    });
  }

  // The bracket-space handler and the indent service used to live inside the
  // WYSIWYG plugin, so split and source mode typed plain spaces and kept the
  // previous line's indent.
  for (const mode of ["split", "source"] as const) {
    it(`spaces before a closer and indents after an opener in ${mode} mode`, async () => {
      const page = await createPage();
      await openApp(page);

      const id = await createTestPage(page, {
        title: "Editing",
        content: "#let x = ()\n\n#let y = (\n",
      });
      await showPage(page, id, mode);

      await page.evaluate(() => {
        const view = window.__typbase.view!;
        const pos = view.state.doc.toString().indexOf("()") + 1;
        view.dispatch({ selection: { anchor: pos } });
        view.focus();
      });
      await page.keyboard.type(" ");

      const spaced = await page.evaluate(() => window.__typbase.view!.state.doc.toString());
      expect(spaced).toContain("#let x = (  )");

      // Enter at the end of the unclosed line takes the indent unit from
      // `indentService`, not from the line above.
      await page.evaluate(() => {
        const view = window.__typbase.view!;
        const text = view.state.doc.toString();
        const pos = text.indexOf("#let y = (") + "#let y = (".length;
        view.dispatch({ selection: { anchor: pos } });
        view.focus();
      });
      // A completion left open would take Enter as accept instead of newline.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Enter");

      const indented = await page.evaluate(() => window.__typbase.view!.state.doc.toString());
      expect(indented).toMatch(/#let x = \( \)\n\n#let y = \(\n {2}\n$/);
      await page.close();
    });
  }

  it("keeps split scroll sync across an engine rebuild and turns it off", async () => {
    const page = await createPage();
    await openApp(page);

    const content = Array.from(
      { length: 80 },
      (_, index) => `Paragraph ${index} with enough words to fill a line.`,
    ).join("\n\n");
    const id = await createTestPage(page, { title: "Scroll sync", content });
    await showPage(page, id, "split");
    await page.waitForSelector(".paged-preview [data-frame]", { timeout: 60_000 });

    const previewTop = (): Promise<number> =>
      page.evaluate(() => document.querySelector<HTMLElement>(".paged-preview")?.scrollTop ?? -1);
    const setPreviewTop = (top: number): Promise<void> =>
      page.evaluate((value) => {
        const scroller = document.querySelector<HTMLElement>(".paged-preview");
        if (scroller) scroller.scrollTop = value;
      }, top);
    const setEditorTop = (top: number): Promise<void> =>
      page.evaluate((value) => {
        window.__typbase.view!.scrollDOM.scrollTop = value;
      }, top);

    await setPreviewTop(0);
    await setEditorTop(600);
    await expect.poll(previewTop, { timeout: 10_000 }).toBeGreaterThan(0);

    // A trap remounts both panes with a fresh wasm state. The listeners used
    // to stay on the destroyed editor, so the preview stopped following.
    await page.evaluate(() => {
      try {
        window.__typbase.crashEngine();
      } catch {
        // expected: the wasm trap surfaces as a thrown RuntimeError
      }
    });
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" x");
    await page.waitForFunction(() => window.__typbase.engineStatus() === "failed", null, {
      timeout: 60_000,
    });
    await page.locator(".page-view__engine button").first().click();
    await page.waitForFunction(() => window.__typbase.engineStatus() === "ok", null, {
      timeout: 120_000,
    });
    await page.waitForFunction(() => window.__typbase.mode() === "split", null, {
      timeout: 30_000,
    });
    await page.waitForSelector(".paged-preview [data-frame]", { timeout: 60_000 });

    await setEditorTop(0);
    await setPreviewTop(0);
    await setEditorTop(800);
    await expect.poll(previewTop, { timeout: 10_000 }).toBeGreaterThan(0);

    // Turning sync off leaves the preview where the reader put it.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...store.getSettings().editor, splitScroll: "off" },
      });
    });
    await page.waitForTimeout(500);
    await setPreviewTop(0);
    await setEditorTop(0);
    await setEditorTop(1000);
    await page.waitForTimeout(500);
    expect(await previewTop()).toBe(0);
    await page.close();
  });

  it("shows editor tooltips above the panes", async () => {
    const page = await createPage();
    await openApp(page);

    await page.locator(".page-view .cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n#");
    await page.waitForSelector(".cm-tooltip-autocomplete", { timeout: 60_000 });

    // The pane clips its overflow, so the tooltip has to live outside it and
    // outrank the chrome to stay visible over the sidebar and neighbors.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const tip = document.querySelector<HTMLElement>(".cm-tooltip-autocomplete");
            if (!tip) return null;

            const rect = tip.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );

            return {
              parent: tip.parentElement?.parentElement?.tagName ?? null,
              zIndex: getComputedStyle(tip).zIndex,
              onTop: Boolean(hit && (hit === tip || tip.contains(hit))),
              inside: rect.left >= 0 && rect.right <= window.innerWidth,
            };
          }),
        { timeout: 30_000 },
      )
      .toMatchObject({ parent: "BODY", zIndex: "100", onTop: true, inside: true });

    // Hover docs and completion details share the tooltip chrome. Both the
    // <pre> docs block and inline `<code>` from the backtick parser use the
    // mono face; inline spans would otherwise inherit the tooltip's text face.
    const fonts = await page.evaluate(() => {
      const tip = document.querySelector<HTMLElement>(".cm-tooltip-autocomplete")!;
      const code = document.createElement("code");
      code.textContent = "x";
      const pre = document.createElement("pre");
      pre.textContent = "x";
      tip.append(code, pre);

      const mono = getComputedStyle(document.documentElement)
        .getPropertyValue("--font-mono")
        .split(",")[0]
        .replace(/["']/g, "")
        .trim();

      return {
        code: getComputedStyle(code).fontFamily,
        pre: getComputedStyle(pre).fontFamily,
        mono,
      };
    });

    expect(fonts.code).toContain(fonts.mono);
    expect(fonts.pre).toContain(fonts.mono);
    await page.close();
  });

  it("reports diagnostics for broken Typst", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Broken check",
      content: "= Broken\n\n#nope()\n",
    });
    await showPage(page, id, "source");

    await page.waitForSelector(".cm-lintRange-error, .cm-lint-marker-error", {
      timeout: 60_000,
    });
    await expect(
      page.locator(".cm-lintRange-error, .cm-lint-marker-error").count(),
    ).resolves.toBeGreaterThan(0);
    await page.close();
  });

  it("resolves chained query files in source diagnostics after reload", async () => {
    const page = await createPage();
    await openApp(page);

    await createTestPage(page, {
      title: "Listed page",
      content: "= Listed\n\nBody.\n",
    });
    const id = await createTestPage(page, {
      title: "Query page",
      content:
        '#let pages = typbase.query("pages")\n\n' +
        "#for page in pages [\n" +
        "  - #page.title (#typbase.page-link(page.id, page.path))\n" +
        "]\n",
    });
    await showPage(page, id, "source");
    await page.waitForFunction(
      () => new URL(location.href).searchParams.get("mode") === "source",
      null,
      { timeout: 30_000 },
    );

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".cm-editor", { timeout: 120_000 });
    await page.waitForTimeout(2000);

    await expect(page.locator(".cm-lintRange-error, .cm-lint-marker-error").count()).resolves.toBe(
      0,
    );
    await page.close();
  });

  it("recovers from a forced engine trap without a reload", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Recovery check",
      content: "= Recovery\n\nbefore the crash\n",
    });
    await showPage(page, id, "write");

    // Trap the instance directly. The evaluate sees the trap. The editor's
    // next compile is what reports it to the health state.
    await page.evaluate(() => {
      try {
        window.__typbase.crashEngine();
      } catch {
        // expected: the wasm trap surfaces as a thrown RuntimeError
      }
    });

    // Typing forces a compile. The trap lands in the plugin's catch, which
    // reports it. The character must survive the trap (the highlight guard
    // keeps the transaction from aborting), which the degraded check below
    // proves along with the later text.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" x");

    await page.waitForFunction(() => window.__typbase.engineStatus() === "failed", null, {
      timeout: 60_000,
    });

    // A non-OOM trap fails immediately: the strip and the toast are the notice.
    await expect(page.locator(".page-view__engine").count()).resolves.toBeGreaterThan(0);
    await expect(page.locator(".ui-toast").count()).resolves.toBeGreaterThan(0);

    // The degraded editor highlights from the static scanner, not wasm.
    await page.waitForSelector(".cm-content .typ-heading", { timeout: 60_000 });
    await expect(page.locator(".cm-content .typ-heading").count()).resolves.toBeGreaterThan(0);

    // The editor fell back to source and remounted, so focus it again. Edits
    // still work and still save while the engine is down.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" still editable");
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__typbase.store.flush());
    const degraded = await page.evaluate(
      (pageId) => window.__typbase.store.loadPageText(pageId),
      id,
    );
    expect(degraded).toContain("still editable");

    // Retry rebuilds the engine and restores the previous mode.
    await page.locator(".page-view__engine button").first().click();
    await page.waitForFunction(() => window.__typbase.engineStatus() === "ok", null, {
      timeout: 120_000,
    });
    await expect(page.locator(".page-view__engine").count()).resolves.toBe(0);
    await page.waitForFunction(() => window.__typbase.mode() === "write", null, {
      timeout: 30_000,
    });

    // A second trap after the rebuild fails again instead of looping.
    await page.evaluate(() => {
      try {
        window.__typbase.crashEngine();
      } catch {
        // expected
      }
    });
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" again");
    await page.waitForFunction(() => window.__typbase.engineStatus() === "failed", null, {
      timeout: 60_000,
    });

    await page.close();
  });

  it("keeps compiling through a rapid un-define loop", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Heap check",
      content: "#let doomed = 0\n\n= Heap\n\n#doomed\n",
    });
    await showPage(page, id, "write");
    await page.locator(".cm-content").click();

    // The original OOM repro: repeatedly remove and re-add the definition, so
    // every edit is a new source hash for the memoized compile.
    for (let index = 0; index < 12; index++) {
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("Shift+End");
      await page.keyboard.press("Delete");
      await page.keyboard.type(`#let doomed = ${index}`);
      await page.waitForTimeout(120);
    }

    await expect(page.evaluate(() => window.__typbase.engineStatus())).resolves.toBe("ok");
    // `memoryBytes()` is the wasm linear memory size, which only grows (V8
    // doubles it) and never shrinks, so it is a high-water mark, not live
    // usage. The watchdog evicts at 1 GB to stop the growth there. The loop
    // must not reach the 4 GB ceiling or OOM.
    const memory = await page.evaluate(() => window.__typbase.engineMemory());
    expect(memory).toBeGreaterThan(0);
    expect(memory).toBeLessThan(3_000_000_000);

    // The text still saves and the engine still compiles the final source.
    await page.evaluate(() => window.__typbase.store.flush());
    const text = await page.evaluate((pageId) => window.__typbase.store.loadPageText(pageId), id);
    expect(text).toContain("#let doomed = 11");

    await page.close();
  });

  /** Enables AI and installs a scripted streaming provider. */
  async function installAiStub(page: NuxtPage, replies: string[]): Promise<void> {
    await page.evaluate((scriptedReplies) => {
      const store = window.__typbase.store;
      store.updateSettings({ ai: { ...store.getAiSettings(), enabled: true } });
      let calls = 0;
      (window as unknown as { __aiCalls: number }).__aiCalls = 0;
      window.__typbase.setAiStub({
        async *stream() {
          const text = scriptedReplies[Math.min(calls, scriptedReplies.length - 1)] ?? "= Empty\n";
          calls += 1;
          (window as unknown as { __aiCalls: number }).__aiCalls = calls;
          yield { type: "text", text };
          yield { type: "done", stopReason: null };
        },
      });
    }, replies);
  }

  async function openChatThread(page: NuxtPage, threadId: string): Promise<void> {
    await page.evaluate((id) => window.__typbase.openChat(id), threadId);
    await page.waitForSelector(".chat-pane", { timeout: 60_000 });
  }

  it("streams a chat reply and renders it as Typst", async () => {
    const page = await createPage();
    await openApp(page);
    await installAiStub(page, ["= Chat answer\n\nHello from the *model*.\n"]);

    const threadId = await page.evaluate(() => window.__typbase.newChat());
    await openChatThread(page, threadId);
    await page.evaluate((id) => window.__typbase.sendChat(id, "Say hi"), threadId);

    await page.waitForFunction(
      () =>
        document.querySelector(".chat-message--assistant")?.getAttribute("data-status") ===
        "verified",
      null,
      { timeout: 90_000 },
    );

    const rendered = await page.locator(".chat-message__render").first().innerText();
    expect(rendered).toContain("Chat answer");
    const messages = await page.evaluate((id) => window.__typbase.chatMessages(id), threadId);
    expect(messages.at(-1)?.status).toBe("verified");

    await page.close();
  });

  it("renders a code block under a named dark theme", async () => {
    const page = await createPage();
    await openApp(page);
    await installAiStub(page, ["= Chat answer\n\n```typst\n#let x = 1\n```\n"]);

    // Nord has no default-theme code file in the worker's world, so the compile
    // has to install the palette's own tmTheme before a raw block can render.
    const previous = await page.evaluate(() => {
      const settings = window.__typbase.store.getSettings();
      window.__typbase.store.updateSettings({ theme: "dark", themeName: "nord" });

      return { theme: settings.theme, themeName: settings.themeName };
    });

    const threadId = await page.evaluate(() => window.__typbase.newChat());
    await openChatThread(page, threadId);
    await page.evaluate((id) => window.__typbase.sendChat(id, "Show code"), threadId);

    await page.waitForFunction(
      () =>
        ["verified", "unverified"].includes(
          document.querySelector(".chat-message--assistant")?.getAttribute("data-status") ?? "",
        ),
      null,
      { timeout: 90_000 },
    );

    const messages = await page.evaluate((id) => window.__typbase.chatMessages(id), threadId);
    const assistant = messages.find((message) => message.role === "assistant");
    expect(assistant?.error ?? "").toBe("");
    expect(assistant?.status).toBe("verified");
    const rendered = await page.locator(".chat-message__render").first().innerText();
    expect(rendered).toContain("let x = 1");

    await page.evaluate((restore) => window.__typbase.store.updateSettings(restore), previous);
    await page.close();
  });

  it("updates the chat's page context from the composer", async () => {
    const page = await createPage();
    await openApp(page);

    const firstId = await createTestPage(page, { title: "Context first", content: "= First\n" });
    const secondId = await createTestPage(page, { title: "Context second", content: "= Second\n" });

    const threadId = await page.evaluate((id) => window.__typbase.newChat(id), firstId);
    await openChatThread(page, threadId);
    const chip = page.locator(".chat-composer__page-chip");
    const chipText = () => chip.innerText();
    await expect.poll(chipText, { timeout: 30_000 }).toContain("Context first");

    // Pick the other page from the chip's picker.
    await chip.click();
    await page.locator(".combobox__input").fill("Context second");
    await page.locator(".combobox__item").first().click();
    await expect.poll(chipText, { timeout: 30_000 }).toContain("Context second");
    let thread = await page.evaluate((id) => window.__typbase.store.getChat(id), threadId);
    expect(thread?.pageId).toBe(secondId);

    // "No page" detaches the context.
    await chip.click();
    await page.locator(".combobox__item").first().click();
    await expect.poll(chipText, { timeout: 30_000 }).toContain("No page");
    thread = await page.evaluate((id) => window.__typbase.store.getChat(id), threadId);
    expect(thread?.pageId).toBeNull();

    await page.close();
  });

  it("repairs a reply that does not compile", async () => {
    const page = await createPage();
    await openApp(page);
    await installAiStub(page, ["= Broken\n\n#nope()\n", "= Fixed\n\nAll good.\n"]);

    const threadId = await page.evaluate(() => window.__typbase.newChat());
    await openChatThread(page, threadId);
    await page.evaluate((id) => window.__typbase.sendChat(id, "Write something"), threadId);

    await page.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll(".chat-message--assistant")];

        return rows.some((row) => row.querySelector(".chat-message__badge"));
      },
      null,
      { timeout: 90_000 },
    );
    await page.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll(".chat-message--assistant")];

        return rows.at(-1)?.getAttribute("data-status") === "verified";
      },
      null,
      { timeout: 90_000 },
    );

    const calls = await page.evaluate(() => (window as unknown as { __aiCalls: number }).__aiCalls);
    expect(calls).toBe(2);
    const messages = await page.evaluate((id) => window.__typbase.chatMessages(id), threadId);
    expect(messages.some((message) => message.status === "unverified")).toBe(true);
    expect(messages.at(-1)?.status).toBe("verified");

    await page.close();
  });

  it("persists chat threads across a reload", async () => {
    const page = await createPage();
    await openApp(page);
    await installAiStub(page, ["= Persisted\n\nThis survives.\n"]);

    const threadId = await page.evaluate(() => window.__typbase.newChat());
    await page.evaluate((id) => window.__typbase.sendChat(id, "Remember this"), threadId);
    await page.evaluate(() => window.__typbase.store.flush());

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".sidebar", { timeout: 180_000 });
    await openChatThread(page, threadId);
    await page.waitForFunction(
      () =>
        document.querySelector(".chat-message--assistant")?.getAttribute("data-status") ===
        "verified",
      null,
      { timeout: 60_000 },
    );

    const messages = await page.evaluate((id) => window.__typbase.chatMessages(id), threadId);
    expect(messages.length).toBeGreaterThanOrEqual(2);

    await page.close();
  });

  it("refreshes the category lists after a category is added", async () => {
    const page = await createPage();
    await openApp(page);

    // Open the new-page dialog once so its category list is read and cached.
    await page.locator('.sidebar button[aria-label="New page"]').click();
    await page.waitForSelector(".dialog", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".dialog", { state: "detached", timeout: 30_000 });

    // Add a category. The open dialog's own list must show it.
    await page.locator('.sidebar button[aria-label="Categories"]').click();
    await page.waitForSelector(".category-list", { timeout: 30_000 });
    await page.getByPlaceholder("Category name").fill("Research");
    await page.locator(".dialog").getByRole("button", { name: "Add" }).click();
    await page.locator(".category-list__row", { hasText: "Research" }).waitFor({ timeout: 30_000 });

    await page.keyboard.press("Escape");
    await page.waitForSelector(".category-list", { state: "detached", timeout: 30_000 });

    // The new-page dialog reads the same list. It must see the category too.
    await page.locator('.sidebar button[aria-label="New page"]').click();
    await page.waitForSelector(".dialog", { timeout: 30_000 });
    await page.locator(".dialog .ui-select__trigger").nth(1).click();
    await page.locator(".ui-select__item", { hasText: "Research" }).waitFor({ timeout: 30_000 });

    await page.close();
  });

  it("inserts a page link from the toolbar picker", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Picker target",
      content: "= Target\n",
    });
    const sourceId = await createTestPage(page, {
      title: "Picker source",
      content: "= Source\n\n",
    });
    await showPage(page, sourceId, "write");

    // The picker is a reka Combobox: the toolbar button opens it, the input
    // inside filters, the option shows the page path, and a click inserts the
    // page link.
    await page.locator('.edit-toolbar button[aria-label="Page link"]').click();
    await page.locator(".combobox__input").fill("Picker target");

    const path = await page.evaluate(
      (id) => window.__typbase.store.getPage(id)?.path ?? "",
      targetId,
    );
    expect(path).toContain(".typ");
    const optionText = await page.locator(".combobox__item").first().innerText();
    expect(optionText).toContain("Picker target");
    expect(optionText).toContain(path);

    await page.locator(".combobox__item").first().click();

    await page.waitForFunction(
      (id) => {
        const view = window.__typbase.view;
        const text = view?.state.doc.toString() ?? "";

        return text.includes(`#typbase.page-link("${id}")`);
      },
      targetId,
      { timeout: 30_000 },
    );
    // Selecting closes the popover, and the exit animation delays the unmount.
    await page.waitForSelector(".combobox", { state: "detached", timeout: 30_000 });

    // Reopening starts from a clean search. The previous selection's id must
    // not linger in the input.
    await page.locator('.edit-toolbar button[aria-label="Page link"]').click();
    await page.waitForSelector(".combobox__input", { timeout: 30_000 });
    expect(await page.locator(".combobox__input").inputValue()).toBe("");

    await page.close();
  });

  it("focuses the search palette and keeps Enter out of the editor", async () => {
    const page = await createPage();
    await openApp(page);

    // Select text, so an Enter that reaches the editor would replace it.
    await page.evaluate(() => {
      const view = window.__typbase.view;
      if (!view) throw new Error("no editor view");
      view.dispatch({ selection: { anchor: 0, head: Math.min(6, view.state.doc.length) } });
      view.focus();
    });
    await page.waitForTimeout(200);

    // The workspace menu restores focus to its trigger after the palette mounts.
    // The input has to win anyway so typing lands in the search box.
    await page.locator('[aria-label="Workspace actions"]').first().click();
    await page.locator(".ws-menu").getByRole("button", { name: "Search" }).click();
    await page.waitForSelector(".search-palette", { timeout: 30_000 });
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Boolean((document.activeElement as HTMLElement | null)?.closest(".search-palette")),
          ),
        { timeout: 30_000 },
      )
      .toBe(true);

    await page.keyboard.type("welcome");
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (document.querySelector(".search-palette input") as HTMLInputElement | null)?.value ??
              "",
          ),
        { timeout: 30_000 },
      )
      .toContain("welcome");

    // Wait for a real hit, then open it. The reveal focuses the editor while
    // the key event is still in flight. The editor must not gain a newline.
    await page.waitForSelector(".search-palette [data-hit]", { timeout: 90_000 });
    const before = await page.evaluate(() => window.__typbase.view?.state.doc.length ?? 0);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => window.__typbase.view?.state.doc.length ?? 0);
    expect(after).toBe(before);

    await page.close();
  });

  it("lists a page's backlinks and reveals the linking call", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Backlink target",
      content: "= Target\n\nNothing links here yet.\n",
    });
    const sourceId = await createTestPage(page, {
      title: "Backlink source",
      content: `= Source\n\n#typbase.page-link("${targetId}")\n`,
    });

    await showPage(page, targetId, "write");
    await page.locator('[aria-label="More actions"]').first().click();
    await page.getByRole("menuitem", { name: "Links" }).click();
    await page.waitForSelector(".links", { timeout: 30_000 });

    await page.waitForFunction(
      ({ id, source }) => (window.__typbase.backlinksFor?.(id) ?? []).includes(source),
      { id: targetId, source: sourceId },
      { timeout: 60_000 },
    );
    const text = await page.locator(".links__body").innerText();
    expect(text).toContain("Backlink source");
    expect(text).toContain("#typbase.page-link");

    // Clicking the mention jumps to the source page and reveals the call.
    await page.locator(".links__row--mention").first().click();
    await page.waitForFunction((id) => window.__typbase.pageId === id, sourceId, {
      timeout: 60_000,
    });
    await page.waitForFunction(
      () => {
        const view = window.__typbase.view;
        if (!view) return false;

        const start = view.state.doc.toString().indexOf("#typbase.page-link");

        return start >= 0 && view.state.selection.main.from === start;
      },
      null,
      { timeout: 60_000 },
    );

    await page.close();
  });

  it("resolves query-loop links into the graph", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Query target",
      content: "= Target\n\nNothing links here yet.\n",
    });
    const sourceId = await createTestPage(page, {
      title: "Query source",
      content:
        `= Source\n\n` +
        `#let target = typbase.query("pages", filter: "by-id/${targetId}")\n` +
        `#typbase.page-link(target.id)\n`,
    });

    // Opening the graph wants its visible pages resolved, and the rendered
    // link becomes an edge like any static one.
    await page.evaluate(() => window.__typbase.openGraph());
    await page.waitForSelector(".graph canvas", { timeout: 60_000 });
    await expect
      .poll(() => page.evaluate(() => window.__typbase.graphStats()?.edges ?? 0), {
        timeout: 90_000,
      })
      .toBeGreaterThanOrEqual(1);

    // The same record answers backlinks.
    await expect
      .poll(() => page.evaluate((id) => window.__typbase.backlinksFor?.(id) ?? [], targetId), {
        timeout: 30_000,
      })
      .toContain(sourceId);

    await page.close();
  });

  it("lists a query-loop backlink in the links panel", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Query target",
      content: "= Target\n\nNothing links here yet.\n",
    });
    const sourceId = await createTestPage(page, {
      title: "Query source",
      content:
        `= Source\n\n` +
        `#let target = typbase.query("pages", filter: "by-id/${targetId}")\n` +
        `#typbase.page-link(target.id)\n`,
    });

    await showPage(page, targetId, "write");
    await page.locator('[aria-label="More actions"]').first().click();
    await page.getByRole("menuitem", { name: "Links" }).click();
    await page.waitForSelector(".links", { timeout: 30_000 });

    // The links panel wants pending dynamic pages resolved while it is open.
    await page.waitForFunction(
      ({ id, source }) => (window.__typbase.backlinksFor?.(id) ?? []).includes(source),
      { id: targetId, source: sourceId },
      { timeout: 90_000 },
    );
    await expect
      .poll(
        async () => {
          const text = await page.locator(".links__body").innerText();

          // The mention points at the dynamic call, not a literal target.
          return text.includes("Query source") && text.includes("#typbase.page-link(target.id)");
        },
        { timeout: 30_000 },
      )
      .toBe(true);

    await page.close();
  });

  it("links a daily note to the next day", async () => {
    const page = await createPage();
    await openApp(page);

    const dates = [-1, 0].map((offset) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + offset);

      return date.toISOString().slice(0, 10);
    });
    const previousId = await page.evaluate(
      async (date) => (await window.__typbase.store.createDailyNote(date)).id,
      dates[0],
    );
    const todayId = await page.evaluate(
      async (date) => (await window.__typbase.store.createDailyNote(date)).id,
      dates[1],
    );

    await showPage(page, previousId, "write");

    // The template asks for its neighbors from the live daily list, so the
    // note created first still links forward to the day added later.
    const nextLink = page.locator(`a[href="typbase://page/${todayId}"]`).first();
    await nextLink.waitFor({ timeout: 60_000 });
    await nextLink.click();
    await page.waitForFunction((id) => window.__typbase.pageId === id, todayId, {
      timeout: 60_000,
    });

    // The newest note has no next day yet. A `none` neighbor must render
    // (three frames: heading, previous, next) and must not fail the compile.
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 3, null, {
      timeout: 60_000,
    });
    await expect(page.locator(".cm-lintRange-error, .cm-lint-marker-error").count()).resolves.toBe(
      0,
    );

    await page.close();
  });

  it("edits the daily template and page prelude as Typst source", async () => {
    const page = await createPage();
    await openApp(page);

    const before = await page.evaluate(() => {
      const settings = window.__typbase.store.getSettings();

      return {
        dailyNoteTemplate: settings.dailyNoteTemplate,
        pagePrelude: settings.pagePrelude ?? "",
      };
    });

    await page.locator('[aria-label="Workspace actions"]').first().click();
    await page.locator(".ws-menu").getByRole("button", { name: "Workspace settings" }).click();
    await page.waitForSelector(".settings", { timeout: 30_000 });
    await page.locator('[data-tab="content"]').click();
    await page.waitForTimeout(300);
    await expect(page.locator(".settings .source-field .cm-content").count()).resolves.toBe(2);

    // The template is a Typst editor: the engine-free scanner colors keywords
    // while typing.
    const template = page.locator('.source-field [aria-label="Daily note template"]');
    await template.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("= #note.title\n\n#let x = 1");
    await expect(page.locator(".source-field .typ-key").first().innerText()).resolves.toBe("#let");

    // Blur commits, like the text fields beside it.
    await page.locator('[data-settings-tab="content"] .settings-section__title').first().click();
    await expect
      .poll(() => page.evaluate(() => window.__typbase.store.getSettings().dailyNoteTemplate), {
        timeout: 30_000,
      })
      .toBe("= #note.title\n\n#let x = 1");

    // The prelude field behaves the same.
    const prelude = page.locator('.source-field [aria-label="Page prelude"]');
    await prelude.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("#set text(size: 12pt)");
    await page.locator('[data-settings-tab="content"] .settings-section__title').first().click();
    await expect
      .poll(() => page.evaluate(() => window.__typbase.store.getSettings().pagePrelude), {
        timeout: 30_000,
      })
      .toBe("#set text(size: 12pt)");

    // Bracket pairs come from the Typst language data, no language server.
    await prelude.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("#f(");
    await expect(prelude.innerText()).resolves.toBe("#f()");

    await page.evaluate((previous) => window.__typbase.store.updateSettings(previous), before);
    await page.close();
  });

  it("finds a setting from the search field", async () => {
    const page = await createPage();
    await openApp(page);

    await page.locator('[aria-label="Workspace actions"]').first().click();
    await page.locator(".ws-menu").getByRole("button", { name: "Workspace settings" }).click();
    await page.waitForSelector(".settings", { timeout: 30_000 });

    const search = page.getByRole("searchbox", { name: "Search settings" });
    await search.fill("font");
    await expect.poll(() => page.locator(".settings__search-hit").count()).toBeGreaterThan(3);

    await page.locator(".settings__search-hit", { hasText: "Text font" }).click();
    await expect
      .poll(() => page.locator('[data-tab="appearance"]').getAttribute("class"))
      .toContain("settings__tab--active");
    await expect.poll(() => page.locator("#setting-text-font").isVisible()).toBe(true);

    // Sections are searchable too, so a broad word lands on the group.
    await search.click();
    await search.fill("typography");
    await page.locator(".settings__search-hit", { hasText: "Typography" }).click();
    await expect.poll(() => page.locator("#section-typography").isVisible()).toBe(true);

    await page.close();
  });

  it("exposes the compile inputs to page sources", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Inputs check",
      content:
        '#assert(sys.inputs.reason == "editor")\n' +
        "#assert(sys.inputs.page != none)\n" +
        "#assert(sys.inputs.workspace != none)\n\nOK\n",
    });
    await showPage(page, id, "write");

    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });
    await expect(page.locator(".cm-lintRange-error, .cm-lint-marker-error").count()).resolves.toBe(
      0,
    );

    await page.close();
  });

  it("copies, downloads, and deletes assets from the picker", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, { title: "Asset host", content: "= Assets\n" });
    await showPage(page, id, "write");

    const openPicker = async (): Promise<void> => {
      // Wide panes have a toolbar trigger, while narrow ones hide it in the
      // overflow menu.
      const trigger = page.locator('[aria-label="Assets"]').first();
      if ((await trigger.count()) > 0) {
        await trigger.click();
      } else {
        await page.locator('[aria-label="More actions"]').first().click();
        await page.getByRole("menuitem", { name: "Assets" }).click();
      }
      await page.waitForSelector(".asset-dialog", { timeout: 30_000 });
    };

    // A real 1x1 PNG. The picker selects a fresh upload right away.
    await openPicker();
    await page.setInputFiles('.asset-dialog input[type="file"]', {
      name: "dot.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await page.waitForFunction(
      () =>
        /#image\("\/typbase\/blob\/[0-9a-f]{16}\.png"\)/.test(
          window.__typbase.view?.state.doc.toString() ?? "",
        ),
      null,
      { timeout: 30_000 },
    );

    // Copy shows a toast. Clipboard access can be blocked, in which case the
    // fallback toast shows the reference text.
    await openPicker();
    await page.locator('.asset-dialog [aria-label="Asset actions"]').first().click();
    await page.getByRole("menuitem", { name: "Copy reference" }).click();
    await page.waitForSelector(".ui-toast", { timeout: 30_000 });

    // Download runs through the browser's download flow.
    const download = page.waitForEvent("download", { timeout: 30_000 });
    await page.locator('.asset-dialog [aria-label="Asset actions"]').first().click();
    await page.getByRole("menuitem", { name: "Download" }).click();
    await download;

    // Delete asks first, then removes the card. The confirm's shim sits above
    // the picker dialog, not under it.
    await page.locator('.asset-dialog [aria-label="Asset actions"]').first().click();
    await page.getByRole("menuitem", { name: "Delete asset" }).click();
    await page.waitForSelector(".dialog--confirm", { timeout: 30_000 });
    const stacking = await page.evaluate(() => {
      const overlays = [...document.querySelectorAll(".dialog-overlay")];
      const confirm = overlays.at(-1);
      const picker = document.querySelector(".asset-dialog");

      return {
        confirm: confirm ? Number(getComputedStyle(confirm).zIndex) : 0,
        picker: picker ? Number(getComputedStyle(picker).zIndex) : 0,
      };
    });
    expect(stacking.confirm).toBeGreaterThan(stacking.picker);
    await page.getByRole("button", { name: "Delete" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".asset-dialog .picker__card").length === 0,
      null,
      { timeout: 30_000 },
    );

    await page.close();
  });

  it("docks the chat beside the page and roots the graph at it", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, { title: "Dock host", content: "= Dock host\n" });
    await showPage(page, id, "write");

    // The chat docks beside the page instead of replacing it.
    await page.evaluate(() => window.__typbase.openChat());
    await page.waitForSelector(".chat-pane", { timeout: 60_000 });
    await page.waitForFunction(
      () => (new URL(location.href).searchParams.get("aside") ?? "").startsWith("chat:"),
      null,
      { timeout: 30_000 },
    );
    await expect(page.locator(".cm-editor").isVisible()).resolves.toBe(true);
    // The composer names the page the thread is about.
    await expect(page.locator(".chat-composer__page-chip").innerText()).resolves.toContain(
      "Dock host",
    );

    // Expand moves the chat into the pane, and close leaves the page behind it.
    await page.locator('.chat-pane [aria-label="Expand chat"]').click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.get("aside"), null, {
      timeout: 30_000,
    });
    expect(new URL(page.url()).searchParams.get("view")).toMatch(/^chat:/);
    await page.locator('.chat-pane [aria-label="Close"]').click();
    await page.waitForSelector(".cm-editor", { timeout: 30_000 });
    expect(new URL(page.url()).searchParams.get("view")).toBeNull();

    // The graph opened from the links panel turns local mode on and roots it
    // at the page, so the page relation is real, not implied.
    await page.locator('[aria-label="More actions"]').first().click();
    await page.getByRole("menuitem", { name: "Links" }).click();
    await page.waitForSelector(".links", { timeout: 30_000 });
    await page.locator('[aria-label="Open backlink graph"]').first().click();
    await page.waitForSelector(".graph canvas", { timeout: 60_000 });
    await expect
      .poll(() => page.evaluate(() => window.__typbase.store.getSettings().graph), {
        timeout: 30_000,
      })
      .toMatchObject({ local: true });
    // The local graph is rooted at the page. The seeded Home query also links
    // every page, so the node count is not fixed. Check the root node itself.
    await expect
      .poll(
        () => page.evaluate((pageId) => Boolean(window.__typbase.graphNodePoint?.(pageId)), id),
        { timeout: 30_000 },
      )
      .toBe(true);

    await page.close();
  });

  it("builds a graph with the linked pages as nodes and edges", async () => {
    const page = await createPage();
    await openApp(page);

    const targetId = await createTestPage(page, {
      title: "Graph target",
      content: "= Target\n",
    });
    await createTestPage(page, {
      title: "Graph source",
      content: `= Source\n\n#typbase.embed("${targetId}")\n`,
    });

    await resetGraphLocal(page);
    await page.evaluate(() => window.__typbase.openGraph());
    await page.waitForSelector(".graph canvas", { timeout: 60_000 });

    await expect
      .poll(() => page.evaluate(() => window.__typbase.graphStats()), { timeout: 60_000 })
      .not.toBeNull();

    const stats = await page.evaluate(() => window.__typbase.graphStats());
    expect(stats?.nodes ?? 0).toBeGreaterThanOrEqual(2);
    expect(stats?.edges ?? 0).toBeGreaterThanOrEqual(1);

    await page.close();
  });

  it("filters the graph from the toolbar popover", async () => {
    const page = await createPage();
    await openApp(page);
    await resetGraphLocal(page);
    await page.evaluate(() => window.__typbase.openGraph());
    await page.waitForSelector(".graph canvas", { timeout: 60_000 });

    // Every filter select gets a visible label. The toolbar itself stays to
    // the search, the scope switch, and the popover trigger.
    await page.locator(".graph__toolbar button", { hasText: "Filters" }).click();
    await page.waitForSelector(".graph__filters", { timeout: 30_000 });
    const labels = await page.locator(".graph__filter-label").allInnerTexts();
    expect(labels).toEqual(expect.arrayContaining(["Depth", "Category", "Labels"]));
    await expect(page.locator(".graph__toolbar .ui-select__trigger").count()).resolves.toBe(0);

    // Toggling "Show orphans" writes the setting and shows the badge.
    await page.locator(".graph__filters .ui-switch__track").click();
    await expect
      .poll(() => page.evaluate(() => window.__typbase.store.getSettings().graph), {
        timeout: 30_000,
      })
      .toMatchObject({ showOrphans: false });
    await expect(page.locator(".graph__filters-count").innerText()).resolves.toBe("1");

    await page.evaluate(() => {
      const store = window.__typbase.store;
      const graph = store.getSettings().graph as Record<string, unknown>;
      store.updateSettings({ graph: { ...graph, showOrphans: true } });
    });
    await page.close();
  });

  it("returns to the previous page on back", async () => {
    const page = await createPage();
    await openApp(page);

    const firstId = await createTestPage(page, {
      title: "Back first",
      content: "= First\n",
    });
    const secondId = await createTestPage(page, {
      title: "Back second",
      content: "= Second\n",
    });
    await showPage(page, firstId, "write");

    // The initial entry stores the resolved page, so back has somewhere to go.
    expect(new URL(page.url()).searchParams.get("page")).toBe(firstId);

    await page.evaluate((id) => window.__typbase.openPage(id), secondId);
    await page.waitForFunction((id) => window.__typbase.pageId === id, secondId, {
      timeout: 30_000,
    });

    await page.evaluate(() => window.history.back());
    await page.waitForFunction((id) => window.__typbase.pageId === id, firstId, {
      timeout: 30_000,
    });

    await page.close();
  });

  it("keeps the workspace and page in the URL across reload", async () => {
    const page = await createPage();
    await openApp(page);

    const pageId = await createTestPage(page, {
      title: "Reload workspace",
      content: "= Reload\n",
    });
    await showPage(page, pageId, "write");

    const workspaceId = await page.evaluate(() => window.__typbase.store.workspaceId);
    expect(new URL(page.url()).pathname).toBe(`/w/${workspaceId}`);
    expect(new URL(page.url()).searchParams.get("page")).toBe(pageId);

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".cm-editor", { timeout: 120_000 });
    await page.waitForFunction((id) => window.__typbase.pageId === id, pageId, {
      timeout: 30_000,
    });
    expect(new URL(page.url()).pathname).toBe(`/w/${workspaceId}`);

    await page.close();
  });

  it("closes an open pane on back", async () => {
    const page = await createPage();
    await openApp(page);

    await page.evaluate(() => window.__typbase.openGraph());
    await page.waitForSelector(".graph canvas", { timeout: 60_000 });

    await page.evaluate(() => window.history.back());
    await page.waitForFunction(() => !window.__typbase.graphStats, null, {
      timeout: 30_000,
    });

    await page.close();
  });

  it("closes a dialog on back", async () => {
    const page = await createPage();
    await openApp(page);

    await page.locator('.sidebar button[aria-label="Categories"]').click();
    await page.waitForSelector(".category-list", { timeout: 30_000 });

    await page.evaluate(() => window.history.back());
    await page.waitForSelector(".category-list", { state: "detached", timeout: 30_000 });

    await page.close();
  });

  it("closes the mobile drawer on back", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 420, height: 800 });
    await openApp(page);

    await page.locator(".app__nav-toggle").click();
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });

    await page.evaluate(() => window.history.back());
    await page.waitForFunction(() => document.querySelector(".app__nav--open") === null, null, {
      timeout: 30_000,
    });

    await page.close();
  });

  it("opens and closes the mobile drawer with a swipe", async () => {
    const page = await createPage(undefined, {
      hasTouch: true,
      viewport: { width: 420, height: 800 },
    });
    await openApp(page);

    const client = await page.context().newCDPSession(page);

    /** A real touch drag on the page. */
    async function drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
      await client.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: fromX, y: fromY }],
      });
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: (fromX + toX) / 2, y: (fromY + toY) / 2 }],
      });
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: toX, y: toY }],
      });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }

    // A vertical drag near the edge is a scroll, not a drawer gesture.
    await drag(8, 300, 12, 180);
    await page.waitForTimeout(100);
    expect(await page.locator(".app__nav--open").count()).toBe(0);

    // Start inside the left edge, where the closed drawer listens.
    await drag(8, 400, 240, 400);
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });
    // Let the panel finish sliding in before grabbing it.
    await page.waitForTimeout(300);

    // A drag on the panel goes back out the same edge.
    await drag(280, 400, 20, 400);
    await page.waitForFunction(() => document.querySelector(".app__nav--open") === null, null, {
      timeout: 30_000,
    });

    await page.close();
  });

  it("keeps the graph toolbar readable on a phone", async () => {
    const page = await createPage(undefined, {
      hasTouch: true,
      viewport: { width: 360, height: 800 },
    });
    await openApp(page);

    await page.evaluate(() => window.__typbase.openGraph());
    await page.waitForSelector(".graph__toolbar .ui-switch__label", { timeout: 60_000 });

    const metrics = await page.evaluate(() => {
      const field = document.querySelector<HTMLElement>(".graph__toolbar .ui-text-field");
      const label = document.querySelector<HTMLElement>(".graph__toolbar .ui-switch__label");
      if (!field || !label) return null;

      const range = document.createRange();
      range.selectNodeContents(label);

      return {
        fieldWidth: field.getBoundingClientRect().width,
        labelLines: range.getClientRects().length,
      };
    });

    // The search gets its own row, so it is no longer squeezed to ~100px.
    expect(metrics?.fieldWidth ?? 0).toBeGreaterThan(200);
    expect(metrics?.labelLines).toBe(1);

    await page.close();
  });

  it("closes the floating links rail with a swipe", async () => {
    const page = await createPage(undefined, {
      hasTouch: true,
      viewport: { width: 420, height: 800 },
    });
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Swipe rail",
      content: "= Rail\n\nA paragraph.\n",
    });
    await showPage(page, id, "write");

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Backlinks" }).click();
    await page.waitForSelector(".aux-rail--floating.aux-rail--open", { timeout: 30_000 });
    await page.waitForTimeout(300);

    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 100, y: 400 }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 250, y: 400 }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 400, y: 400 }],
    });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    await page.waitForFunction(
      () => document.querySelector(".aux-rail--floating.aux-rail--open") === null,
      null,
      { timeout: 30_000 },
    );

    await page.close();
  });

  it("replaces the drawer entry when a page is picked", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 420, height: 800 });
    await openApp(page);

    const firstId = await createTestPage(page, {
      title: "Drawer first",
      content: "= First\n",
    });
    const secondId = await createTestPage(page, {
      title: "Drawer second",
      content: "= Second\n",
    });
    await showPage(page, firstId, "write");

    await page.locator(".app__nav-toggle").click();
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });
    await page.locator(".sidebar__row", { hasText: "Drawer second" }).click();
    await page.waitForFunction((id) => window.__typbase.pageId === id, secondId, {
      timeout: 30_000,
    });

    // Back lands on the page before the drawer, not on the drawer itself.
    await page.evaluate(() => window.history.back());
    await page.waitForFunction((id) => window.__typbase.pageId === id, firstId, {
      timeout: 30_000,
    });
    expect(await page.evaluate(() => document.querySelector(".app__nav--open") === null)).toBe(
      true,
    );

    await page.close();
  });

  it("keeps the switched workspace after the drawer closes", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 420, height: 800 });
    await openApp(page);

    const firstId = await page.evaluate(() => window.__typbase.store.workspaceId);

    // Create a second workspace from the drawer's switcher, so the switch
    // happens with the drawer open.
    await page.locator(".app__nav-toggle").click();
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });
    await page.locator(".sidebar__workspace").click();
    await page.locator(".ws-menu__add").click();
    await page.locator(".dialog input").first().fill("Drawer switch");
    await page.locator('.dialog button[type="submit"]').click();
    await page.waitForFunction(
      (id) =>
        Boolean(window.__typbase.store) &&
        window.__typbase.store.workspaceId !== id &&
        !document.querySelector(".app__switching"),
      firstId,
      { timeout: 30_000 },
    );
    const secondId = await page.evaluate(() => window.__typbase.store.workspaceId);
    expect(secondId).not.toBe(firstId);

    // The switch closes the drawer. If that ever changes, closing it by hand
    // must still not traverse back into the workspace that was left.
    if (await page.locator(".app__nav--open").count()) {
      await page.locator(".sidebar__collapse").click();
      await page.waitForFunction(() => document.querySelector(".app__nav--open") === null, null, {
        timeout: 30_000,
      });
    }
    await page.waitForTimeout(2000);

    expect(await page.evaluate(() => window.__typbase.store.workspaceId)).toBe(secondId);
    expect(new URL(page.url()).pathname).toBe(`/w/${secondId}`);

    await page.close();
  });

  it("keeps the website dashboard open when it is picked from the drawer menu", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 420, height: 800 });
    await openApp(page);

    await page.locator(".app__nav-toggle").click();
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });
    await page.locator('[aria-label="Workspace actions"]').first().click();
    await page.locator(".ws-menu").getByRole("button", { name: "Website", exact: true }).click();

    await page.waitForSelector(".site-view", { timeout: 30_000 });
    // The drawer's entry used to call history.back() after the site route, so
    // the dashboard opened and immediately closed again.
    await page.waitForTimeout(250);
    expect(await page.locator(".site-view").count()).toBe(1);
    expect(await page.evaluate(() => new URL(location.href).searchParams.get("view"))).toBe("site");

    await page.close();
  });

  it("opens the account dialog from the mobile drawer menu", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 420, height: 800 });
    await openApp(page);

    await page.locator(".app__nav-toggle").click();
    await page.waitForSelector(".app__nav--open", { timeout: 30_000 });
    await page.locator('[aria-label="Workspace actions"]').first().click();
    await page.locator(".ws-menu").getByRole("button", { name: "Sign in" }).click();

    await page.waitForSelector(".account-dialog", { timeout: 30_000 });
    await page.waitForTimeout(250);
    expect(await page.locator(".account-dialog").count()).toBe(1);

    // await page
    //   .locator(".account-dialog")
    //   .getByRole("button", { name: "What Typbase writes" })
    //   .click();
    // await page.waitForSelector(".account-label", { timeout: 30_000 });
    // await page.getByText("Not collected").waitFor({ state: "visible", timeout: 30_000 });

    expect(await page.locator(".account-dialog__provider").count()).toBe(3);

    await page.locator(".account-dialog input").fill("alice.test");
    await page
      .locator(".account-dialog")
      .getByRole("button", { name: "Log in", exact: true })
      .click();
    await page
      .locator(".account-dialog__scope-title", { hasText: "Sync your notes" })
      .waitFor({ state: "visible", timeout: 30_000 });

    const identity = page.getByRole("checkbox", { name: "Sign you in" });
    const sync = page.getByRole("checkbox", { name: "Sync your notes" });
    const pages = page.getByRole("checkbox", { name: "Publish pages" });
    expect(await identity.isDisabled()).toBe(true);
    expect(await sync.isChecked()).toBe(true);
    expect(await pages.isChecked()).toBe(false);
    await pages.click();
    expect(await pages.isChecked()).toBe(true);
    await sync.click();
    expect(await sync.isChecked()).toBe(false);
    expect(await pages.isDisabled()).toBe(true);
    expect(await pages.isChecked()).toBe(false);
    await sync.click();
    expect(await pages.isDisabled()).toBe(false);

    const pagesScope = page.locator(".account-dialog__scope-item", { hasText: "Publish pages" });
    await pagesScope.locator(".account-dialog__scope-label").click();
    await pagesScope
      .locator("code", { hasText: "repo:at.typbase.post" })
      .waitFor({ state: "visible", timeout: 30_000 });

    await page.locator(".account-dialog").getByRole("button", { name: "Back" }).click();
    await page
      .locator(".account-dialog")
      .getByRole("button", { name: "Create an account", exact: true })
      .click();
    await page
      .locator(".account-dialog__signup-name", { hasText: "Bluesky" })
      .waitFor({ state: "visible", timeout: 30_000 });
    expect(await page.locator(".account-dialog__signup").count()).toBe(3);

    await page.close();
  });

  it("moves an existing page into a category from its row menu", async () => {
    const page = await createPage();
    await openApp(page);

    const categoryId = await page.evaluate(async () => {
      const store = window.__typbase.store as unknown as {
        addCategory(name: string): Promise<{ id: string }>;
      };

      return (await store.addCategory("Research")).id;
    });

    const id = await createTestPage(page, {
      title: "Categorize me",
      content: "= Categorize me\n",
    });
    await showPage(page, id, "write");

    // The row menu's Category submenu moves the page. The sidebar regroups it.
    const row = page.locator(".sidebar__item", { hasText: "Categorize me" });
    await row.hover();
    await row.locator(".sidebar__row-more").click();
    await page.locator(".menu__item", { hasText: "Set category" }).click();
    await page.locator(".menu__item", { hasText: "Research" }).click();

    const research = page.locator(".sidebar__group").filter({ hasText: "Research" });
    await research
      .locator(".sidebar__row", { hasText: "Categorize me" })
      .waitFor({ timeout: 30_000 });

    const assigned = await page.evaluate((pageId) => {
      const meta = window.__typbase.store.getPage(pageId) as
        | { categoryId?: string | null }
        | undefined;

      return meta?.categoryId ?? null;
    }, id);
    expect(assigned).toBe(categoryId);

    // "No category" puts it back in the uncategorized list, which has no title.
    await row.hover();
    await row.locator(".sidebar__row-more").click();
    await page.locator(".menu__item", { hasText: "Set category" }).click();
    await page.locator(".menu__item", { hasText: "No category" }).click();

    await page
      .locator('.sidebar__list[data-drag-list="general"] .sidebar__row', {
        hasText: "Categorize me",
      })
      .waitFor({ timeout: 30_000 });

    await page.close();
  });

  it("copies a page id from its row menu", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, { title: "Copy me", content: "= Copy me\n" });
    await showPage(page, id, "write");

    // Playwright has no clipboard grant here, so stub the write and read it back.
    await page.evaluate(() => {
      (window as unknown as { copiedId?: string }).copiedId = undefined;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { copiedId?: string }).copiedId = text;
          },
        },
      });
    });

    const row = page.locator(".sidebar__item", { hasText: "Copy me" });
    await row.hover();
    await row.locator(".sidebar__row-more").click();
    await page.locator(".menu__item", { hasText: "Copy note ID" }).click();

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { copiedId?: string }).copiedId ?? ""))
      .toBe(id);
    await page.close();
  });

  it("renders a combined workspace export with page breaks and scale", async () => {
    const page = await createPage();
    await openApp(page);

    const first = await createTestPage(page, {
      title: "Combined one",
      content: "= One\n\nAlpha paragraph.\n\n#rect(width: 2cm, height: 1cm)\n",
    });
    const second = await createTestPage(page, {
      title: "Combined two",
      content: "= Two\n\nBeta paragraph.\n",
    });

    const result = await page.evaluate(
      (ids) =>
        window.__typbase.exportWorkspace(ids, {
          html: false,
          pdf: true,
          svg: true,
          svgMerged: false,
          project: true,
          fonts: false,
          separate: false,
          combined: true,
        }),
      [first, second],
    );

    const byName = new Map(result.files.map((file) => [file.name, file]));
    // The combined render used to fail with "no PDF": a top-level pagebreak
    // landed inside the synth's block wrapper. It now rides a context, and each
    // page is scaled separately so absolute units shrink with the text.
    expect(byName.get("artifacts/combined.pdf")?.size ?? 0).toBeGreaterThan(0);
    expect(byName.has("artifacts/combined-1.svg")).toBe(true);
    expect(byName.has("artifacts/combined-2.svg")).toBe(true);

    const project = byName.get("combined.typ")?.text ?? "";
    expect(project).toContain("#context { pagebreak(weak: true) }");
    expect(project.match(/scale\(50%, reflow: true\)\[/g)).toHaveLength(2);

    // A single page keeps the document-wide rule, after the page geometry so
    // the rule is not a page configuration inside a container.
    const single = await page.evaluate(
      (id) => window.__typbase.exportPage(id, { project: true }),
      first,
    );
    const singleTyp = single.files.find((file) => file.name.endsWith(".typ"))?.text ?? "";
    expect(singleTyp).toContain("#show: doc => scale(50%, reflow: true, doc)");
    expect(singleTyp.indexOf("#set page")).toBeLessThan(singleTyp.indexOf("#show: doc => scale"));

    // A note that sets its own page configuration cannot live inside the scale
    // container, so it falls back to the font-size scale and still renders.
    const configured = await createTestPage(page, {
      title: "Page config",
      content: "#set page(columns: 2)\n\nTwo columns.\n",
    });
    const configuredExport = await page.evaluate(
      (id) => window.__typbase.exportPage(id, { pdf: true, project: true }),
      configured,
    );
    const configuredTyp =
      configuredExport.files.find((file) => file.name.endsWith(".typ"))?.text ?? "";
    expect(configuredTyp).not.toContain("scale(50%");
    await page.close();
  });

  it("toggles focus mode from the keyboard", async () => {
    const page = await createPage();
    await openApp(page);
    await enableAppBar(page);

    await expect(page.locator(".app-bar").count()).resolves.toBe(1);
    await page.keyboard.press("Control+Alt+z");

    await expect(page.locator(".app-bar").count()).resolves.toBe(0);
    await expect(page.locator(".app__zen-exit").count()).resolves.toBe(1);
    await expect
      .poll(() =>
        page
          .locator(".page-view__toolbar")
          .evaluate((element) => getComputedStyle(element).display),
      )
      .toBe("none");

    await page.keyboard.press("Control+Alt+z");
    await expect(page.locator(".app-bar").count()).resolves.toBe(1);
    await expect(page.locator(".app__zen-exit").count()).resolves.toBe(0);
    await page.close();
  });

  it("opens the page outline and jumps to a heading", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Outline",
      content: "= First\n\nText.\n\n== Second *part*\n\nMore.\n",
    });
    await showPage(page, id, "write");

    await page.locator('[aria-label="More actions"]').first().click();
    await page.getByRole("menuitem", { name: "Contents" }).click();
    await page.waitForSelector(".toc__row", { timeout: 30_000 });
    expect(await page.locator(".toc__row-title").allTextContents()).toEqual([
      "First",
      "Second part",
    ]);

    const expected = await page.evaluate(() =>
      window.__typbase.view!.state.doc.toString().indexOf("== Second"),
    );
    await page.locator(".toc__row", { hasText: "Second part" }).click();
    await expect
      .poll(() => page.evaluate(() => window.__typbase.view?.state.selection.main.from ?? -1))
      .toBe(expected);

    // The outline queries the engine with the same FileId the editor passes to
    // resize. A binding that took the id by value moved it, and the next
    // geometry change trapped with "Attempt to use a moved value".
    await page.setViewportSize({ width: 1100, height: 820 });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__typbase.engineStatus())).toBe("ok");
    await page.close();
  });

  it("caps the writing column and can fill the pane instead", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 1500, height: 900 });
    await openApp(page);

    const id = await createTestPage(page, { title: "Measure", content: "A line of prose.\n" });
    await showPage(page, id, "write");

    const inset = () =>
      page
        .locator(".editable-pane .cm-scroller")
        .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft));

    // The default keeps a readable column on a wide window.
    await expect.poll(inset, { timeout: 10_000 }).toBeGreaterThan(0);

    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), contentWidth: "full" },
      });
    });
    await expect.poll(inset, { timeout: 10_000 }).toBe(0);

    // Restore the workspace setting so later tests open a capped column.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), contentWidth: "measure" },
      });
    });
    await expect.poll(inset, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.close();
  });

  it("keeps rendered frame widths stable through a splitter drag", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openApp(page);

    // This test pins the SVG renderer's frame geometry. HTML is the default,
    // and its flow items have no compiled frame width to hold through a drag.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "svg" } });
    });

    const id = await createTestPage(page, {
      title: "Stable widths",
      content: "A line of prose.\n",
    });
    await showPage(page, id, "write");
    await expect
      .poll(() => page.locator(".page-view__title").innerText(), { timeout: 30_000 })
      .toContain("Stable widths");
    await page.waitForSelector(".typst-render", { timeout: 60_000 });
    await page.waitForTimeout(300);

    // A previous test may have left the sidebar collapsed, where there is no
    // handle to drag.
    const expand = page.locator(".app__nav-toggle--desktop");
    if ((await expand.count()) > 0) {
      await expand.click();
      await page.waitForTimeout(300);
    }

    const frame = page.locator(".typst-render").first();
    const width = () =>
      frame.evaluate((element) => getComputedStyle(element).getPropertyValue("--render-w"));
    const svgWidth = () =>
      frame.evaluate((element) => element.querySelector("svg")?.getBoundingClientRect().width ?? 0);
    const before = await width();
    const beforeSvg = await svgWidth();

    const handle = page.locator(".app__resize-handle").first();
    const box = await handle.boundingBox();
    if (!box) throw new Error("the sidebar handle has no box");
    const center = { x: box.x + box.width / 2, y: box.y + 300 };

    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 100, center.y, { steps: 8 });
    // Longer than the plugin's recompile debounce: without the drag guard the
    // frame would reflow here, under the pointer. The SVG itself must keep its
    // compiled width instead of being clamped by the reset's media max-width.
    await page.waitForTimeout(400);
    expect(await width()).toBe(before);
    expect(await svgWidth()).toBeCloseTo(beforeSvg, 0);

    await page.mouse.up();
    await expect.poll(width, { timeout: 30_000 }).not.toBe(before);

    // Put the saved layout back so later tests see the default sidebar.
    await page.mouse.move(center.x + 100, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x, center.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({ editor: { ...store.getSettings().editor, renderer: "html" } });
    });
    await page.close();
  });

  it("keeps a closed aux rail at zero while the sidebar resizes", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    // A previous test may have saved a collapsed or narrow sidebar.
    await page.addInitScript(() => {
      localStorage.removeItem("typbase:navWidth");
      localStorage.removeItem("typbase:sidebarCollapsed");
    });
    await openApp(page);

    const expand = page.locator(".app__nav-toggle--desktop");
    if ((await expand.count()) > 0) {
      await expand.click();
      await page.waitForTimeout(300);
    }

    const nav = page.locator(".app__nav-panel");
    const aux = page.locator(".app__aux-panel").first();
    const navWidth = () => nav.evaluate((element) => element.clientWidth);
    const auxWidth = () => aux.evaluate((element) => element.clientWidth);
    const handle = page.locator(".app__resize-handle").first();

    const dragSidebarTo = async (delta: number, release: boolean) => {
      let box = await handle.boundingBox();
      if (!box && (await expand.count()) > 0) {
        await expand.click();
        await page.waitForTimeout(400);
        box = await handle.boundingBox();
      }
      if (!box) throw new Error("the sidebar handle has no box");
      const x = box.x + box.width / 2;
      const y = box.y + 300;

      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + delta, y, { steps: 12 });
      await page.waitForTimeout(400);
      if (release) await page.mouse.up();
      if (release) await page.waitForTimeout(500);
    };

    // Reka hands the shrinking sidebar's space to its nearest neighbour. The
    // closed left rail used to take it and stay expanded with no content, both
    // while dragging from the maximum width down and after the release.
    await dragSidebarTo(400, true);
    await dragSidebarTo(-210, false);

    expect(await navWidth()).toBeLessThan(320);
    expect(await auxWidth()).toBe(0);

    await page.mouse.up();
    await expect.poll(auxWidth, { timeout: 10_000 }).toBe(0);

    // Dragging all the way left collapses the sidebar. The closed rail must
    // not take the space the sidebar leaves behind.
    await dragSidebarTo(-400, false);
    expect(await navWidth()).toBe(0);
    expect(await auxWidth()).toBe(0);

    await page.mouse.up();
    await expect.poll(auxWidth, { timeout: 10_000 }).toBe(0);

    // The handle is gone with the sidebar. The toolbar button brings it back.
    if (await handle.boundingBox()) await dragSidebarTo(40, true);
    else if ((await expand.count()) > 0) await expand.click();
    await page.close();
  });

  it("keeps the aux rail readable while it opens and closes", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openApp(page);

    const openLinks = async () => {
      await page.locator('[aria-label="More actions"]').first().click();
      await page.getByRole("menuitem", { name: "Links" }).click();
      await page.locator(".links").waitFor({ timeout: 30_000 });
    };

    await openLinks();
    await page.waitForSelector(".links__row", { timeout: 30_000 });

    const body = page.locator(".app__aux-panel--right .app__aux-panel-body");
    const width = () =>
      body.evaluate((element) => Math.round(element.getBoundingClientRect().width));
    const settled = await width();
    expect(settled).toBeGreaterThan(300);

    const row = page.locator(".links__row").first();
    const rowHeight = () =>
      row.evaluate((element) => Math.round(element.getBoundingClientRect().height));
    const height = await rowHeight();

    // The aside narrows first. Below the rail minimum the contents keep a
    // readable width, so the text does not wrap one word per line.
    await page.getByRole("button", { name: "Collapse panel" }).click();
    await page.waitForTimeout(60);
    expect(await width()).toBeGreaterThanOrEqual(320);
    expect(await rowHeight()).toBe(height);
    await page.waitForTimeout(500);
    expect(await page.locator(".links").count()).toBe(0);

    await openLinks();
    await page.waitForTimeout(300);
    expect(await width()).toBe(settled);

    await page.getByRole("button", { name: "Collapse panel" }).click();
    await page.waitForTimeout(300);
    await page.close();
  });

  it("supports vim modes, pending keys, and yank highlights", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, { title: "Vim", content: "start\nsecond\n" });
    await showPage(page, id, "write");

    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: true },
      });
    });
    await page.waitForTimeout(300);

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      view.dispatch({ selection: { anchor: 0 } });
      view.focus();
    });

    // Start in vim normal mode, then insert at the line start.
    await page.keyboard.press("Escape");
    await expect
      .poll(() => page.locator(".editable-pane__status").textContent())
      .toContain("NORMAL");
    await page.keyboard.press("i");
    await expect
      .poll(() => page.locator(".editable-pane__status").textContent())
      .toContain("INSERT");
    await page.keyboard.type("vim ");
    // One Escape closes completion and leaves insert mode.
    await page.keyboard.press("Escape");

    const text = await page.evaluate(() => window.__typbase.view?.state.doc.toString() ?? "");
    expect(text.startsWith("vim start")).toBe(true);

    // Back in normal mode: the mode line names the active mode and shows the
    // cursor position. The block cursor uses the workspace accent.
    await expect
      .poll(() => page.locator(".editable-pane__status").textContent())
      .toContain("NORMAL");
    await expect
      .poll(() => page.locator(".editable-pane__vim-position").textContent())
      .toMatch(/Ln 1, Col \d+/);

    await page.waitForSelector(".cm-fat-cursor", { timeout: 10_000 });
    const cursorColors = await page.evaluate(() => {
      const cursor = document.querySelector<HTMLElement>(".cm-fat-cursor");
      if (!cursor) return null;

      const probe = document.createElement("span");
      probe.style.background = "var(--color-accent)";
      document.body.appendChild(probe);
      const accent = getComputedStyle(probe).backgroundColor;
      probe.remove();

      return { cursor: getComputedStyle(cursor).backgroundColor, accent };
    });
    expect(cursorColors?.cursor).toBe(cursorColors?.accent);

    // Pending register and yank keys stay in the key buffer.
    await page.keyboard.press('"');
    await page.keyboard.press("a");
    await expect.poll(() => page.locator(".editable-pane__vim-keys").textContent()).toBe('"a');
    await page.keyboard.press("Escape");

    // Pending y draws the full-height block cursor over the character.
    await page.keyboard.press("y");
    const cursorHeights = await page.evaluate(() => {
      const cursor = document.querySelector<HTMLElement>(".cm-fat-cursor");
      const line = document.querySelector<HTMLElement>(".cm-line");
      return cursor && line
        ? {
            cursor: cursor.getBoundingClientRect().height,
            line: line.getBoundingClientRect().height,
          }
        : null;
    });
    expect(cursorHeights).not.toBeNull();
    expect(cursorHeights!.cursor).toBeGreaterThan(cursorHeights!.line * 0.8);

    // Finishing the yank flashes the yanked line, then clears the highlight.
    await page.keyboard.press("y");
    await page.waitForSelector(".cm-vim-yanked-line", { timeout: 10_000 });
    expect(await page.locator(".cm-vim-yanked-line").allTextContents()).toEqual(["vim start"]);
    const messageColors = await page.evaluate(() => {
      const message = document.querySelector<HTMLElement>(".cm-vim-message");
      if (!message) return null;

      const probe = document.createElement("span");
      probe.style.color = "var(--color-text-secondary)";
      document.body.appendChild(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();

      return { actual: getComputedStyle(message).color, expected };
    });
    expect(messageColors?.actual).toBe(messageColors?.expected);
    await expect
      .poll(() => page.locator(".cm-vim-yanked-line").count(), { timeout: 2_000 })
      .toBe(0);

    // Normal-mode Tab belongs to vim, not the editor's indent shortcut.
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => window.__typbase.view?.state.doc.toString() ?? "")).toBe(text);

    // Backspace moves left and Ctrl+F does not open page find in normal mode.
    await page.keyboard.press("l");
    await page.keyboard.press("Backspace");
    expect(await page.evaluate(() => window.__typbase.view?.state.doc.toString() ?? "")).toBe(text);
    await page.keyboard.press("Control+f");
    await page.waitForTimeout(100);
    expect(await page.locator(".page-find").count()).toBe(0);

    // Restore the workspace setting so later tests use the normal keymap.
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: false },
      });
    });
    await page.close();
  });

  it("moves wrapped display lines with arrows in vim normal mode", async () => {
    const page = await createPage();
    await page.setViewportSize({ width: 700, height: 800 });
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Vim wrap",
      content:
        "This is a very long first line that should wrap across several visual rows in the editor column so arrow keys can move through them.\nSecond line.\n",
    });
    await showPage(page, id, "source");
    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: true },
      });
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const view = window.__typbase.view!;
      view.focus();
      view.dispatch({ selection: { anchor: 0 } });
    });

    await page.keyboard.press("ArrowDown");
    const wrapped = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const head = view.state.selection.main.head;
      return { head, line: view.state.doc.lineAt(head).number };
    });
    expect(wrapped.line).toBe(1);
    expect(wrapped.head).toBeGreaterThan(0);

    await page.keyboard.press("ArrowUp");
    expect(await page.evaluate(() => window.__typbase.view!.state.selection.main.head)).toBe(0);

    await page.keyboard.press("j");
    expect(
      await page.evaluate(() => {
        const view = window.__typbase.view!;
        return view.state.doc.lineAt(view.state.selection.main.head).number;
      }),
    ).toBe(2);

    await page.evaluate(() => {
      const store = window.__typbase.store;
      store.updateSettings({
        editor: { ...(store.getSettings().editor ?? {}), vim: false },
      });
    });
    await page.close();
  });

  it("lists keyboard shortcuts from the registry", async () => {
    const page = await createPage();
    await openApp(page);

    // Focus the shell, not the editor, so `?` is not typed into the note.
    await page.locator(".app").click({ position: { x: 4, y: 4 } });
    await page.keyboard.type("?");

    await page.waitForSelector(".shortcuts-dialog", { timeout: 10_000 });
    await expect
      .poll(() => page.locator(".shortcuts__row", { hasText: "Save the page" }).count())
      .toBe(1);
    await expect
      .poll(() => page.locator(".shortcuts__row", { hasText: "Show this list" }).count())
      .toBe(1);
    await expect
      .poll(() => page.locator(".shortcuts__row", { hasText: "Workspace settings" }).count())
      .toBe(1);
    expect(await page.locator(".shortcuts__key", { hasText: /^Ctrl\+S$/ }).count()).toBe(1);

    await page.locator(".shortcuts__close").click();
    await expect.poll(() => page.locator(".shortcuts-dialog").count()).toBe(0);
    await page.close();
  });

  it("opens settings and page panels from their shortcuts", async () => {
    const page = await createPage();
    await openApp(page);

    await page.keyboard.press("Control+,");
    await page.waitForSelector(".settings", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(".settings").count()).toBe(0);

    const id = await createTestPage(page, {
      title: "Shortcut panels",
      content: "= One\n\nBody.\n\n== Two\n",
    });
    await showPage(page, id, "write");

    const tocBefore = await page.locator(".toc").count();
    await page.keyboard.press("Control+Alt+O");
    await expect.poll(() => page.locator(".toc").count()).not.toBe(tocBefore);

    const linksBefore = await page.locator(".links").count();
    await page.keyboard.press("Control+Alt+L");
    await expect.poll(() => page.locator(".links").count()).not.toBe(linksBefore);
    await page.close();
  });

  it("uses the code font for all text in source and split editors", async () => {
    const page = await createPage();
    await openApp(page);

    const previous = await page.evaluate(() => {
      const settings = window.__typbase.store.getSettings();
      const editor = settings.editor ?? {};

      return {
        font: settings.font,
        codeFont: settings.codeFont ?? null,
        editor,
      };
    });

    const id = await createTestPage(page, {
      title: "Source fonts",
      content:
        "// note\n\n= Math\n\nInline $x + 1$ here.\n\n$ y = 2 $\n\n```typ\n#let x = 1\n```\n",
    });
    await showPage(page, id, "source");

    await page.evaluate(() => {
      window.__typbase.store.updateSettings({ font: "Arial", codeFont: "Courier New" });
    });

    await page.waitForSelector(".typ-equation", { timeout: 60_000 });
    await expect.poll(() => page.locator(".typ-raw").count()).toBeGreaterThan(0);

    const fonts = await page.evaluate(() => {
      const fontOf = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector);

        return element ? getComputedStyle(element).fontFamily : null;
      };

      return {
        line: fontOf(".cm-line"),
        comment: fontOf(".typ-comment"),
        equation: fontOf(".typ-equation"),
        raw: fontOf(".typ-raw"),
        mono: getComputedStyle(document.documentElement).getPropertyValue("--font-mono"),
      };
    });

    expect(fonts.line).toContain("Courier New");
    expect(fonts.line).not.toContain("Arial");
    expect(fonts.comment).toContain("Courier New");
    expect(fonts.equation).toContain("Courier New");
    expect(fonts.raw).toContain("Courier New");
    expect(fonts.mono).toContain("Courier New");

    await showPage(page, id, "split");
    await page.waitForTimeout(300);
    const splitLine = await page.evaluate(() => {
      const line = document.querySelector<HTMLElement>(".page-view .cm-line");
      return line ? getComputedStyle(line).fontFamily : null;
    });
    expect(splitLine).toContain("Courier New");

    await showPage(page, id, "write");
    await page.waitForTimeout(300);
    const writeComment = await page.evaluate(() => {
      const comment = document.querySelector<HTMLElement>(".page-view .typ-comment");
      return comment ? getComputedStyle(comment).fontFamily : null;
    });
    expect(writeComment).toContain("Courier New");

    await page.evaluate((restore) => {
      window.__typbase.store.updateSettings(restore);
    }, previous);
    await page.close();
  });

  it("opens the storage browser from the keyboard", async () => {
    const page = await createPage();
    await openApp(page);

    await page.keyboard.press("Control+Shift+E");
    await page.waitForSelector(".files-view .explorer", { timeout: 30_000 });

    // The Workspaces accordion opens a row to its page list, then closes it.
    await page.locator(".explorer__tab", { hasText: "Workspaces" }).click();
    const workspaceRow = page.locator(".explorer__workspace .ui-accordion__trigger").first();
    await workspaceRow.click();
    await expect.poll(() => page.locator(".explorer__page").count()).toBeGreaterThan(0);
    await expect.poll(() => workspaceRow.getAttribute("aria-expanded")).toBe("true");
    await workspaceRow.click();
    await expect.poll(() => workspaceRow.getAttribute("aria-expanded")).toBe("false");

    await page.locator(".explorer__tab", { hasText: "Files" }).click();
    await page.waitForSelector(".explorer__node", { timeout: 30_000 });

    // A folder expands from its name, opens its children, and reports a total
    // size once the recursive walk finishes.
    const folder = page.locator(".explorer__node-name--toggle").first();
    const before = await page.locator(".explorer__node").count();
    await folder.click();
    await expect.poll(() => page.locator(".explorer__node").count()).toBeGreaterThan(before);
    await expect.poll(() => folder.getAttribute("aria-expanded")).toBe("true");
    await expect.poll(() => page.locator(".explorer__guide").count()).toBeGreaterThan(0);
    await expect
      .poll(() => page.locator(".explorer__node-meta", { hasText: "folder ·" }).count())
      .toBeGreaterThan(0);

    await page.locator(".files-view__actions button").click();
    await expect(page.locator(".files-view").count()).resolves.toBe(0);
    await page.close();
  });

  /**
   * Presses a row, drags to `ratio` of the way down the target row, and waits
   * for the gap the drop will land in. A ratio under a half puts the row above
   * the target's midpoint, so the row lands in front of it. `onHeld` runs while
   * the pointer is still down.
   */
  async function dragTo(
    page: NuxtPage,
    source: ReturnType<NuxtPage["locator"]>,
    target: ReturnType<NuxtPage["locator"]>,
    ratio: number,
    gap: string,
    onHeld?: () => Promise<void>,
  ): Promise<void> {
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    if (!from || !to) throw new Error("drag target has no box");

    await page.mouse.move(from.x + 24, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 24, to.y + to.height * ratio, { steps: 10 });
    await page.locator(gap).waitFor({ timeout: 10_000 });
    await onHeld?.();
    await page.mouse.up();
    await page.waitForTimeout(400);
  }

  it("reorders sidebar pages by dragging them into the open gap", async () => {
    const page = await createPage();
    await openApp(page);

    await createTestPage(page, { title: "Alpha", content: "= Alpha\n" });
    await createTestPage(page, { title: "Bravo", content: "= Bravo\n" });
    await createTestPage(page, { title: "Charlie", content: "= Charlie\n" });
    await page.waitForTimeout(400);

    const rows = page.locator('.sidebar__list[data-drag-list="general"] .sidebar__item');
    const labels = page.locator('.sidebar__list[data-drag-list="general"] .sidebar__row-label');
    const before = await labels.allInnerTexts();
    expect(before.length).toBeGreaterThan(2);

    // The last row lands in the gap the drag opens above the first one. The dragged
    // row leaves the flow, so the list keeps the height it had at rest.
    const listHeight = () =>
      page.evaluate(() => {
        const list = document.querySelector('.sidebar__list[data-drag-list="general"]');

        return list ? Math.round(list.getBoundingClientRect().height) : 0;
      });
    const resting = await listHeight();
    await dragTo(page, rows.last(), rows.first(), 0.1, ".sidebar__placeholder", async () => {
      expect(await listHeight()).toBe(resting);
    });

    const expected = [before.at(-1)!, ...before.slice(0, -1)];
    expect(await labels.allInnerTexts()).toEqual(expected);
    expect(
      await page.evaluate(() => window.__typbase.store.listPages().map((meta) => meta.title)),
    ).toEqual(expected);
    // The gap is gone once the order is committed.
    await expect(page.locator(".sidebar__placeholder").count()).resolves.toBe(0);

    // And a drag to the bottom of the group moves it back down.
    await dragTo(page, rows.first(), rows.last(), 0.9, ".sidebar__placeholder");
    expect(await labels.allInnerTexts()).toEqual(before);

    await page.close();
  });

  it("reorders sidebar categories by their group title", async () => {
    const page = await createPage();
    await openApp(page);

    await page.evaluate(async () => {
      const store = window.__typbase.store;
      await store.addCategory("One");
      await store.addCategory("Two");
      await store.addCategory("Three");
    });
    await page.waitForTimeout(400);

    const titles = page.locator(".sidebar__group[data-drag-group] .sidebar__group-title");
    expect(await titles.count()).toBe(3);

    await dragTo(page, titles.nth(2), titles.nth(0), 0.1, ".sidebar__placeholder");

    expect(
      await page.evaluate(() => window.__typbase.store.listCategories().map((entry) => entry.name)),
    ).toEqual(["Three", "One", "Two"]);

    await page.close();
  });

  it("reorders workspaces in the switcher", async () => {
    const page = await createPage();
    await openApp(page);

    await page.locator(".sidebar__workspace").click();
    await page.locator(".ws-menu__add").click();
    await page.locator(".dialog input").first().fill("Second");
    await page.locator('.dialog button[type="submit"]').click();
    await page.waitForTimeout(2500);

    await page.locator(".sidebar__workspace").click();
    await page.locator(".ws-menu").waitFor({ timeout: 30_000 });
    const names = page.locator(".ws-menu .ws-row__name");
    const before = await names.allInnerTexts();
    expect(before).toHaveLength(2);

    await dragTo(
      page,
      page.locator(".ws-menu [data-drag-workspace]").first(),
      page.locator(".ws-menu [data-drag-workspace]").last(),
      0.9,
      ".ws-menu .ws-gap",
    );

    // The drop is swallowed with its click, so the menu is still open.
    expect(await names.allInnerTexts()).toEqual([before[1], before[0]]);

    await page.close();
  });

  it("shows the app bar by default and remembers when it is turned off", async () => {
    const page = await createPage();
    await openApp(page);

    expect(await page.locator(".app-bar").count()).toBe(1);

    await disableAppBar(page);
    expect(await page.locator(".app-bar").count()).toBe(0);

    // The choice is device-local, so it outlives the document.
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".cm-editor", { timeout: 120_000 });
    expect(await page.locator(".app-bar").count()).toBe(0);

    await enableAppBar(page);
    await page.waitForSelector(".app-bar", { timeout: 30_000 });

    await page.close();
  });

  it("runs the app bar's file menu and switches menus from a trigger", async () => {
    const page = await createPage();
    await openApp(page);
    await enableAppBar(page);

    // Back has nowhere to go on the entry the app booted with.
    const [back, forward] = [0, 1].map((slot) => page.locator(".app-bar .app-bar__nav").nth(slot));
    expect(await back.isDisabled()).toBe(true);
    expect(await forward.isDisabled()).toBe(true);

    await page.locator(".menubar__trigger", { hasText: "File" }).click();
    await page.waitForSelector(".menubar__content", { timeout: 30_000 });
    // Named rather than counted: the menu grows, and a count would only say
    // that it changed.
    for (const label of ["New page", "Today", "Export workspace"]) {
      await expect(
        page.locator(".menubar__content .menu__item", { hasText: label }).count(),
      ).resolves.toBe(1);
    }

    await page.locator(".menubar__trigger", { hasText: "Workspace" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".menubar__content").length === 1,
      null,
      { timeout: 30_000 },
    );
    for (const label of [
      "Backlink graph",
      "Workspace settings",
      "Website",
      "Storage explorer",
      "Packages",
    ]) {
      await expect(
        page.locator(".menubar__content .menu__item", { hasText: label }).count(),
      ).resolves.toBe(1);
    }

    // A trigger click switches menus instead of closing the bar, and the menu it
    // left is gone.
    await page.locator(".menubar__trigger", { hasText: "View" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".menubar__content").length === 1,
      null,
      { timeout: 30_000 },
    );
    expect(
      await page.locator(".menubar__content .menu__item", { hasText: "Hide sidebar" }).count(),
    ).toBe(1);

    // Arrow keys move between open menus in both directions. The left one
    // used to close the bar instead of opening the previous menu.
    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(
      () =>
        document.querySelector(".menubar__content")?.textContent?.includes("Workspace settings"),
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      () => document.querySelector(".menubar__content")?.textContent?.includes("Hide sidebar"),
      null,
      { timeout: 30_000 },
    );

    const panelWidth = () =>
      page.evaluate(() => {
        return document.querySelector(".app__nav-panel")?.clientWidth ?? -1;
      });
    const expanded = await panelWidth();
    expect(expanded).toBeGreaterThan(0);

    await page.locator(".menubar__content .menu__item").first().click();
    await page.waitForFunction(
      () => {
        const panel = document.querySelector(".app__nav-panel");

        return panel !== null && panel.clientWidth === 0;
      },
      null,
      { timeout: 30_000 },
    );

    // The view menu now names the other direction, which brings it back.
    await page.locator(".menubar__trigger", { hasText: "View" }).click();
    await page.waitForSelector(".menubar__content", { timeout: 30_000 });
    expect(
      await page.locator(".menubar__content .menu__item", { hasText: "Show sidebar" }).count(),
    ).toBe(1);
    await page.locator(".menubar__content .menu__item").first().click();
    await page.waitForFunction(
      () => (document.querySelector(".app__nav-panel")?.clientWidth ?? 0) > 0,
      null,
      { timeout: 30_000 },
    );
    // Reka restores the size the panel had before it collapsed. The collapse
    // transition runs first, so poll instead of measuring mid-animation.
    await expect
      .poll(async () => Math.abs((await panelWidth()) - expanded), { timeout: 5_000 })
      .toBeLessThanOrEqual(2);
    // Let the splitter animation finish before the next click lands.
    await page.waitForTimeout(500);

    // The File menu's dialogs open from items, which close the menu to do it.
    await page.locator(".menubar__trigger", { hasText: "File" }).click();
    await page.waitForSelector(".menubar__content .menu__item", { timeout: 30_000 });
    await page.locator(".menubar__content .menu__item", { hasText: "New page" }).click();
    await page.waitForSelector(".dialog", { timeout: 30_000 });
    // The dropdown animates out, so wait for it to go rather than sampling.
    await page.waitForSelector(".menubar__content", { state: "detached", timeout: 30_000 });

    // Back closes the dialog it opened.
    await page.evaluate(() => window.history.back());
    await page.waitForSelector(".dialog", { state: "detached", timeout: 30_000 });

    // And the menu, without navigating away.
    await page.locator(".menubar__trigger", { hasText: "File" }).click();
    await page.waitForSelector(".menubar__content", { timeout: 30_000 });
    await page.evaluate(() => window.history.back());
    await page.waitForSelector(".menubar__content", { state: "detached", timeout: 30_000 });
    expect(new URL(page.url()).pathname).toMatch(/^\/w\/[^/]+$/);

    await page.close();
  });

  it("navigates pages with the app bar's back and forward buttons", async () => {
    const page = await createPage();
    await openApp(page);
    await enableAppBar(page);

    const firstId = await createTestPage(page, { title: "Nav first", content: "= First\n" });
    const secondId = await createTestPage(page, { title: "Nav second", content: "= Second\n" });
    await showPage(page, firstId, "write");

    const [back, forward] = [0, 1].map((slot) => page.locator(".app-bar .app-bar__nav").nth(slot));
    expect(await back.isDisabled()).toBe(false);

    await page.evaluate((id) => window.__typbase.openPage(id), secondId);
    await page.waitForFunction((id) => window.__typbase.pageId === id, secondId, {
      timeout: 30_000,
    });

    await back.click();
    await page.waitForFunction((id) => window.__typbase.pageId === id, firstId, {
      timeout: 30_000,
    });
    expect(await forward.isDisabled()).toBe(false);

    await forward.click();
    await page.waitForFunction((id) => window.__typbase.pageId === id, secondId, {
      timeout: 30_000,
    });
    expect(await back.isDisabled()).toBe(false);

    await page.close();
  });

  it("offers a way out of a workspace with no pages", async () => {
    const page = await createPage();
    await openApp(page);

    await createTestPage(page, { title: "Last one", content: "= Last one\n" });

    // Every page goes, including the seeded home page: the shell used to open
    // that dead id and show "no page" where the empty pane belongs.
    const emptied = await page.evaluate(async () => {
      const store = window.__typbase.store;
      for (const meta of store.listPages()) await store.deletePage(meta.id);

      return store.listPages().length;
    });
    expect(emptied).toBe(0);

    await page.waitForSelector(".app__empty", { timeout: 30_000 });
    expect(await page.locator(".app__empty-title").innerText()).toBe("No pages yet");
    expect(await page.locator(".cm-editor").count()).toBe(0);
    // The home page id is cleared with the page.
    expect(
      await page.evaluate(() => window.__typbase.store.getSettings().homePageId ?? null),
    ).toBeNull();

    // Today's note is the other way in: it creates the page on first tap.
    await page.locator(".app__empty-actions .button", { hasText: "Today's note" }).click();
    await page.waitForSelector(".cm-editor", { timeout: 60_000 });
    const dailyPath = await page.evaluate(() => {
      const id = window.__typbase.pageId;

      return id ? window.__typbase.store.getPage(id)?.path : null;
    });
    expect(dailyPath).toMatch(/^daily\/\d{4}-\d{2}-\d{2}\.typ$/);
    // That daily note is the page later tests find, so the workspace is not left
    // empty for them.

    await page.close();
  });

  it("renames a page and moves its file unless the rename opts out", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Rename source",
      content: "= Rename source\n",
    });
    await showPage(page, id, "write");

    const row = page.locator(".sidebar__item", { hasText: "Rename source" });
    await row.hover();
    await row.locator(".sidebar__row-more").click();
    await page.locator(".menu__item", { hasText: "Rename" }).click();

    // The file follows the title while its path is the one the title derived,
    // and the dialog says which way before anything moves.
    const title = page.locator(".dialog input").first();
    await title.fill("Rename target");
    const hint = page.locator(".dialog .dialog__hint");
    await hint.waitFor({ timeout: 30_000 });
    expect(await hint.innerText()).toContain("pages/rename-source.typ");
    expect(await hint.innerText()).toContain("pages/rename-target.typ");

    await page.locator('.dialog button[type="submit"]').click();
    await page.waitForFunction(
      (pageId) => window.__typbase.store.getPage(pageId)?.path === "pages/rename-target.typ",
      id,
      { timeout: 30_000 },
    );

    // The page is still the open document, and it still compiles.
    expect(await page.evaluate(() => window.__typbase.pageId)).toBe(id);
    await page.waitForSelector(".cm-editor", { timeout: 60_000 });
    await page.locator(".cm-content").click();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__typbase.engineStatus())).toBe("ok");

    // Opting out keeps the file name, which is what a git-tracked workspace wants.
    const renamed = page.locator(".sidebar__item", { hasText: "Rename target" });
    await renamed.hover();
    await renamed.locator(".sidebar__row-more").click();
    await page.locator(".menu__item", { hasText: "Rename" }).click();
    await page.locator(".dialog input").first().fill("Rename kept");
    await page.locator(".dialog .dialog__hint").waitFor({ timeout: 30_000 });
    await page.locator(".ui-switch", { hasText: "Rename the file too" }).locator("button").click();
    await page.locator('.dialog button[type="submit"]').click();

    await page.waitForFunction(
      (pageId) => window.__typbase.store.getPage(pageId)?.title === "Rename kept",
      id,
      { timeout: 30_000 },
    );
    expect(await page.evaluate((pageId) => window.__typbase.store.getPage(pageId)?.path, id)).toBe(
      "pages/rename-target.typ",
    );

    await page.close();
  });

  it("opens local definitions and highlights references", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Definitions",
      content: "#let alpha = 1\n\n#let beta = alpha + 1\n\nValue: #alpha\n",
    });
    await showPage(page, id, "source");
    await page.waitForTimeout(1500);

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("alpha + 1");
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });

    // F12 selects the definition's raw range.
    await page.keyboard.press("F12");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const selection = window.__typbase.view!.state.selection.main;

          return { from: selection.from, to: selection.to };
        }),
      )
      .toEqual({ from: 5, to: 10 });

    // Shift+F12 marks every reference and opens the references menu.
    await page.keyboard.press("Shift+F12");
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(3);
    await expect
      .poll(() => page.locator(".references-menu__title").innerText())
      .toContain("3 references");
    await expect.poll(() => page.locator(".references-menu__item").count()).toBe(3);
    await expectPopupNearCursor(page, ".references-menu");
    expect(
      await page.evaluate(() => {
        const popup = document.querySelector(".references-menu")?.closest(".ui-cursor-popup");
        return popup ? Number(getComputedStyle(popup).zIndex) : 0;
      }),
    ).toBeGreaterThan(100);

    // Moving the caret does not drag the anchored popup along.
    const anchored = await page.evaluate(() => {
      const popup = document.querySelector(".references-menu")!.closest(".ui-cursor-popup")!;
      const rect = popup.getBoundingClientRect();
      const view = window.__typbase.view!;
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });

      return { left: rect.left, top: rect.top };
    });
    await page.waitForTimeout(150);
    expect(
      await page.evaluate(() => {
        const popup = document.querySelector(".references-menu")!.closest(".ui-cursor-popup")!;
        const rect = popup.getBoundingClientRect();

        return { left: rect.left, top: rect.top };
      }),
    ).toEqual(anchored);

    // The menu has an explicit dismiss button.
    await page.locator(".references-menu__close").click();
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(0);
    await expect.poll(() => page.locator(".references-menu").count()).toBe(0);

    // Escape clears references too.
    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("alpha + 1");
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });
    await page.keyboard.press("Shift+F12");
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(3);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(0);

    // Mod+click opens the same definition from a reference.
    const target = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("alpha + 1");
      view.dispatch({ selection: { anchor: 0 } });
      const rect = view.coordsAtPos(start + 1);
      if (!rect) throw new Error("caret has no rect");

      return { x: rect.left + 2, y: (rect.top + rect.bottom) / 2 };
    });
    await page.keyboard.down("Control");
    await page.mouse.move(target.x, target.y);
    await page.mouse.click(target.x, target.y);
    await page.keyboard.up("Control");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const selection = window.__typbase.view!.state.selection.main;

          return { from: selection.from, to: selection.to };
        }),
      )
      .toEqual({ from: 5, to: 10 });

    // Mod+click on the definition itself finds its references.
    const declaration = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const rect = view.coordsAtPos(6);
      if (!rect) throw new Error("declaration has no rect");

      return { x: rect.left + 2, y: (rect.top + rect.bottom) / 2 };
    });
    await page.keyboard.down("Control");
    await page.mouse.move(declaration.x, declaration.y);
    await page.mouse.click(declaration.x, declaration.y);
    await page.keyboard.up("Control");
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(3);
    await expect
      .poll(() => page.locator(".references-menu__title").innerText())
      .toContain("3 references");

    await page.close();
  });

  it("renames a local symbol from F2 with validation and atomic undo", async () => {
    const page = await createPage();
    await openApp(page);

    const content = '#let alpha = 1\n\nValue: #alpha\n\n#text("x")\n';
    const id = await createTestPage(page, { title: "Rename", content });
    await showPage(page, id, "source");
    await page.waitForTimeout(1500);

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("Value: #alpha") + "Value: #".length;
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });

    // Opening rename dismisses the references popup and its highlights.
    await page.keyboard.press("Shift+F12");
    await expect.poll(() => page.locator(".references-menu").count()).toBe(1);
    await page.keyboard.press("F2");
    await page.waitForSelector(".rename-symbol-popup", { timeout: 30_000 });
    await expect.poll(() => page.locator(".references-menu").count()).toBe(0);
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(0);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rename-symbol-popup", { state: "detached", timeout: 30_000 });

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("Value: #alpha") + "Value: #".length;
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });

    await page.keyboard.press("F2");
    await page.waitForSelector(".rename-symbol-popup", { timeout: 30_000 });
    const input = page.locator(".rename-symbol-popup input");
    await expect.poll(() => input.inputValue()).toBe("alpha");
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.matches(".rename-symbol-popup input")),
      )
      .toBe(true);
    expect(
      await input.evaluate((el) => {
        const field = el as HTMLInputElement;

        return [field.selectionStart, field.selectionEnd];
      }),
    ).toEqual([0, 5]);
    await expectPopupNearCursor(page, ".rename-symbol-popup");

    // Invalid identifiers are rejected before the rename runs.
    await input.fill("1bad");
    await expect
      .poll(() => page.locator(".rename-symbol-popup__error").innerText())
      .toContain("valid Typst identifier");
    expect(await page.locator(".rename-symbol-popup button[type=submit]").isDisabled()).toBe(true);

    await input.fill("beta");
    await expect.poll(() => page.locator(".rename-symbol-popup__error").count()).toBe(0);
    await page.locator(".rename-symbol-popup button[type=submit]").click();
    await page.waitForSelector(".rename-symbol-popup", { state: "detached", timeout: 30_000 });

    const renamed = content.replaceAll("alpha", "beta");
    await expect
      .poll(() => page.evaluate(() => window.__typbase.view!.state.doc.toString()))
      .toBe(renamed);

    // One undo reverts the declaration and the reference together.
    await page.evaluate(() => window.__typbase.view!.focus());
    await page.keyboard.press("Control+z");
    await expect
      .poll(() => page.evaluate(() => window.__typbase.view!.state.doc.toString()))
      .toBe(content);

    // Escape cancels a rename prompt.
    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("Value: #alpha") + "Value: #".length;
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });
    await page.keyboard.press("F2");
    await page.waitForSelector(".rename-symbol-popup", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rename-symbol-popup", { state: "detached", timeout: 30_000 });
    expect(await page.evaluate(() => window.__typbase.view!.state.doc.toString())).toBe(content);

    // Built-ins are not renameable and open nothing.
    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("#text(") + 2;
      view.focus();
      view.dispatch({ selection: { anchor: start } });
    });
    await page.keyboard.press("F2");
    await page.waitForTimeout(500);
    expect(await page.locator(".rename-symbol-popup").count()).toBe(0);

    await page.close();
  });

  it("leaves generated library definitions non-navigable", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Library definitions",
      content: '#let result = typbase.query("config")\n\n#result\n',
    });
    await showPage(page, id, "source");
    await page.waitForTimeout(1500);
    const expected = await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("query(");
      view.focus();
      view.dispatch({ selection: { anchor: start + 2 } });

      return start + 2;
    });

    await page.keyboard.press("F12");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__typbase.view!.state.selection.main.head)).toBe(
      expected,
    );
    expect(await page.locator(".ui-toast").count()).toBe(0);
    expect(await page.locator(".references-menu").count()).toBe(0);

    await page.close();
  });

  it("reveals rendered blocks that contain references", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Rendered references",
      content: "#let alpha = 1\n\nParagraph with #alpha inside.\n\nSecond paragraph.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start = view.state.doc.toString().indexOf("alpha = 1");
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });
    await page.keyboard.press("Shift+F12");
    await expect.poll(() => page.locator(".cm-typst-reference").count()).toBe(2);

    // F2 reaches the rename prompt in rendered mode too.
    await page.keyboard.press("F2");
    await page.waitForSelector(".rename-symbol-popup", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rename-symbol-popup", { state: "detached", timeout: 30_000 });

    await page.close();
  });

  it("keeps a rendered block revealed while renaming inside it", async () => {
    const page = await createPage();
    await openApp(page);

    const id = await createTestPage(page, {
      title: "Rename rendered block",
      content: "#let alpha = 1\n\nParagraph with #alpha inside.\n\nSecond paragraph.\n",
    });
    await showPage(page, id, "write");
    await page.waitForFunction(() => document.querySelectorAll(".typst-render").length >= 1, null, {
      timeout: 60_000,
    });

    await page.evaluate(() => {
      const view = window.__typbase.view!;
      const start =
        view.state.doc.toString().indexOf("Paragraph with #alpha") + "Paragraph with #".length;
      view.focus();
      view.dispatch({ selection: { anchor: start + 1 } });
    });

    const sourceLineVisible = () =>
      page.evaluate(() =>
        [...document.querySelectorAll(".cm-line")].some((line) =>
          line.textContent?.includes("Paragraph with #alpha inside."),
        ),
      );

    await expect.poll(sourceLineVisible).toBe(true);
    await page.keyboard.press("F2");
    await page.waitForSelector(".rename-symbol-popup", { timeout: 30_000 });
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.matches(".rename-symbol-popup input")),
      )
      .toBe(true);

    // The prompt took focus, but the target block must stay in source mode.
    await page.waitForTimeout(200);
    expect(await sourceLineVisible()).toBe(true);

    await page.keyboard.press("Escape");
    await page.waitForSelector(".rename-symbol-popup", { state: "detached", timeout: 30_000 });
    await page.close();
  });

  it("boots the shell offline once the worker has cached it", async () => {
    const page = await createPage();
    await openApp(page);

    // The app registers the worker in production only, but the suite registers it
    // directly so the offline path runs against the dev server too.
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });

    // Reload so the page is controlled and the runtime cache fills.
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
      timeout: 60_000,
    });
    await page.waitForSelector(".cm-editor", { timeout: 180_000 });
    await page.waitForTimeout(3000);

    // Drop the HTTP cache so only the worker's cache can answer offline.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.clearBrowserCache");

    await page.context().setOffline(true);
    try {
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector(".sidebar", { timeout: 120_000 });
      await page.waitForSelector(".cm-editor", { timeout: 180_000 });
    } finally {
      await page.context().setOffline(false);
    }

    await page.close();
  });
});
