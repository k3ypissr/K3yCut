/* Fix-round-6 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix6.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Whole-clip animation speed multiplier (user picked "Speed
 * multiplier" over Loops count): Beat Zoom / Hard Shake / Slow Zoom
 * / Wobble / Pulse / Float / Shake run over the whole clip, so the
 * Motion duration dropdown does nothing for them. They now get a
 * Speed multiplier (0.5× / 1× / 2× / 3×) in the Inspector
 * Animation section's "Applied:" row, which re-tiles the preset's
 * keyframes — loops repeat faster, drifts finish earlier and hold.
 * The Motion dropdown is disabled while a whole-clip preset is
 * applied. Probe clip: "Interview A" (V1, 1.2–16.8 s, 15.6 s);
 * timeline 5.1 s = clip-local 3.9 s, where Beat Zoom is at 125%
 * (1×), 100% (2×) and 112.5% (0.5×).
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";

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

function meanAbsDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return n === 0 ? 0 : sum / n;
}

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

  // --- 1. Apply Beat Zoom; Motion dropdown disables --------------------
  await selectTimelineClip(6, 132);
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await page.getByTestId("trending-preset-beat-zoom").click();
  await page.waitForTimeout(600);
  check(
    "Beat Zoom tile is active after clicking it",
    (await page.getByTestId("trending-preset-beat-zoom").getAttribute("aria-pressed")) === "true",
  );
  const motion = page.getByLabel("Animation duration", { exact: true });
  check("Motion duration dropdown is disabled while Beat Zoom is applied", await motion.isDisabled());
  check(
    "Motion dropdown tooltip points at the Inspector speed control",
    (await motion.getAttribute("title")) ===
      "Whole-clip motions don't use a duration — change their speed with the Speed multiplier in the Inspector's Animation section.",
  );

  // --- 2. Inspector shows the Applied row + multiplier -----------------
  // Selecting the clip auto-expanded the Animation section, so the
  // row is visible without opening anything collapsed.
  check(
    "Inspector shows the Applied: Beat Zoom row",
    (await page.getByText("Applied: Beat Zoom").count()) >= 1,
  );
  const speed = page.getByLabel("Whole-clip animation speed");
  check("Inspector shows the whole-clip Speed multiplier select", (await speed.count()) === 1);
  check(
    "multiplier starts at 1×",
    (await speed.inputValue()) === "1",
    `value=${await speed.inputValue()}`,
  );
  check(
    "Animation section header carries the Beat Zoom · 1× badge",
    (await page.getByText("Beat Zoom · 1×").count()) >= 1,
  );
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/fix6-speed-multiplier-1280x800.png` });

  // --- 3. Pixel proof: 1× vs 2× vs 0.5× at timeline 5.1 s --------------
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await seekToSeconds(5.1);
  await selectTimelineClip(5.1, 132);
  const frame1x = await programPixels();
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  await page.getByLabel("Whole-clip animation speed").selectOption("2");
  await page.waitForTimeout(600);
  check(
    "badge updates to Beat Zoom · 2× after changing the multiplier",
    (await page.getByText("Beat Zoom · 2×").count()) >= 1,
  );
  check(
    "Beat Zoom tile stays active at 2× (re-timed, not lost)",
    (await page.getByTestId("trending-preset-beat-zoom").getAttribute("aria-pressed")) === "true",
  );
  const frame2x = await programPixels();
  const mad12 =
    frame1x !== null && frame2x !== null ? meanAbsDiff(frame1x, frame2x) : -1;
  check("2× Beat Zoom changes the frame at the same playhead time", mad12 > 0.5, `MAD=${mad12.toFixed(2)}`);
  await page.screenshot({ path: `${SHOTS}/fix6-multiplier-applied-1280x800.png` });
  await page.getByLabel("Whole-clip animation speed").selectOption("0.5");
  await page.waitForTimeout(600);
  const frameHalf = await programPixels();
  const mad1h =
    frame1x !== null && frameHalf !== null ? meanAbsDiff(frame1x, frameHalf) : -1;
  const mad2h =
    frame2x !== null && frameHalf !== null ? meanAbsDiff(frame2x, frameHalf) : -1;
  check("0.5× Beat Zoom differs from 1× at the same playhead time", mad1h > 0.5, `MAD=${mad1h.toFixed(2)}`);
  check("0.5× Beat Zoom differs from 2× at the same playhead time", mad2h > 0.5, `MAD=${mad2h.toFixed(2)}`);
  await page.getByLabel("Whole-clip animation speed").selectOption("1");
  await page.waitForTimeout(600);
  const frame1xAgain = await programPixels();
  const mad11 =
    frame1x !== null && frame1xAgain !== null ? meanAbsDiff(frame1x, frame1xAgain) : -1;
  check("back to 1× restores the exact 1× frame", mad11 < 0.5, `MAD=${mad11.toFixed(3)}`);

  // --- 4. Slow Zoom (drift) finishes early at 2× -----------------------
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await page.getByTestId("trending-preset-beat-zoom").click();
  await page.waitForTimeout(400);
  await page.getByTestId("trending-preset-ken-burns").click();
  await page.waitForTimeout(600);
  check(
    "Slow Zoom tile is active after clicking it",
    (await page.getByTestId("trending-preset-ken-burns").getAttribute("aria-pressed")) === "true",
  );
  check(
    "drift note says it finishes early and holds the end frame",
    (await page.getByText("The drift finishes earlier and holds the end frame").count()) >= 1,
  );
  // Clip-local 7.8 s (timeline 9.0 s): 1× is ~107.5% scale, 2× has
  // already finished and holds 115%. (9.0 s, not later: the T1
  // Title card covers V1 from 10.8 s, so a later probe would see
  // the title card instead of the clip — the fix-3 trap.)
  await seekToSeconds(9.0);
  await selectTimelineClip(9.0, 132);
  const ken1x = await programPixels();
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  await page.getByLabel("Whole-clip animation speed").selectOption("2");
  await page.waitForTimeout(600);
  const ken2x = await programPixels();
  const kenMad = ken1x !== null && ken2x !== null ? meanAbsDiff(ken1x, ken2x) : -1;
  check("Slow Zoom 2× changes the frame late in the clip", kenMad > 0.5, `MAD=${kenMad.toFixed(2)}`);
  // Toggle off at 2× removes it (not re-apply at 1×), and the
  // Motion dropdown is enabled again.
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await page.getByTestId("trending-preset-ken-burns").click();
  await page.waitForTimeout(400);
  check(
    "clicking the active Slow Zoom tile at 2× removes it",
    (await page.getByTestId("trending-preset-ken-burns").getAttribute("aria-pressed")) === "false",
  );
  check(
    "Motion duration dropdown is enabled again with nothing applied",
    await page.getByLabel("Animation duration", { exact: true }).isEnabled(),
  );

  // --- 5. Entrance presets still use the Motion duration ---------------
  await page.getByTestId("animation-preset-zoom-in").click();
  await page.waitForTimeout(600);
  await page.getByLabel("Animation duration", { exact: true }).selectOption("2");
  await page.waitForTimeout(600);
  check(
    "Zoom In stays active after Motion 1 s → 2 s (entrance behaviour unchanged)",
    (await page.getByTestId("animation-preset-zoom-in").getAttribute("aria-pressed")) === "true",
  );

  // --- Errors -----------------------------------------------------------
  check("no page errors or console errors during the run", errors.length === 0, errors.join(" | ").slice(0, 300));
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
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
}
