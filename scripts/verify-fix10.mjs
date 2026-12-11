/* Fix-round-10 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix10.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks easier playhead control + the razor hover preview line:
 *  1. Ruler click jumps the playhead to the exact frame; dragging
 *     the playhead head scrubs with a timecode readout.
 *  2. Grabbing the playhead line in the lanes scrubs (the clip
 *     under it does not move); Snap pulls the playhead onto a
 *     clip edge.
 *  3. Razor hover shows a preview line at the exact frame; the
 *     click cuts at that same frame (asserted numerically).
 *  4. Touch razor: drag shows the preview, release cuts there.
 *  5. Switching tools clears the preview.
 *
 * Geometry: zoom is set to 400% (64 px/s, scroll 0), so canvas
 * x = seconds * 64. Seed clip Interview A spans 1.2–16.8 s on V1
 * (lane centre y = 24 ruler + 36 T1 + 48 V2 + 24 = 132).
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const PX_PER_SEC = 64; // 400% zoom
const V1_Y = 132;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
  );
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
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("vite preview did not start");
}

const preview = spawn("npm", ["run", "preview", "--", "--port", "4173"], {
  cwd: "/home/hatch/workspace/k3ycut",
  stdio: "ignore",
  detached: true,
});
const watchdog = setTimeout(
  () => {
    console.error("WATCHDOG: forcing exit after 25 minutes");
    process.exit(2);
  },
  25 * 60 * 1000,
);
watchdog.unref();

const errors = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  colorScheme: "light",
  hasTouch: true,
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

const playheadUs = () => page.evaluate(() => window.__k3ycutPlayheadUs);
const razorPreview = () =>
  page.evaluate(() => window.__k3ycutRazorPreview ?? null);
const timelineClips = () =>
  page.evaluate(() => window.__k3ycutTimelineClips ?? []);

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  await canvas.waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("timeline canvas has no bounding box");
  check("timeline canvas is wide enough for the test geometry", box.width > 560, `width=${Math.round(box.width)}`);

  // Zoom to 400% so a frame is ~2.13 px and targets are exact.
  await page.evaluate(() => {
    const slider = document.querySelector('input[aria-label="Timeline zoom"]');
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(slider, "400");
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForTimeout(500);

  const at = (seconds, y) => ({
    x: box.x + seconds * PX_PER_SEC,
    y: box.y + y,
  });

  // 1. Ruler click jumps to the exact frame (5.0 s = frame 150).
  let point = at(5, 12);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(300);
  check(
    "ruler click lands the playhead on the exact frame",
    (await playheadUs()) === 5_000_000,
    `playheadUs=${await playheadUs()}`,
  );

  // Cursor over the ruler is ew-resize.
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(200);
  const rulerCursor = await canvas.evaluate((el) => el.style.cursor);
  check("ruler hover cursor is ew-resize", rulerCursor === "ew-resize", rulerCursor);

  // 2. Drag the playhead head 5.0 s → 6.5 s (frame 195); screenshot
  // mid-drag so the head + timecode readout pill are visible.
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  point = at(6.5, 12);
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.waitForTimeout(300);
  check(
    "dragging the playhead head scrubs to 6.5 s",
    (await playheadUs()) === 6_500_000,
    `playheadUs=${await playheadUs()}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix10-playhead-1280x800.png` });
  await page.mouse.up();
  await page.waitForTimeout(200);

  // 3. Grab the playhead line in the V1 lane (over Interview A)
  // and drag 6.5 s → 7.5 s: playhead moves, clip does not.
  point = at(6.5, V1_Y);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  point = at(7.5, V1_Y);
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const interviewAfterLaneDrag = (await timelineClips()).find(
    (c) => c.id === "clip-v1-1",
  );
  check(
    "grabbing the playhead line in the lanes scrubs to 7.5 s",
    (await playheadUs()) === 7_500_000,
    `playheadUs=${await playheadUs()}`,
  );
  check(
    "lane playhead drag does not move the clip under it",
    interviewAfterLaneDrag?.startUs === 1_200_000,
    `startUs=${interviewAfterLaneDrag?.startUs}`,
  );

  // 4. Snap: ruler click 5 px right of the 1.2 s clip edge
  // (x = 76.8) snaps exactly onto the edge.
  await page.mouse.click(box.x + 82, box.y + 12);
  await page.waitForTimeout(300);
  check(
    "scrub snaps onto the clip edge when Snap is on",
    (await playheadUs()) === 1_200_000,
    `playheadUs=${await playheadUs()}`,
  );

  // 5. Razor hover preview: exact frame, then click cuts there.
  await page.getByRole("button", { name: "Razor tool (B)" }).click();
  await page.waitForTimeout(300);
  point = at(8, V1_Y);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(300);
  let previewState = await razorPreview();
  check(
    "razor hover shows a preview line at 8.0 s (frame 240)",
    previewState !== null &&
      previewState.clipId === "clip-v1-1" &&
      previewState.atUs === 8_000_000 &&
      previewState.frame === 240 &&
      previewState.x === 512,
    JSON.stringify(previewState),
  );
  const razorCursor = await canvas.evaluate((el) => el.style.cursor);
  check("razor hover cursor is crosshair", razorCursor === "crosshair", razorCursor);
  await page.screenshot({ path: `${SHOTS}/fix10-razor-preview-1280x800.png` });

  // Hover 2 px right: raw 8.03125 s frame-snaps to frame 241
  // (8,033,334 µs) — the preview must show that exact frame.
  await page.mouse.move(point.x + 2, point.y);
  await page.waitForTimeout(300);
  previewState = await razorPreview();
  check(
    "razor preview frame-snaps off-grid hovers (frame 241)",
    previewState !== null &&
      previewState.atUs === 8_033_334 &&
      previewState.frame === 241,
    JSON.stringify(previewState),
  );
  const previewAtUs = previewState?.atUs;
  await page.mouse.click(point.x + 2, point.y);
  await page.waitForTimeout(400);
  const clipsAfterCut = await timelineClips();
  const leftHalf = clipsAfterCut.find((c) => c.id === "clip-v1-1");
  const rightHalf = clipsAfterCut.find(
    (c) => c.trackId === "V1" && c.startUs === previewAtUs,
  );
  check(
    "click cuts exactly at the preview frame",
    rightHalf !== undefined &&
      leftHalf !== undefined &&
      leftHalf.startUs + leftHalf.durationUs === previewAtUs,
    `previewAtUs=${previewAtUs} rightStart=${rightHalf?.startUs} leftEnd=${leftHalf ? leftHalf.startUs + leftHalf.durationUs : "?"}`,
  );

  // 6. Switching tools clears the preview.
  point = at(9, V1_Y);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(300);
  check(
    "razor preview returns on hover after the cut",
    (await razorPreview()) !== null,
  );
  await page.getByRole("button", { name: "Select tool (V)" }).click();
  await page.waitForTimeout(300);
  check(
    "switching away from Razor clears the preview line",
    (await razorPreview()) === null,
  );

  // 7. Touch razor: undo the mouse cut, then touch-drag from
  // 6.0 s to 6.5 s — preview shows under the finger, release cuts.
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Razor tool (B)" }).click();
  await page.waitForTimeout(300);
  const cdp = await context.newCDPSession(page);
  const touchStart = at(6, V1_Y);
  const touchEnd = at(6.5, V1_Y);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: touchStart.x, y: touchStart.y, id: 1 }],
  });
  for (let i = 1; i <= 8; i += 1) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: touchStart.x + ((touchEnd.x - touchStart.x) * i) / 8,
          y: touchEnd.y,
          id: 1,
        },
      ],
    });
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(200);
  previewState = await razorPreview();
  check(
    "touch razor drag shows the preview at 6.5 s (frame 195)",
    previewState !== null &&
      previewState.atUs === 6_500_000 &&
      previewState.frame === 195,
    JSON.stringify(previewState),
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.waitForTimeout(400);
  const clipsAfterTouch = await timelineClips();
  const touchRight = clipsAfterTouch.find(
    (c) => c.trackId === "V1" && c.startUs === 6_500_000,
  );
  check(
    "touch release cuts exactly at the preview frame",
    touchRight !== undefined,
    `clips=${JSON.stringify(clipsAfterTouch.filter((c) => c.trackId === "V1"))}`,
  );
  check(
    "touch cut clears the preview line",
    (await razorPreview()) === null,
  );

  check(
    "no page errors or console errors during the run",
    errors.length === 0,
    errors.join(" | ").slice(0, 300),
  );
} catch (error) {
  console.error("VERIFY ERROR", error);
  results.push({ name: "script completed", ok: false, detail: String(error) });
} finally {
  await browser.close();
  try {
    process.kill(-preview.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
  const failed = results.filter((result) => !result.ok);
  console.log(
    `\n${results.length - failed.length}/${results.length} checks passed`,
  );
  if (failed.length > 0) process.exitCode = 1;
}
