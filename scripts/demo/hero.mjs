import { execFile } from "node:child_process";
import { stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";

import {
  GIF_FILTER,
  IMAGES,
  SHOT_SETTINGS,
  VIDEOS,
  VIEWPORT,
  acceptCompletion,
  applySettings,
  boot,
  moveCursor,
  clickWithCursor,
  ensureDirs,
  installChromePreferences,
  installCursor,
  preloadPages,
  seedBeforeBoot,
  show,
} from "./app.mjs";

/**
 * Records the hero video: one unbroken walk through editing, math, wikilink
 * completion, a notebook page, backlinks, and the graph. Playwright records
 * the whole page session including the seed and boot. ffmpeg trims from the
 * first staged frame using the wall clock captured when the page was created.
 *
 *   pnpm dev
 *   node scripts/demo/hero.mjs
 *
 * Output: docs/video/hero.mp4, docs/images/hero.gif, and
 * docs/images/hero-poster.png.
 */

const exec = promisify(execFile);
const RAW = "/tmp/typbase/demo-video";
const MARKERS = `${VIDEOS}hero-markers.json`;
const CHAPTER_IDS = ["link", "write", "compute", "backlinks"];
const TRIM_LEAD = 0.35;
const TRIM_TAIL = 1.2;

const pause = (page, ms) => page.waitForTimeout(ms);

const round = (seconds) => Math.round(seconds * 100) / 100;

async function clickMode(page, name) {
  await clickWithCursor(page, page.getByRole("tab", { name }));
  await pause(page, 450);
}

async function clickSidebar(page, text) {
  await clickWithCursor(page, page.locator(".sidebar__row").filter({ hasText: text }).first());
  // Read mode hides the editor, so wait for the page shell instead.
  await page.waitForSelector(".page-view", { timeout: 60_000 });
  await pause(page, 400);
}

/** Hides the app bar through settings before the take starts; trimmed from video. */
async function hideAppBar(page) {
  await page.keyboard.press("Control+Comma");
  await page.waitForSelector(".settings", { timeout: 30_000 });
  await page.locator(".settings__tab", { hasText: "Appearance" }).click();
  await page.getByRole("switch", { name: "App bar" }).click();
  await page.keyboard.press("Escape");
  await page.waitForSelector(".settings", { state: "detached", timeout: 30_000 });
  await page.waitForFunction(() => !document.querySelector(".app-bar"), null, { timeout: 30_000 });
}

/**
 * Clicks a rendered block to enter its source, the same way `click-to-source`
 * does. Ratios pick the point inside the block, so a click can land on inline
 * math in the middle of a line. The Fibonacci note renders in a fixed order:
 * heading, paragraph lines, then the display equation.
 */
async function clickRenderedBlock(page, index, xRatio = 0.5, yRatio = 0.5) {
  const block = page.locator(".cm-content .typst-render").nth(index);
  await block.scrollIntoViewIfNeeded().catch(() => {});
  await pause(page, 200);

  const box = await block.boundingBox().catch(() => null);
  if (!box) {
    console.warn(`[warn] no rendered block ${index} to click`);

    return null;
  }

  const point = {
    x: box.x + box.width * xRatio,
    y: box.y + box.height * yRatio,
  };

  await moveCursor(page, point.x, point.y, { duration: 300 });
  await pause(page, 120);
  await page.mouse.click(point.x, point.y);

  return true;
}

/** Clicks the empty editor area below the text and moves the caret to the end. */
async function clickEditorEnd(page) {
  const content = await page.locator(".cm-content").boundingBox();
  if (!content) throw new Error("editor content has no box");

  const x = content.x + content.width * 0.5;
  const y = Math.min(VIEWPORT.height, content.y + content.height) - 300;
  await moveCursor(page, x, y, { duration: 300 });
  await pause(page, 160);
  await page.mouse.click(x, y);
  await pause(page, 150);
  await page.keyboard.press("Control+End");
  await pause(page, 150);
}

/** Clicks the empty source line after Home's #text stats block. */
async function clickAfterTextExpr(page) {
  const point = await page.evaluate(() => {
    const view = window.__typbase.view;
    if (!view) return null;

    const doc = view.state.doc;
    const start = doc.toString().indexOf("#text(fill: theme.text-secondary)[");
    if (start < 0) return null;

    const startLine = doc.lineAt(start).number;
    let close = null;
    for (let number = startLine + 1; number <= doc.lines; number++) {
      const line = doc.line(number);
      if (line.text.trim() === "]") {
        close = line;
        break;
      }
    }

    if (!close || close.number >= doc.lines) return null;
    const target = doc.line(close.number + 1);
    const coords = view.coordsAtPos(target.from);

    return coords ? { x: coords.left + 500, y: (coords.top + coords.bottom) / 2 } : null;
  });

  if (!point) throw new Error("could not find empty line after Home text block");
  await moveCursor(page, point.x, point.y, { duration: 600 });
  await pause(page, 160);
  await page.mouse.click(point.x, point.y);
  await pause(page, 180);
}

/**
 * Clicks a rendered block and waits for the math tooltip the recompile builds.
 * The block usually sits higher up the note than the text just typed, so the
 * helper scrolls it into view first.
 */
async function showMathTooltip(page, index, xRatio = 0.5, yRatio = 0.5, wait = 750) {
  if (!(await clickRenderedBlock(page, index, xRatio, yRatio))) return;

  await page.waitForSelector(".typst-popup-render", { timeout: 6000 }).catch(() => {
    console.warn(`[warn] math tooltip for block ${index} did not appear`);
  });

  // Leave the block behind and settle beside the popup, so the shot has one
  // clear tooltip and the cursor has something to do.
  const tooltip = page.locator(".typst-popup-render").last();
  const popup = (await tooltip.count()) ? await tooltip.boundingBox().catch(() => null) : null;
  if (popup) {
    await moveCursor(
      page,
      Math.min(VIEWPORT.width - 24, popup.x + popup.width + 14),
      Math.min(VIEWPORT.height - 24, popup.y + popup.height - 9),
      { duration: 340 },
    );
  }

  await pause(page, wait);
}

/**
 * Screen point of a graph node once its position settles, so a click
 * lands after the refit tween instead of chasing it. Null when the node is
 * not on the canvas.
 */
async function settledNodePoint(page, id, { timeout = 8000 } = {}) {
  const deadline = Date.now() + timeout;
  let last = null;

  while (Date.now() < deadline) {
    const point = await page.evaluate(
      (nodeId) => window.__typbase.graphNodePoint?.(nodeId) ?? null,
      id,
    );
    if (!point) return null;
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return point;

    last = point;
    await pause(page, 180);
  }

  return last;
}

async function main() {
  await ensureDirs();

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: "dark",
    recordVideo: { dir: RAW, size: VIEWPORT },
  });
  await installChromePreferences(context);
  await installCursor(context);

  const ids = await seedBeforeBoot(context);

  const page = await context.newPage();
  // The seed ran in its own page, so this page's video opens on the app
  // boot. Remember the wall clock at creation: the trim below lands on the
  // first staged frame instead of a fixed offset.
  const videoStart = Date.now();
  page.on("pageerror", (error) => console.log("[pageerror]", String(error).slice(0, 300)));

  await boot(page);
  await applySettings(page, SHOT_SETTINGS["hero"]);
  await hideAppBar(page);

  // Warm every workspace page in both editable modes before the take. The
  // page docs, engine fonts, and frame render caches stay in memory, and the
  // replace navigation leaves the back/forward state untouched. Trimmed out.
  const pages = await page.evaluate(() =>
    window.__typbase.store.listPages().map((entry) => ({ id: entry.id, title: entry.title })),
  );
  const readingsId = pages.find((entry) => entry.title === "Finished reading")?.id;
  if (!readingsId) throw new Error("seed missing Finished reading page");
  const pageIds = pages.map((entry) => entry.id);
  await preloadPages(page, [...pageIds.filter((id) => id !== ids.home), ids.home], ["write"]);
  // Start on the rendered log so the opening frame reads as a page, not a script.
  await show(page, ids.home, "split");
  await pause(page, 400);

  const start = Date.now();
  const marks = new Map();
  const mark = (name) => marks.set(name, Date.now());
  let completed = false;

  try {
    // await titleCard(page);
    await pause(page, 900);

    // Reveal the formatted Home source, then add the Continue reading line.
    await clickMode(page, "Write");
    await pause(page, 500);

    await clickAfterTextExpr(page);
    await page.keyboard.press("Enter");
    await pause(page, 120);
    await page.keyboard.press("Enter");
    await pause(page, 300);
    await page.keyboard.press("ArrowUp");
    await pause(page, 300);
    await page.keyboard.press("Control+b");
    await pause(page, 300);
    await page.keyboard.type("Continue reading:", { delay: 70 });
    await pause(page, 150);
    await page.keyboard.press("ArrowRight");
    await pause(page, 120);
    await page.keyboard.type(" ", { delay: 80 });
    await page.keyboard.type("#typbase", { delay: 110 });
    await pause(page, 150);
    // await acceptCompletion(page, "typbase");
    // await pause(page, 350);
    await page.keyboard.type(".", { delay: 100 });
    await pause(page, 350);
    mark("link:start");
    await page.keyboard.type("page-link(", { delay: 110 });
    // await pause(page, 600);
    await page.keyboard.type("next", { delay: 80 });
    await page.keyboard.type(".", { delay: 80 });
    // await pause(page, 900);
    await page.keyboard.type("id)", { delay: 80 });
    await pause(page, 500);
    await page.keyboard.press("ArrowDown");
    await pause(page, 800);

    // Follow the new link from the rendered log.
    const nextLink = page
      .locator(".cm-content .typst-render")
      .filter({ hasText: "Continue reading" })
      .locator('a[href^="typbase://page/"]')
      .first();
    await clickWithCursor(page, nextLink);
    await page.waitForFunction(
      () => document.querySelector(".page-view__title")?.textContent?.trim() === "Golden ratio",
      null,
      { timeout: 30_000 },
    );
    await page.waitForSelector(".cm-content .typst-render", { timeout: 30_000 });
    await pause(page, 700);
    mark("link:end");

    // Math tooltip on the display equation.
    mark("write:start");
    await showMathTooltip(page, 2);

    // Broken math while typing: the document keeps rendering, then heals.
    await clickEditorEnd(page);
    await page.keyboard.press("Enter");
    await pause(page, 350);
    await page.keyboard.type("The ratio satisfies $r^2 = r + 1", { delay: 85 });
    await pause(page, 850);
    await page.keyboard.type("$", { delay: 60 });
    await pause(page, 350);
    await page.keyboard.type(".", { delay: 60 });
    await pause(page, 300);
    await page.keyboard.press("Enter");
    await pause(page, 200);

    // Property completion on the local record, with the value shown live.
    await page.keyboard.type("Its value is #phi.", { delay: 85 });
    await pause(page, 800);
    await acceptCompletion(page, "value");
    await pause(page, 450);
    await page.keyboard.type(", the golden ratio.", { delay: 60 });
    await pause(page, 300);
    await page.keyboard.press("Enter");
    await pause(page, 800);
    mark("write:end");

    // Follow the link to Fibonacci before moving on.
    const fibonacciLink = page
      .locator('a[href^="typbase://page/"]')
      .filter({ hasText: "Fibonacci" })
      .first();
    await clickWithCursor(page, fibonacciLink);
    await page.waitForFunction(
      () => document.querySelector(".page-view__title")?.textContent?.trim() === "Fibonacci",
      null,
      { timeout: 30_000 },
    );
    await page.waitForSelector(".cm-content .typst-render", { timeout: 30_000 });
    await pause(page, 700);
    mark("compute:start");

    // Edit the example: count 8 to 12, table recomputes.
    const countLine = page.locator(".cm-line").filter({ hasText: "#let count = 8" }).first();
    await countLine.scrollIntoViewIfNeeded();
    await pause(page, 150);
    await clickWithCursor(page, countLine, { pause: 220 });
    await page.keyboard.press("End");
    await pause(page, 180);
    await page.keyboard.press("Shift+ArrowLeft");
    await pause(page, 180);
    await page.keyboard.type("12", { delay: 140 });
    await pause(page, 800);

    // Restyle headings as you type, then add inline math to the heading.
    const numbering = page
      .locator(".cm-line")
      .filter({ hasText: "#set heading(numbering" })
      .first();
    await numbering.scrollIntoViewIfNeeded();
    await clickWithCursor(page, numbering, { pause: 180 });
    await pause(page, 250);
    await page.keyboard.press("Home");
    await pause(page, 220);
    await page.keyboard.press("Enter");
    await pause(page, 220);
    await page.keyboard.press("ArrowUp");
    await pause(page, 220);
    await page.keyboard.type("#show heading: set text(fill: theme.", { delay: 55 });
    await pause(page, 900);
    await page.keyboard.type("y");
    await pause(page, 500);
    await page.keyboard.type("ellow)", { delay: 75 });
    await pause(page, 700);

    await clickRenderedBlock(page, 0);
    await pause(page, 350);
    await page.keyboard.press("End");
    await pause(page, 200);
    await page.keyboard.type(" $F_n$", { delay: 85 });
    // await pause(page, 700);
    // await clickEditorEnd(page);
    await pause(page, 500);
    mark("compute:end");
    mark("backlinks:start");

    await clickSidebar(page, "Finished reading");

    await clickWithCursor(page, page.locator('[aria-label="More actions"]').first());
    await pause(page, 250);
    await clickWithCursor(page, page.getByRole("menuitem", { name: "Backlinks" }));
    await page.waitForSelector(".links", { timeout: 15_000 }).catch(() => {});
    await pause(page, 1200);

    await clickEditorEnd(page);
    // await page.keyboard.press("Enter");
    // await pause(page, 120);
    // await page.keyboard.type("See also: [[T", { delay: 70 });
    // await pause(page, 1100);
    // await page.keyboard.type("hin lens", { delay: 65 });
    // await pause(page, 450);
    // await page.keyboard.type("|lens notes", { delay: 65 });
    await page.keyboard.type("- [[At", { delay: 85 });
    await pause(page, 1100);
    await page.keyboard.type("tention", { delay: 140 });
    // await pause(page, 1000);
    await page.keyboard.press("Enter");
    await pause(page, 450);
    await page.keyboard.press("Enter");
    await pause(page, 700);

    const attentionLink = page
      .locator('.links__section[aria-label="Outgoing links"] .links__row')
      .filter({ hasText: "Attention" })
      .first();
    await attentionLink.waitFor({ timeout: 30_000 });
    await clickWithCursor(page, attentionLink);
    await page.waitForFunction(
      () => document.querySelector(".page-view__title")?.textContent?.trim() === "Attention",
      null,
      { timeout: 30_000 },
    );
    await page.waitForSelector(".tb-cell-output svg", { timeout: 30_000 }).catch(() => {});
    await pause(page, 1100);
    // await moveCursor(page, VIEWPORT.width - 90, VIEWPORT.height - 120, { duration: 260 });
    // await pause(page, 300);

    // The panel's hub button opens the graph rooted at the open page, which
    // flips local mode on. Uncheck it so the clip ends on the whole workspace.
    await clickWithCursor(page, page.locator('[aria-label="Open backlink graph"]').first());
    await page.waitForSelector(".graph", { timeout: 15_000 }).catch(() => {});
    await moveCursor(page, VIEWPORT.width / 2, VIEWPORT.height / 2, { duration: 500 });
    await pause(page, 1400);

    await clickWithCursor(page, page.locator(".graph__toolbar .ui-switch__track"));
    // The node set grows, so the canvas refits once the layout settles.
    await pause(page, 1300);

    // Back home to close the loop: the Home node on the canvas, which opens
    // the page and dismisses the graph the way the sidebar row would.
    const homePoint = await settledNodePoint(page, ids.home);
    if (homePoint) {
      await moveCursor(page, homePoint.x, homePoint.y, { duration: 380 });
      await pause(page, 200);
      await page.mouse.click(homePoint.x, homePoint.y);
      await page.waitForSelector(".page-view", { timeout: 30_000 });
    } else {
      console.log("[warn] Home node not on the canvas; falling back to the sidebar");
      await clickSidebar(page, "Home");
    }
    await pause(page, 500);

    // The inline backlinks rail hides the mode tabs, so switch directly.
    // await page.evaluate(() => window.__typbase.setMode("read"));
    // await page.waitForSelector(".paged-preview__item, .paged-preview svg", { timeout: 30_000 });
    // await pause(page, 800);

    // Drop focus so the final frame has no active-line tint behind the cursor.
    await page.evaluate(() => window.__typbase.view.contentDOM.blur());
    await pause(page, 300);
    mark("backlinks:end");
    completed = true;

    await page.screenshot({ path: `${IMAGES}/hero-poster.png` });
  } finally {
    const end = Date.now();
    const video = page.video();
    await page.close();
    await context.close();

    await video.saveAs(`${RAW}/hero.webm`);
    await browser.close();

    const clipStart = Math.max(0, (start - videoStart) / 1000 - TRIM_LEAD);
    const ss = clipStart;
    const t = (end - start) / 1000 + TRIM_LEAD + TRIM_TAIL;
    await exec("ffmpeg", [
      "-y",
      "-ss",
      ss.toFixed(2),
      "-t",
      t.toFixed(2),
      "-i",
      `${RAW}/hero.webm`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "22",
      "-movflags",
      "+faststart",
      `${VIDEOS}/hero.mp4`,
    ]);

    await exec("ffmpeg", [
      "-y",
      "-ss",
      ss.toFixed(2),
      "-t",
      t.toFixed(2),
      "-i",
      `${RAW}/hero.webm`,
      "-vf",
      GIF_FILTER,
      "-loop",
      "0",
      `${IMAGES}/hero.gif`,
    ]);

    if (completed) {
      const toOutput = (wall) => round(Math.max(0, (wall - videoStart) / 1000 - clipStart));
      const chapters = {};
      for (const id of CHAPTER_IDS) {
        const startWall = marks.get(`${id}:start`);
        const endWall = marks.get(`${id}:end`);
        if (startWall === undefined || endWall === undefined) {
          throw new Error(`missing hero marker for ${id}`);
        }
        const chapterStart = toOutput(startWall);
        const chapterEnd = toOutput(endWall);
        if (chapterEnd <= chapterStart) {
          throw new Error(`invalid hero marker range for ${id}`);
        }
        chapters[id] = { start: chapterStart, end: chapterEnd };
      }
      const ordered = Object.entries(chapters).sort(([, a], [, b]) => a.start - b.start);
      for (let index = 0; index < ordered.length; index++) {
        const [id, chapter] = ordered[index];
        const previous = ordered[index - 1]?.[1];
        if (previous && chapter.start < previous.end) {
          throw new Error(`overlapping hero markers before ${id}`);
        }
        if (chapter.end > t) {
          throw new Error(`hero marker ${id} ends past the clip`);
        }
      }
      await writeFile(MARKERS, `${JSON.stringify({ duration: round(t), chapters }, null, 2)}\n`);
      console.log(`wrote hero markers: ${ordered.map(([id]) => id).join(" -> ")}`);
    }

    const size = (await stat(`${VIDEOS}/hero.mp4`)).size / 1024 / 1024;
    const gifSize = (await stat(`${IMAGES}/hero.gif`)).size / 1024 / 1024;
    console.log(
      `captured hero.mp4 (${size.toFixed(1)} MB, ${t.toFixed(0)}s, trimmed ${ss.toFixed(1)}s of seed/boot) and hero.gif (${gifSize.toFixed(1)} MB)`,
    );
  }
}

await main();
