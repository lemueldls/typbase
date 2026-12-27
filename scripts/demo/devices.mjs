import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

import {
  SHOT_SETTINGS,
  applySettings,
  boot,
  installChromePreferences,
  seedBeforeBoot,
  show,
  waitForPreview,
} from "./app.mjs";

/**
 * Landing page device previews from the seeded demo workspace.
 *
 *   pnpm dev
 *   node scripts/demo/devices.mjs
 *
 * Output: apps/web/public/landing/device-desktop.jpg and device-phone.jpg.
 */

const OUT = new URL("../../apps/web/public/landing/", import.meta.url).pathname;

async function captureDesktop(browser) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: "light",
  });
  await installChromePreferences(context);
  const page = await context.newPage();
  try {
    const ids = await seedBeforeBoot(context);
    await boot(page);
    await applySettings(page, SHOT_SETTINGS.store);
    await show(page, ids.attention, "split");
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `${OUT}device-desktop.jpg`,
      type: "jpeg",
      quality: 88,
    });
    console.log("captured device-desktop.jpg");
  } finally {
    await context.close();
  }
}

async function capturePhone(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await installChromePreferences(context);
  const page = await context.newPage();
  try {
    const ids = await seedBeforeBoot(context);
    await boot(page);
    await applySettings(page, { ...SHOT_SETTINGS.store, theme: "dark" });
    await show(page, ids.home, "read", { editor: false });
    await waitForPreview(page);
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `${OUT}device-phone.jpg`,
      type: "jpeg",
      quality: 90,
    });
    console.log("captured device-phone.jpg");
  } finally {
    await context.close();
  }
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    await captureDesktop(browser);
    await capturePhone(browser);
  } finally {
    await browser.close();
  }
}

await main();
