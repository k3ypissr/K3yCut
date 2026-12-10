/* Fix round 8 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-fix8.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the round-8 "Done when":
 *  1. Mobile (360x800): the menubar is ONE line (44px tall, not
 *     wrapped), a horizontal scroller with no visible scrollbar;
 *     dragging/scrolling it reaches the last menu (Help).
 *  2. Mobile: a menu dropdown still opens under its button (the
 *     dropdown is portaled out of the scroll container) and its
 *     items still run — File > Save downloads a .k3y file.
 *  3. Mobile: the title bar is one line (32px); theme / Settings /
 *     Export stay pinned at the right end and never move while the
 *     rest of the row scrolls; the last workspace tab can scroll
 *     fully clear of the pinned group; no page-level horizontal
 *     overflow (scrollWidth <= 360).
 *  4. Desktop (1280x800): unchanged — menubar 32px, title bar 32px,
 *     header 64px total, no scrolling needed, menu dropdown works.
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const DIR = "/tmp/k3ycut-fix8";

mkdirSync(DIR, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ executablePath: CHROME });
const errors = [];
const collectErrors = (page) => {
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
};

// ---------- Mobile 360x800 ----------
{
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
    downloadsPath: DIR,
  });
  const page = await context.newPage();
  collectErrors(page);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const pageOverflow = await page.evaluate(
    () => document.scrollingElement?.scrollWidth ?? -1,
  );
  check("mobile: no page-level horizontal overflow", pageOverflow <= 360, `scrollWidth=${pageOverflow}`);

  const menubar = page.locator('[role="menubar"]');
  const menubarBox = await menubar.boundingBox();
  check(
    "mobile: menubar is one line (44px, not wrapped)",
    menubarBox !== null && Math.round(menubarBox.height) === 44,
    `height=${menubarBox?.height}`,
  );
  const menubarMetrics = await menubar.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
  }));
  check(
    "mobile: menubar overflows horizontally (scrollable)",
    menubarMetrics.scrollWidth > menubarMetrics.clientWidth,
    `scrollWidth=${menubarMetrics.scrollWidth} clientWidth=${menubarMetrics.clientWidth}`,
  );
  check(
    "mobile: menubar scrollbar hidden",
    menubarMetrics.scrollbarWidth === "none",
    `scrollbar-width=${menubarMetrics.scrollbarWidth}`,
  );

  // Touch-drag the menubar left (CDP touch events — a mouse drag
  // does not scroll an overflow container; a real finger does).
  const menuStart = await menubar.evaluate((el) => el.scrollLeft);
  const barBox = await menubar.boundingBox();
  if (barBox !== null) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: barBox.x + 200, y: barBox.y + barBox.height / 2, id: 1 }],
    });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: barBox.x + 200 - i * 15, y: barBox.y + barBox.height / 2, id: 1 },
        ],
      });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
  }
  const menuAfterDrag = await menubar.evaluate((el) => el.scrollLeft);
  check("mobile: menubar drag-scrolls", menuAfterDrag > menuStart, `scrollLeft ${menuStart} → ${menuAfterDrag}`);

  // Scroll to the end: the last menu (Help) must be fully visible.
  await menubar.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  const helpButton = page.getByRole("menuitem", { name: "Help", exact: true });
  const helpBox = await helpButton.boundingBox();
  check(
    "mobile: last menu (Help) reachable by scrolling",
    helpBox !== null && helpBox.x >= 0 && helpBox.x + helpBox.width <= 360,
    `Help at x=${helpBox?.x} w=${helpBox?.width}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix8-menubar-mobile-360x800.png` });

  // Menu dropdown: portaled out of the scroll container, so it must
  // open under its button and its items must still run.
  await menubar.evaluate((el) => {
    el.scrollLeft = 0;
  });
  const fileButton = page.getByRole("menuitem", { name: "File", exact: true });
  const fileBox = await fileButton.boundingBox();
  await fileButton.click();
  const dropdown = page.locator('[role="menu"]').first();
  await dropdown.waitFor({ state: "visible", timeout: 5000 });
  // Measure via the DOM rect, not locator.boundingBox() — the
  // portal re-renders on focus and boundingBox() can return null.
  const dropBox = await dropdown.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, x: r.x, width: r.width };
  });
  check(
    "mobile: File menu opens under its button (not clipped)",
    dropBox !== null &&
      fileBox !== null &&
      Math.abs(dropBox.top - (fileBox.y + fileBox.height + 4)) <= 2 &&
      dropBox.x >= 0 &&
      dropBox.x + dropBox.width <= 360,
    `menu top=${dropBox?.top} button bottom=${fileBox ? fileBox.y + fileBox.height : "?"}`,
  );
  check(
    "mobile: File menu has items",
    (await dropdown.locator('[role="menuitem"]').count()) >= 5,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check(
    "mobile: menu closes on Escape",
    (await page.locator('[role="menu"]').count()) === 0,
  );

  // Prove a portal menu item still runs: File > Save downloads a .k3y.
  await fileButton.click();
  await page.locator('[role="menu"]').first().waitFor({ state: "visible" });
  const downloadPromise = page.waitForEvent("download", { timeout: 10000 });
  await page.getByRole("menuitem", { name: "Save", exact: true }).click();
  const download = await downloadPromise;
  check(
    "mobile: File > Save downloads a .k3y project",
    download.suggestedFilename().endsWith(".k3y"),
    download.suggestedFilename(),
  );

  // Title bar: one line, Export pinned at the right end.
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  const exportBox = await exportButton.boundingBox();
  check(
    "mobile: Export button visible in the title bar row",
    exportBox !== null &&
      exportBox.x + exportBox.width <= 360 &&
      exportBox.y >= 44 &&
      exportBox.y + exportBox.height <= 76,
    `Export at x=${exportBox?.x} y=${exportBox?.y}`,
  );
  const exportXBefore = exportBox?.x ?? -1;

  // The workspace tablist lives in the title-bar scroller: scroll it
  // to the end and the last tab must slide fully clear of the pinned
  // right group (which starts around x=188).
  const tablist = page.getByRole("tablist", { name: "Workspaces" });
  const scroller = await tablist.evaluateHandle((el) => el.parentElement);
  const scrollerMetrics = await scroller.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  check(
    "mobile: title-bar row scrolls",
    scrollerMetrics.scrollWidth > scrollerMetrics.clientWidth,
    `scrollWidth=${scrollerMetrics.scrollWidth} clientWidth=${scrollerMetrics.clientWidth}`,
  );
  // Scroll the Effects tab into the uncovered zone (left of the
  // pinned group, which covers page x≈188-360). Scrolling to max
  // overshoots past it — the spacer after the aspect/mode group is
  // the last content — so position it explicitly instead.
  await scroller.evaluate((el) => {
    const tab = [...el.querySelectorAll('[role="tab"]')].find(
      (t) => t.getAttribute("aria-label") === "Effects workspace",
    );
    if (tab === undefined) return;
    const scrollerRect = el.getBoundingClientRect();
    const tabRect = tab.getBoundingClientRect();
    const tabContentLeft = tabRect.left - scrollerRect.left + el.scrollLeft;
    el.scrollLeft = Math.max(0, tabContentLeft - 40);
  });
  const effectsTab = page.getByRole("tab", { name: "Effects workspace" });
  const effectsBox = await effectsTab.boundingBox();
  check(
    "mobile: last workspace tab scrolls clear of the pinned group",
    effectsBox !== null && effectsBox.x >= 0 && effectsBox.x + effectsBox.width <= 188,
    `Effects tab at x=${effectsBox?.x} right=${effectsBox ? effectsBox.x + effectsBox.width : "?"}`,
  );
  const exportBoxAfter = await exportButton.boundingBox();
  check(
    "mobile: Export button does not move while the row scrolls (pinned)",
    exportBoxAfter !== null && exportBoxAfter.x === exportXBefore,
    `x ${exportXBefore} → ${exportBoxAfter?.x}`,
  );

  // Export is tappable: it opens the export panel.
  await exportButton.click();
  await page.waitForTimeout(500);
  const draftVisible = await page
    .getByText("Draft 720p", { exact: false })
    .first()
    .isVisible()
    .catch(() => false);
  check("mobile: Export button opens the export panel", draftVisible);

  await page.screenshot({ path: `${SHOTS}/fix8-header-mobile-360x800.png` });
  await context.close();
}

// ---------- Desktop 1280x800 (unchanged) ----------
{
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  collectErrors(page);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const pageOverflow = await page.evaluate(
    () => document.scrollingElement?.scrollWidth ?? -1,
  );
  check("desktop: no page-level horizontal overflow", pageOverflow <= 1280, `scrollWidth=${pageOverflow}`);

  const menubar = page.locator('[role="menubar"]');
  const menubarBox = await menubar.boundingBox();
  const menubarMetrics = await menubar.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  check(
    "desktop: menubar is 32px, no scrolling needed",
    menubarBox !== null &&
      Math.round(menubarBox.height) === 32 &&
      menubarMetrics.scrollWidth <= menubarMetrics.clientWidth,
    `height=${menubarBox?.height} scrollWidth=${menubarMetrics.scrollWidth}`,
  );

  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  const exportBox = await exportButton.boundingBox();
  check(
    "desktop: header is 64px total, Export visible",
    exportBox !== null &&
      exportBox.y >= 32 &&
      exportBox.y + exportBox.height <= 64 &&
      exportBox.x + exportBox.width <= 1280,
    `Export at x=${exportBox?.x} y=${exportBox?.y}`,
  );

  // Desktop menu dropdown still works (portal path).
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  const dropdown = page.locator('[role="menu"]').first();
  await dropdown.waitFor({ state: "visible", timeout: 5000 });
  const dropBox = await dropdown.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top };
  });
  const fileBox = await page
    .getByRole("menuitem", { name: "File", exact: true })
    .boundingBox();
  check(
    "desktop: File menu opens under its button",
    dropBox !== null &&
      fileBox !== null &&
      Math.abs(dropBox.top - (fileBox.y + fileBox.height + 4)) <= 2,
    `menu top=${dropBox?.top}`,
  );
  await page.keyboard.press("Escape");
  await context.close();
}

await browser.close();

check("zero console/page errors", errors.length === 0, errors.join(" | ").slice(0, 500));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length > 0) {
  console.log("FAILED:");
  for (const f of failed) console.log(` - ${f.name}${f.detail ? ` — ${f.detail}` : ""}`);
  process.exit(1);
}
