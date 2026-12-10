/* Fix-round-5 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix5.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Part A — Trending / Reels-style animation presets: 10 keyframe
 * presets + Speed Ramp in the Effects tab Trending section. Beat
 * Zoom, Ken Burns and Speed Ramp each visibly change the preview
 * pixels; toggling Beat Zoom off restores the frame exactly.
 * Part B — customization: the Motion duration control re-times an
 * applied animation (tile stays active, keyframes move); the
 * Inspector Color section's Effect strength slider scales an
 * applied preset (Vivid 100% vs 0% changes the frame, 0%
 * equals the no-effect frame).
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

/** Set a range slider the way a user drags it (native setter + input event). */
async function setSlider(ariaLabel, value) {
  await page.evaluate(
    ({ label, v }) => {
      const slider = document.querySelector(`input[aria-label="${label}"]`);
      if (slider === null) return;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(slider, String(v));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    },
    { label: ariaLabel, v: value },
  );
  await page.waitForTimeout(500);
}

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // --- A1. Trending section lists 10 presets + Speed Ramp ----------
  // Select "Interview A" first (V1, clip 1.2–16.8 s).
  await selectTimelineClip(6, 132);
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  const trendingCount = await page.locator('[data-testid^="trending-preset-"]').count();
  check("Effects tab Trending section lists 11 tiles (10 presets + Speed Ramp)", trendingCount === 11, `${trendingCount} tiles`);
  const trendingNames = await page.locator('[data-testid^="trending-preset-"]').allTextContents();
  check(
    "Trending tiles include Beat Zoom, Slow Zoom, Speed Ramp",
    trendingNames.join("|").includes("Beat Zoom") &&
      trendingNames.join("|").includes("Slow Zoom") &&
      trendingNames.join("|").includes("Speed Ramp"),
    trendingNames.map((t) => t.split("\n")[0]).join(", "),
  );
  await page.getByTestId("trending-preset-beat-zoom").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/fix5-trending-presets-1280x800.png` });

  // --- A2. Beat Zoom changes the preview mid-clip --------------------
  // Beat Zoom pulses scale to 125% at 25% of the clip (clip-local
  // 3.9 s = timeline 5.1 s).
  await seekToSeconds(5.1);
  await selectTimelineClip(5.1, 132);
  const beatBaseline = await programPixels();
  await page.getByTestId("trending-preset-beat-zoom").click();
  await page.waitForTimeout(600);
  check(
    "Beat Zoom tile is active after clicking it",
    (await page.getByTestId("trending-preset-beat-zoom").getAttribute("aria-pressed")) === "true",
  );
  const beatAfter = await programPixels();
  const beatMad =
    beatBaseline !== null && beatAfter !== null ? meanAbsDiff(beatBaseline, beatAfter) : -1;
  check(
    "applying Beat Zoom visibly changes the preview pixels mid-clip",
    beatMad > 2,
    `MAD=${beatMad.toFixed(2)}`,
  );

  // --- A3. Toggle off restores the frame ------------------------------
  await page.getByTestId("trending-preset-beat-zoom").click();
  await page.waitForTimeout(600);
  check(
    "clicking the active Beat Zoom tile again removes it",
    (await page.getByTestId("trending-preset-beat-zoom").getAttribute("aria-pressed")) === "false",
  );
  const beatOff = await programPixels();
  const offMad =
    beatBaseline !== null && beatOff !== null ? meanAbsDiff(beatBaseline, beatOff) : -1;
  check(
    "preview returns to the un-animated frame after toggle-off",
    offMad < 0.5,
    `MAD=${offMad.toFixed(3)}`,
  );

  // --- A4. Ken Burns slow zoom -----------------------------------------
  // Scale drifts 100% -> 115% over the whole clip; at clip-local
  // 7.8 s (timeline 9.0 s) it is ~107.5%.
  await seekToSeconds(9.0);
  await selectTimelineClip(9.0, 132);
  const kenBaseline = await programPixels();
  await page.getByTestId("trending-preset-ken-burns").click();
  await page.waitForTimeout(600);
  const kenAfter = await programPixels();
  const kenMad =
    kenBaseline !== null && kenAfter !== null ? meanAbsDiff(kenBaseline, kenAfter) : -1;
  check(
    "applying Slow Zoom (Ken Burns) visibly changes the preview mid-clip",
    kenMad > 0.5,
    `MAD=${kenMad.toFixed(2)}`,
  );
  await page.getByTestId("trending-preset-ken-burns").click();
  await page.waitForTimeout(400);

  // --- A5. Speed Ramp writes a real speed curve ------------------------
  await page.getByTestId("trending-preset-speed-ramp").click();
  await page.waitForTimeout(600);
  check(
    "Speed Ramp tile is active after clicking it",
    (await page.getByTestId("trending-preset-speed-ramp").getAttribute("aria-pressed")) === "true",
  );
  // The Inspector Speed section shows the ramp's start rate (50%).
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  const speedExpanded = await page.evaluate(() => {
    const section = document.getElementById("inspector-speed");
    return section !== null && section.querySelector("input") !== null;
  });
  if (!speedExpanded) {
    // The section header is the section's own first button (there
    // are other "Speed" buttons in the app, so the role query is
    // ambiguous — target the header directly).
    await page.locator("#inspector-speed > button").click();
    await page.waitForTimeout(300);
  }
  const rateValue = await page.getByRole("spinbutton", { name: "Rate" }).inputValue();
  check(
    "Speed Ramp sets the clip rate to 50% at the start (Inspector Speed section)",
    rateValue === "50",
    `Rate=${rateValue}`,
  );
  // The ramp also changes which source frame shows at 9.0 s.
  const rampAfter = await programPixels();
  const rampMad =
    kenBaseline !== null && rampAfter !== null ? meanAbsDiff(kenBaseline, rampAfter) : -1;
  check(
    "Speed Ramp visibly changes the preview frame (source time shifts)",
    rampMad > 0.5,
    `MAD=${rampMad.toFixed(2)}`,
  );
  // Toggle off restores 100%.
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await page.getByTestId("trending-preset-speed-ramp").click();
  await page.waitForTimeout(400);
  check(
    "toggling Speed Ramp off restores it",
    (await page.getByTestId("trending-preset-speed-ramp").getAttribute("aria-pressed")) === "false",
  );

  // --- B1. Motion duration re-times the applied animation --------------
  await page.getByTestId("animation-preset-zoom-in").click();
  await page.waitForTimeout(600);
  check(
    "Zoom In is active at 1 s",
    (await page.getByTestId("animation-preset-zoom-in").getAttribute("aria-pressed")) === "true",
  );
  await page.getByLabel("Animation duration", { exact: true }).selectOption("2");
  await page.waitForTimeout(600);
  check(
    "changing Motion to 2 s keeps Zoom In active (re-timed, not lost)",
    (await page.getByTestId("animation-preset-zoom-in").getAttribute("aria-pressed")) === "true",
  );
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  const animExpanded = await page.evaluate(() => {
    const section = document.getElementById("inspector-animation");
    return section !== null && section.querySelector("select") !== null;
  });
  if (!animExpanded) {
    await page.locator("#inspector-animation > button").click();
    await page.waitForTimeout(300);
  }
  check(
    "Inspector shows the applied preset with its new speed",
    (await page.getByText("Applied: Zoom In").count()) >= 1,
  );
  const appliedDuration = await page.getByLabel("Applied animation duration").inputValue();
  check(
    "Inspector Speed control reads 2 s after the re-time",
    appliedDuration === "2",
    `duration=${appliedDuration}`,
  );
  await page.getByLabel("Animated property").selectOption("transform.scale");
  await page.waitForTimeout(300);
  const scaleRows = await page.evaluate(() => {
    const section = document.getElementById("inspector-animation");
    if (section === null) return [];
    return [...section.querySelectorAll("button[title^='Seek to this keyframe']")].map((b) =>
      b.textContent.trim(),
    );
  });
  check(
    "Scale keyframes moved to 0.00s and 2.00s after the re-time",
    scaleRows.includes("0.00s") && scaleRows.includes("2.00s"),
    scaleRows.join(", "),
  );
  // Clean up: remove the animation from the Inspector.
  await page.getByLabel("Remove Zoom In animation").click();
  await page.waitForTimeout(400);
  check(
    "Inspector Remove button takes the animation off the clip",
    (await page.getByText("Applied: Zoom In").count()) === 0,
  );

  // --- B2. Effect strength slider scales the applied preset ------------
  // Vivid (saturation +45, contrast +12) on Interview A, playhead at 6 s.
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  await seekToSeconds(6);
  await selectTimelineClip(6, 132);
  const noEffect = await programPixels();
  await page.getByTestId("effect-preset-vivid").click();
  await page.waitForTimeout(600);
  check(
    "Vivid tile is active after clicking it",
    (await page.getByTestId("effect-preset-vivid").getAttribute("aria-pressed")) === "true",
  );
  const fullStrength = await programPixels();
  const fullMad =
    noEffect !== null && fullStrength !== null ? meanAbsDiff(noEffect, fullStrength) : -1;
  check(
    "Vivid at 100% strength visibly changes the frame",
    fullMad > 2,
    `MAD=${fullMad.toFixed(2)}`,
  );
  // The Strength slider lives in the Inspector Color section.
  await page.getByRole("tab", { name: "Color workspace" }).click();
  await page.waitForTimeout(400);
  const colorExpanded = await page.evaluate(() => {
    const section = document.getElementById("inspector-color");
    return section !== null && section.querySelector("input") !== null;
  });
  if (!colorExpanded) {
    await page.locator("#inspector-color > button").click();
    await page.waitForTimeout(300);
  }
  check(
    "Inspector Color section shows the Effect strength slider",
    (await page.getByLabel("Effect strength").count()) === 1,
  );
  await page.screenshot({ path: `${SHOTS}/fix5-customize-1280x800.png` });
  await setSlider("Effect strength", 0);
  const zeroStrength = await programPixels();
  const zeroMad =
    noEffect !== null && zeroStrength !== null ? meanAbsDiff(noEffect, zeroStrength) : -1;
  check(
    "Strength 0% returns the frame to the no-effect pixels",
    zeroMad < 0.5,
    `MAD=${zeroMad.toFixed(3)}`,
  );
  const zeroVsFull =
    fullStrength !== null && zeroStrength !== null
      ? meanAbsDiff(fullStrength, zeroStrength)
      : -1;
  check(
    "Strength 0% vs 100% differ visibly (the slider does real work)",
    zeroVsFull > 2,
    `MAD=${zeroVsFull.toFixed(2)}`,
  );
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  check(
    "Vivid tile stays active at 0% strength (preset id kept)",
    (await page.getByTestId("effect-preset-vivid").getAttribute("aria-pressed")) === "true",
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
