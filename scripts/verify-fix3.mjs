/* Fix-round-3 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix3.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks: (1) the top header bar is slim — MenuBar 32px + TitleBar
 * 32px = 64px total (was 36 + 44 = 80px), every menu, the title,
 * the workspace tabs, the theme toggle and Export still present and
 * readable; (2) the Effects tab shows 12 working preset tiles (not
 * an empty state), applying Black & White measurably changes the
 * preview pixels, and toggling it off removes it; (3) the
 * Transitions tab lists 9 working transitions with descriptions,
 * adding Push between two seed clips renders in the preview at the
 * transition midpoint; (4) the Effects tab surfaces animation —
 * text-animation chips for a text clip.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
/** Header heights before this round: MenuBar 36 + TitleBar 44 = 80px. */
const BEFORE_HEADER_H = 80;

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

/** Mean absolute per-channel difference between two sampled pixel buffers. */
function meanAbsDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return n === 0 ? 0 : sum / n;
}

/** Downsampled RGB sample of the Program canvas (every 8th pixel, RGB only). */
async function programPixels() {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="program-canvas"]');
    if (canvas === null) return null;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return null;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const out = [];
    for (let i = 0; i < data.length; i += 8 * 4) {
      out.push(data[i], data[i + 1], data[i + 2]);
    }
    return out;
  });
}

async function seekToSeconds(seconds) {
  // Ruler click: 16 px per second at 100% zoom, ruler is the top 24px.
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  const box = await canvas.boundingBox();
  if (box === null) return false;
  await page.mouse.click(box.x + seconds * 16, box.y + 12);
  await page.waitForTimeout(400);
  return true;
}

async function selectTimelineClip(xSeconds, laneCenterY) {
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  const box = await canvas.boundingBox();
  if (box === null) return false;
  await page.mouse.click(box.x + xSeconds * 16, box.y + laneCenterY);
  await page.waitForTimeout(400);
  return true;
}

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // --- 1. Slim header bar ---------------------------------------------
  const headerHeights = await page.evaluate(() => {
    const menubar = document.querySelector('[role="menubar"]');
    const workspaces = document.querySelector('[aria-label="Workspaces"]');
    // TitleBar root is the nearest h-8 div above the workspaces group.
    const titlebar = workspaces === null ? null : workspaces.closest("div[class*='h-8']");
    return {
      menu: menubar === null ? -1 : Math.round(menubar.getBoundingClientRect().height),
      title: titlebar === null ? -1 : Math.round(titlebar.getBoundingClientRect().height),
    };
  });
  const headerTotal = headerHeights.menu + headerHeights.title;
  check("MenuBar is 32px tall (was 36)", headerHeights.menu === 32, `${headerHeights.menu}px`);
  check("TitleBar is 32px tall (was 44)", headerHeights.title === 32, `${headerHeights.title}px`);
  check(
    `header gives back ${BEFORE_HEADER_H - headerTotal}px (80 -> ${headerTotal})`,
    headerTotal <= BEFORE_HEADER_H - 16,
    `${headerTotal}px total`,
  );
  check(
    "all header controls still present and readable",
    (await page.getByRole("menuitem", { name: "File" }).count()) === 1 &&
      (await page.getByRole("button", { name: "Export", exact: true }).count()) === 1 &&
      (await page.getByLabel("Switch to dark theme").count()) === 1 &&
      (await page.getByRole("tab", { name: "Edit workspace" }).count()) === 1 &&
      (await page.getByRole("tab", { name: "Effects workspace" }).count()) === 1 &&
      // The wordmark and the project name are separate spans.
      (await page.getByText("K3yCut", { exact: true }).count()) === 1 &&
      (await page.getByText("Untitled Project").count()) === 1,
  );
  // No clipped text in the title bar: every workspace tab fits in one row.
  const tabRowOverflow = await page.evaluate(() => {
    const workspaces = document.querySelector('[aria-label="Workspaces"]');
    if (workspaces === null) return true;
    return workspaces.scrollWidth > workspaces.clientWidth + 1;
  });
  check("workspace tabs fit on one row (no overflow)", !tabRowOverflow);
  await page.screenshot({ path: `${SHOTS}/fix3-header-slim-1280x800.png` });

  // --- 2. Effects tab: presets, apply, pixels change -------------------
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  const presetCount = await page.locator('[data-testid^="effect-preset-"]').count();
  check("Effects tab shows 12 preset tiles (not empty)", presetCount === 12, `${presetCount} tiles`);
  check(
    "preset tiles carry descriptions",
    (await page.getByText("Classic monochrome").count()) === 1 &&
      (await page.getByText("Punchy colour and contrast").count()) === 1,
  );
  await page.screenshot({ path: `${SHOTS}/fix3-effects-tab-1280x800.png` });

  // Select "Interview A" on V1 (ruler 24 + T1 36 + V2 48 = 108,
  // V1 48px tall: 108..156, centre 132; clip 1.2–16.8 s).
  await selectTimelineClip(6, 132);
  check(
    "clicking a timeline clip selects it (Black & White becomes enabled)",
    await page.getByTestId("effect-preset-bw").isEnabled(),
  );
  // Seek to 5 s so the clip is under the playhead, then re-select:
  // a ruler click deselects (onSelect(null) in the ruler branch).
  await seekToSeconds(5);
  await selectTimelineClip(5, 132);
  const beforeEffect = await programPixels();
  const beforeAgain = await programPixels();
  check(
    "preview is deterministic at a fixed playhead (baseline stable)",
    beforeEffect !== null && beforeAgain !== null && meanAbsDiff(beforeEffect, beforeAgain) < 0.5,
    beforeEffect === null ? "no canvas" : `MAD=${meanAbsDiff(beforeEffect, beforeAgain).toFixed(3)}`,
  );
  await page.getByTestId("effect-preset-bw").click();
  await page.waitForTimeout(600);
  check(
    "Black & White tile is active after clicking it",
    (await page.getByTestId("effect-preset-bw").getAttribute("aria-pressed")) === "true",
  );
  const afterEffect = await programPixels();
  const effectMad =
    beforeEffect !== null && afterEffect !== null
      ? meanAbsDiff(beforeEffect, afterEffect)
      : -1;
  check(
    "applying Black & White visibly changes the preview pixels",
    effectMad > 2,
    `MAD=${effectMad.toFixed(2)}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix3-effect-applied-1280x800.png` });
  // Toggle off: clicking the active tile removes the effect.
  await page.getByTestId("effect-preset-bw").click();
  await page.waitForTimeout(600);
  check(
    "clicking the active tile again removes the effect",
    (await page.getByTestId("effect-preset-bw").getAttribute("aria-pressed")) === "false",
  );
  const afterToggleOff = await programPixels();
  const offMad =
    beforeEffect !== null && afterToggleOff !== null
      ? meanAbsDiff(beforeEffect, afterToggleOff)
      : -1;
  check(
    "preview returns to the un-effected frame after toggle-off",
    offMad < 0.5,
    `MAD=${offMad.toFixed(3)}`,
  );

  // --- 3. Transitions tab: 9 working types, Push renders -------------
  await page.getByRole("tab", { name: "Transitions tab" }).click();
  await page.waitForTimeout(300);
  const transitionAddCount = await page.locator('[data-testid^="transition-add-"]:not([disabled])').count();
  check("Transitions tab lists 9 working transitions", transitionAddCount === 9, `${transitionAddCount} enabled Add buttons`);
  check(
    "Glitch stays listed but disabled with its reason (not a working preset)",
    (await page.getByTestId("transition-add-glitch").isDisabled()) &&
      (await page.getByText("needs per-slice displacement").count()) >= 1,
  );
  check(
    "transition tiles carry descriptions",
    (await page.getByText("The next clip pushes the old one off screen").count()) === 1 &&
      (await page.getByText("Dips to black, then back up on the next clip").count()) === 1 &&
      (await page.getByText("Opens like a camera iris onto the next clip").count()) === 1,
  );
  await page.screenshot({ path: `${SHOTS}/fix3-transitions-tab-1280x800.png` });
  // Baseline frame at 31.5 s inside the B-roll -> Drone transition
  // window, then add a 1 s Push transition and read the same instant
  // again.
  // NOTE: neither boundary midpoint is usable for a pixel check —
  // at 16.8 s the Title card (T1, zIndex 3, 10.8–24 s) and at
  // 31.2 s the V2 Overlay (zIndex 2, 20.4–31.2 s) each draw
  // full-frame and opaque over both transition clips. The 1 s
  // window around 31.2 s runs to 31.7 s, past the Overlay's end,
  // so 31.5 s (progress 0.8) shows only the two transition layers.
  // Ruler seeks deselect, so re-select B-roll after each seek.
  await seekToSeconds(31.5);
  const beforeTransition = await programPixels();
  // Select "B-roll city" on V1 (18–31.2 s); it has Drone after it.
  await selectTimelineClip(25, 132);
  await page.getByRole("tab", { name: "Transitions tab" }).click();
  await page.waitForTimeout(300);
  await page.getByTestId("transition-add-push").click();
  await page.waitForTimeout(500);
  check(
    "Push transition appears in the on-timeline list",
    (await page.getByText("Push · 1.0s", { exact: false }).count()) >= 1,
  );
  // Re-seeking to the same instant is a state no-op, so the preview
  // may keep the old frame: seek away first, then back to 31.5 s to
  // force a redraw with the transition in the frame plan.
  await seekToSeconds(10);
  await seekToSeconds(31.5);
  const afterTransition = await programPixels();
  const transitionMad =
    beforeTransition !== null && afterTransition !== null
      ? meanAbsDiff(beforeTransition, afterTransition)
      : -1;
  check(
    "Push transition renders at its midpoint (preview pixels change)",
    transitionMad > 2,
    `MAD=${transitionMad.toFixed(2)}`,
  );

  // --- 4. Animation surfaces in the Effects tab ------------------------
  // Select the Title card text clip on T1 (lane y 24..60, centre 42; 10.8–24 s).
  await selectTimelineClip(15, 42);
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  check(
    "Effects tab shows text-animation chips for a text clip",
    (await page.getByTestId("text-animation-typewriter").count()) === 1 &&
      (await page.getByTestId("text-animation-bounce").count()) === 1,
  );
  await page.getByTestId("text-animation-typewriter").click();
  await page.waitForTimeout(400);
  check(
    "Typewriter animation applies to the text clip",
    (await page.getByTestId("text-animation-typewriter").getAttribute("aria-pressed")) === "true",
  );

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
