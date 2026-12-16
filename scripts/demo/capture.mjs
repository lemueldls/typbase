import { chromium } from "playwright";

import {
  IMAGES,
  SHOT_SETTINGS,
  VIEWPORT,
  applySettings,
  boot,
  ensureDirs,
  installChromePreferences,
  seedBeforeBoot,
  show,
  waitForPreview,
} from "./app.mjs";

const argv = process.argv.slice(2);
const only = argv.find((arg) => arg.startsWith("--only="))?.split("=")[1];

async function shot(page, name) {
  await page.screenshot({ path: `${IMAGES}/${name}.png` });
  console.log(`captured ${name}.png`);
}

async function main() {
  await ensureDirs();

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: "light",
  });
  await installChromePreferences(context);

  const page = await context.newPage();
  page.on("pageerror", (error) => console.log("[pageerror]", String(error).slice(0, 300)));

  try {
    const ids = await seedBeforeBoot(context);
    await boot(page);

    const wanted = (name) => !only || only === name;

    if (wanted("wysiwyg")) {
      await applySettings(page, SHOT_SETTINGS.wysiwyg);
      await show(page, ids.home, "write");
      await page.waitForSelector(".typst-render", { timeout: 60_000 });
      // Click a rendered block to reveal its source in place.
      const rendered = page.locator(".cm-content .typst-render");
      await rendered.nth(Math.min(1, (await rendered.count()) - 1)).click();
      await page.waitForTimeout(500);
      await shot(page, "wysiwyg");
    }
  } finally {
    await browser.close();
  }
}

await main();
