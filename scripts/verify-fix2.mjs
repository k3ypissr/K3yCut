/* Fix-round-2 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix2.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks: (1) panel header labels PROJECT / PROGRAM / INSPECTOR are
 * gone, headers are slim button-only strips, collapse/maximise
 * still work; (2) the Project tab row scrolls horizontally with
 * the mouse wheel on hover, with no visible scrollbar, and the
 * active tab scrolls into view; (3) the timeline has a thin (6px)
 * visible horizontal scrollbar that drags and stays in sync with
 * wheel scrolling, while the tab row stays scrollbar-free;
 * (4) the Program monitor has no stats text, all controls sit on
 * one slim row, and the preview is taller than the 302px baseline
 * measured before this round.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
/** Preview-canvas height at 1280x800 before this round (measured). */
const BEFORE_CANVAS_H = 302;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitForPreview(port, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("vite preview did not start");
}

const preview = spawn("npm", ["run", "preview", "--", "--port", "4173"], {
  cwd: "/home/hatch/workspace/k3ycut",
  stdio: "ignore",
  detached: true,
});
const watchdog = setTimeout(() => {
  console.error("WATCHDOG: forcing exit after 25 minutes");
  process.exit(2);
}, 25 * 60 * 1000);
watchdog.unref();

const errors = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  colorScheme: "light",
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // --- 1. Panel header labels are gone; headers are slim strips -----
  for (const label of ["PROJECT", "PROGRAM", "INSPECTOR"]) {
    check(
      `no "${label}" header text anywhere`,
      (await page.getByText(label, { exact: true }).count()) === 0,
    );
  }
  const headerHeight = await page.evaluate(() => {
    const btn = document.querySelector('[aria-label="Collapse Project panel"]');
    if (btn === null) return -1;
    return Math.round(btn.closest("div").getBoundingClientRect().height);
  });
  check("Project header is a slim strip (32px)", headerHeight === 32, `${headerHeight}px`);
  check(
    "header buttons still present",
    (await page.getByLabel("Collapse Project panel").count()) === 1 &&
      (await page.getByLabel("Maximise Inspector panel").count()) === 1 &&
      (await page.getByLabel("Maximise Program panel").count()) === 1,
  );
  // Collapse still works (and expand brings the panel back).
  await page.getByLabel("Collapse Project panel").click();
  await page.waitForTimeout(300);
  check(
    "Project panel collapses to the icon rail",
    (await page.getByLabel("Expand Project panel").count()) === 1,
  );
  await page.getByLabel("Expand Project panel").click();
  await page.waitForTimeout(300);
  check(
    "Project panel expands again",
    (await page.getByLabel("Collapse Project panel").count()) === 1,
  );
  await page.screenshot({ path: `${SHOTS}/fix2-headers-1280x800.png` });

  // --- 2. Project tab row: hover-wheel scroll, no scrollbar -----------
  const tabRow = page.getByTestId("project-tab-row");
  const tabMetrics = await tabRow.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollLeft: el.scrollLeft,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    webkitBarHeight: getComputedStyle(el, "::-webkit-scrollbar").height,
  }));
  check(
    "tab row overflows (needs scrolling)",
    tabMetrics.scrollWidth > tabMetrics.clientWidth,
    `${tabMetrics.scrollWidth} > ${tabMetrics.clientWidth}`,
  );
  check(
    "tab row shows no scrollbar",
    tabMetrics.scrollbarWidth === "none" && tabMetrics.webkitBarHeight === "0px",
    `scrollbar-width=${tabMetrics.scrollbarWidth} webkit-height=${tabMetrics.webkitBarHeight}`,
  );
  const effectsTab = page.getByRole("tab", { name: "Effects tab" });
  const rowBox = await tabRow.boundingBox();
  const effectsBefore = await effectsTab.boundingBox();
  check(
    "Effects tab is cut off before wheel scrolling",
    rowBox !== null &&
      effectsBefore !== null &&
      effectsBefore.x + effectsBefore.width > rowBox.x + rowBox.width - 1,
    `tab right=${Math.round((effectsBefore?.x ?? 0) + (effectsBefore?.width ?? 0))} row right=${Math.round((rowBox?.x ?? 0) + (rowBox?.width ?? 0))}`,
  );
  // Hover the row and wheel down twice — vertical delta must scroll
  // the row horizontally.
  if (rowBox !== null) {
    await page.mouse.move(rowBox.x + rowBox.width / 2, rowBox.y + rowBox.height / 2);
    await page.mouse.wheel(0, 300);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
  }
  const afterWheel = await tabRow.evaluate((el) => el.scrollLeft);
  const effectsAfter = await effectsTab.boundingBox();
  check(
    "wheel over the tab row scrolls it (scrollLeft moved)",
    afterWheel > 0,
    `scrollLeft=${afterWheel}`,
  );
  check(
    "Effects tab is reachable after wheel scrolling (≥90% in view)",
    rowBox !== null && effectsAfter !== null &&
      (Math.min(effectsAfter.x + effectsAfter.width, rowBox.x + rowBox.width) -
        Math.max(effectsAfter.x, rowBox.x)) /
        effectsAfter.width >=
        0.9,
    `tab [${Math.round(effectsAfter?.x ?? 0)}, ${Math.round((effectsAfter?.x ?? 0) + (effectsAfter?.width ?? 0))}] row [${Math.round(rowBox?.x ?? 0)}, ${Math.round((rowBox?.x ?? 0) + (rowBox?.width ?? 0))}]`,
  );
  await page.screenshot({ path: `${SHOTS}/fix2-tabs-wheel-1280x800.png` });
  // Clicking a tab selects it and keeps it in view.
  await effectsTab.click();
  await page.waitForTimeout(300);
  check(
    "clicking Effects selects it",
    (await effectsTab.getAttribute("aria-selected")) === "true",
  );
  const effectsAfterClick = await effectsTab.boundingBox();
  check(
    "Effects tab stays in view after clicking it",
    rowBox !== null &&
      effectsAfterClick !== null &&
      effectsAfterClick.x + effectsAfterClick.width <= rowBox.x + rowBox.width + 1,
  );

  // --- 3. Timeline thin scrollbar (custom pointer-driven thumb) -----
  // Zoom to 400% so the timeline content is far wider than the view.
  await page.locator("#timeline-zoom").fill("400");
  await page.waitForTimeout(400);
  const bar = page.getByTestId("timeline-scrollbar");
  const thumb = page.getByTestId("timeline-scrollbar-thumb");
  const barBox = await bar.boundingBox();
  const thumbBox = await thumb.boundingBox();
  const barMetrics = await bar.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    webkitBarHeight: getComputedStyle(el, "::-webkit-scrollbar").height,
  }));
  const thumbMetrics = await thumb.evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    height: el.getBoundingClientRect().height,
    role: el.getAttribute("role"),
    max: Number(el.getAttribute("aria-valuemax")),
    now: Number(el.getAttribute("aria-valuenow")),
    bg: getComputedStyle(el).backgroundColor,
  }));
  check(
    "timeline content overflows at 400% zoom (thumb narrower than track)",
    barBox !== null &&
      thumbBox !== null &&
      thumbBox.width < barBox.width &&
      thumbMetrics.max > 0,
    `thumb ${Math.round(thumbMetrics.width)}px < track ${Math.round(barBox?.width ?? 0)}px, max=${thumbMetrics.max}`,
  );
  check(
    "timeline scrollbar is thin (6px tall)",
    barBox !== null && Math.round(barBox.height) === 6 && Math.round(thumbMetrics.height) === 6,
    `bar=${barBox === null ? "?" : Math.round(barBox.height)}px thumb=${Math.round(thumbMetrics.height)}px`,
  );
  check(
    "timeline bar is custom, not a native scrollbar (no native bar anywhere)",
    barMetrics.scrollbarWidth === "none" &&
      barMetrics.webkitBarHeight === "0px" &&
      barMetrics.scrollWidth === barMetrics.clientWidth &&
      thumbMetrics.role === "slider" &&
      thumbMetrics.bg !== "rgba(0, 0, 0, 0)" &&
      thumbMetrics.bg !== "transparent",
    `scrollbar-width=${barMetrics.scrollbarWidth} webkit-height=${barMetrics.webkitBarHeight} thumb-bg=${thumbMetrics.bg}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix2-timeline-scrollbar-1280x800.png` });
  // Drag the thumb right — pointer-driven, so the thumb's left edge
  // and aria-valuenow both move. Start on the middle of the thumb
  // and move in small steps, as a real pointer drag does.
  if (thumbBox !== null) {
    const startLeft = thumbBox.x;
    const startNow = thumbMetrics.now;
    const hit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el === null
        ? "null"
        : `${el.tagName} testid=${el.getAttribute("data-testid") ?? ""}`;
    }, { x: thumbBox.x + thumbBox.width / 2, y: thumbBox.y + thumbBox.height / 2 });
    check("drag start point is on the timeline thumb", hit.includes("timeline-scrollbar-thumb"), hit);
    await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 10; i += 1) {
      await page.mouse.move(thumbBox.x + thumbBox.width / 2 + i * 15, thumbBox.y + thumbBox.height / 2);
      await page.waitForTimeout(50);
    }
    await page.mouse.up();
    await page.waitForTimeout(300);
    const draggedBox = await thumb.boundingBox();
    const draggedNow = await thumb.evaluate((el) => Number(el.getAttribute("aria-valuenow")));
    check(
      "dragging the thin scrollbar thumb scrolls the timeline",
      draggedBox !== null && draggedBox.x > startLeft && draggedNow > startNow,
      `thumb x ${Math.round(startLeft)} -> ${Math.round(draggedBox?.x ?? 0)}, scroll ${startNow} -> ${draggedNow}`,
    );
    // Wheel over the canvas moves the thumb too (same scrollUs).
    const canvasBox = await page.locator('[data-testid="timeline-canvas"]').boundingBox();
    if (canvasBox !== null) {
      await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
      await page.mouse.wheel(200, 0);
      await page.waitForTimeout(300);
      const wheelBox = await thumb.boundingBox();
      check(
        "wheel over the canvas moves the thin scrollbar (sync)",
        wheelBox !== null && draggedBox !== null && Math.round(wheelBox.x) !== Math.round(draggedBox.x),
        `thumb x ${Math.round(draggedBox?.x ?? 0)} -> ${Math.round(wheelBox?.x ?? 0)}`,
      );
    } else {
      check("wheel over the canvas moves the thin scrollbar (sync)", false, "no canvas box");
    }
    // Clicking the track near its right end jumps the thumb right.
    if (barBox !== null) {
      const beforeClick = await thumb.evaluate((el) => Number(el.getAttribute("aria-valuenow")));
      await page.mouse.click(barBox.x + barBox.width - 10, barBox.y + barBox.height / 2);
      await page.waitForTimeout(300);
      const afterClick = await thumb.evaluate((el) => Number(el.getAttribute("aria-valuenow")));
      check(
        "clicking the scrollbar track jumps the timeline",
        afterClick > beforeClick,
        `scroll ${beforeClick} -> ${afterClick}`,
      );
    }
  } else {
    check("dragging the thin scrollbar thumb scrolls the timeline", false, "no thumb box");
    check("wheel over the canvas moves the thin scrollbar (sync)", false, "no thumb box");
    check("clicking the scrollbar track jumps the timeline", false, "no thumb box");
  }
  // The tab row still shows no scrollbar after all of this.
  const tabMetricsAfter = await tabRow.evaluate((el) => ({
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    webkitBarHeight: getComputedStyle(el, "::-webkit-scrollbar").height,
  }));
  check(
    "tab row still scrollbar-free with the timeline bar visible",
    tabMetricsAfter.scrollbarWidth === "none" && tabMetricsAfter.webkitBarHeight === "0px",
    JSON.stringify(tabMetricsAfter),
  );

  // --- 4. Program monitor: no stats text, one control row --------------
  check(
    "no playback-stats element",
    (await page.getByTestId("playback-stats").count()) === 0,
  );
  check(
    "no 'Dropped:' stats text anywhere",
    (await page.getByText("Dropped:", { exact: false }).count()) === 0,
  );
  check(
    "no 'Drift:' stats text anywhere",
    (await page.getByText("Drift:", { exact: false }).count()) === 0,
  );
  // All controls share one row: Play, timecode, Fit, Full, Blur fill
  // and Fullscreen have (nearly) the same vertical centre.
  const rowCenters = await page.evaluate(() => {
    const els = {
      play: document.querySelector('[aria-label="Play"]'),
      timecode: document.querySelector('[aria-label="Timecode"]'),
      fit: document.querySelector("#monitor-fit"),
      quality: document.querySelector("#monitor-quality"),
      fill: document.querySelector("#monitor-fill"),
      fullscreen: document.querySelector('[aria-label="Fullscreen"]'),
    };
    const out = {};
    for (const [key, el] of Object.entries(els)) {
      if (el === null) {
        out[key] = null;
      } else {
        const r = el.getBoundingClientRect();
        out[key] = Math.round(r.top + r.height / 2);
      }
    }
    return out;
  });
  const centers = Object.values(rowCenters).filter((v) => v !== null);
  const spread = centers.length > 0 ? Math.max(...centers) - Math.min(...centers) : 999;
  check(
    "all Program controls on one row (same vertical centre)",
    centers.length === 6 && spread <= 6,
    `${JSON.stringify(rowCenters)} spread=${spread}px`,
  );
  // The row itself is one slim line (no wrap to a second row).
  const controlRowH = await page.evaluate(() => {
    const play = document.querySelector('[aria-label="Play"]');
    if (play === null) return -1;
    return Math.round(play.closest("div[class*='border-t']").getBoundingClientRect().height);
  });
  check("Program control row is one slim line (36px)", controlRowH === 36, `${controlRowH}px`);
  // Controls still work: play flips to Pause, In sets, loop toggles.
  // (Exact role names — "Play" is a substring of "Loop playback",
  // "Playback quality" and the timeline canvas label.)
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForTimeout(500);
  check(
    "Play starts playback (button becomes Pause)",
    (await page.getByRole("button", { name: "Pause", exact: true }).count()) === 1,
  );
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Set in point").click();
  await page.waitForTimeout(200);
  check(
    "In point sets (button pressed)",
    (await page.getByLabel("Set in point").getAttribute("aria-pressed")) === "true",
  );
  await page.getByLabel("Loop playback").click();
  await page.waitForTimeout(200);
  check(
    "Loop toggles on",
    (await page.getByLabel("Loop playback").getAttribute("aria-pressed")) === "true",
  );
  await page.getByLabel("Loop playback").click();
  await page.getByLabel("Clear in/out points").click();
  await page.waitForTimeout(200);
  // Preview is taller than the 302px baseline.
  const canvasH = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="program-canvas"]');
    return c === null ? -1 : Math.round(c.getBoundingClientRect().height);
  });
  check(
    `preview taller than before (${BEFORE_CANVAS_H}px -> ${canvasH}px)`,
    canvasH > BEFORE_CANVAS_H,
    `${canvasH}px`,
  );
  await page.screenshot({ path: `${SHOTS}/fix2-program-slim-1280x800.png` });

  check("zero page/console errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (error) {
  console.error("ERROR", error);
  results.push({ name: "script completed", ok: false, detail: String(error) });
} finally {
  await browser.close();
  preview.kill();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exit(1);
}
