/* Fix-round-9 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix9.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the built-in LUT library end to end:
 *  1. Filters/LUTs lists ten named built-in looks plus custom import.
 *  2. Applying Cinematic Teal & Orange changes preview pixels;
 *     LUT strength 0% restores the plain frame and 50% differs
 *     from both 0% and 100%.
 *  3. Ctrl+S saves the built-in (id, intensity and full cube text)
 *     into the .k3y; reload + Open restores the active look, its
 *     50% strength and the same preview pixels.
 *  4. Clicking the active look removes it and restores the plain
 *     frame; Ctrl+Z brings it back.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const SAVE_PATH = "/tmp/k3ycut-fix9-save.k3y";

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
  acceptDownloads: true,
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

function meanAbsDiff(a, b) {
  const length = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < length; i += 1) sum += Math.abs(a[i] - b[i]);
  return length === 0 ? 0 : sum / length;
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

async function setSlider(ariaLabel, value) {
  await page.evaluate(
    ({ label, nextValue }) => {
      const slider = document.querySelector(`input[aria-label="${label}"]`);
      if (slider === null) return;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(slider, String(nextValue));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    },
    { label: ariaLabel, nextValue: value },
  );
  await page.waitForTimeout(600);
}

async function ensureLutStrengthSlider() {
  if ((await page.getByLabel("LUT strength").count()) > 0) return;
  // After reload the persisted Color workspace is already active,
  // so clicking it again does not re-expand the Inspector section.
  // Leave and re-enter the workspace, which is the user action
  // that expands Color; fall back to its header if needed.
  await page.getByRole("tab", { name: "Edit workspace" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("tab", { name: "Color workspace" }).click();
  await page.waitForTimeout(500);
  if ((await page.getByLabel("LUT strength").count()) === 0) {
    await page.locator("#inspector-color button").first().click();
  }
  await page.getByLabel("LUT strength").waitFor({ timeout: 5000 });
}

function lutEffect(project) {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === "clip-v1-1");
    const effect = clip?.effects.find(
      (candidate) => candidate.shaderId === "lut",
    );
    if (effect !== undefined) return effect;
  }
  return null;
}

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page
    .locator("canvas[data-testid='timeline-canvas']")
    .waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // Select Interview A and park the playhead inside it. A ruler
  // click deselects, so seek first and select second.
  await seekToSeconds(5);
  await selectTimelineClip(5, 132);
  await page.getByRole("tab", { name: "Filters/LUTs tab" }).click();
  await page.waitForTimeout(400);

  const builtInCount = await page
    .locator('[data-testid^="default-lut-"]')
    .count();
  check(
    "Filters/LUTs lists ten built-in LUTs",
    builtInCount === 10,
    `${builtInCount} looks`,
  );
  const builtInText = await page
    .locator('[aria-label="Built-in LUTs"]')
    .textContent();
  check(
    "built-in list names the starter looks with descriptions",
    builtInText !== null &&
      builtInText.includes("Cinematic Teal & Orange") &&
      builtInText.includes("Teal shadows, warm highlights") &&
      builtInText.includes("Vintage Film") &&
      builtInText.includes("Night Neon") &&
      builtInText.includes("Golden Hour"),
  );
  check(
    "custom .cube import remains available",
    await page.getByRole("button", { name: "Import .cube LUT…" }).isEnabled(),
  );
  await page.screenshot({ path: `${SHOTS}/fix9-default-luts-1280x800.png` });

  const baseline = await programPixels();
  const baselineAgain = await programPixels();
  const baselineMad =
    baseline !== null && baselineAgain !== null
      ? meanAbsDiff(baseline, baselineAgain)
      : -1;
  check(
    "preview is deterministic at a fixed playhead",
    baselineMad >= 0 && baselineMad < 0.5,
    `MAD=${baselineMad.toFixed(3)}`,
  );

  const cinematic = page.getByTestId("default-lut-cinematic-teal-orange");
  await cinematic.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="default-lut-cinematic-teal-orange"]')
        ?.getAttribute("aria-pressed") === "true",
    null,
    { timeout: 10000 },
  );
  await page.waitForTimeout(700);
  check("Cinematic Teal & Orange becomes active after clicking it", true);
  const fullStrength = await programPixels();
  const fullMad =
    baseline !== null && fullStrength !== null
      ? meanAbsDiff(baseline, fullStrength)
      : -1;
  check(
    "built-in LUT at 100% visibly changes preview pixels",
    fullMad > 1,
    `MAD=${fullMad.toFixed(2)}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix9-lut-applied-1280x800.png` });

  // The Inspector strength slider is the existing round-5 control.
  await page.getByRole("tab", { name: "Color workspace" }).click();
  await page.waitForTimeout(500);
  await ensureLutStrengthSlider();
  check(
    "Inspector Color section shows LUT strength for the built-in",
    (await page.getByLabel("LUT strength").count()) === 1,
  );
  await setSlider("LUT strength", 0);
  const zeroStrength = await programPixels();
  const zeroMad =
    baseline !== null && zeroStrength !== null
      ? meanAbsDiff(baseline, zeroStrength)
      : -1;
  check(
    "LUT strength 0% returns to the plain frame",
    zeroMad >= 0 && zeroMad < 0.5,
    `MAD=${zeroMad.toFixed(3)}`,
  );

  await setSlider("LUT strength", 50);
  const halfStrength = await programPixels();
  const halfVsPlain =
    baseline !== null && halfStrength !== null
      ? meanAbsDiff(baseline, halfStrength)
      : -1;
  const halfVsFull =
    fullStrength !== null && halfStrength !== null
      ? meanAbsDiff(fullStrength, halfStrength)
      : -1;
  check(
    "LUT strength 50% differs from the plain frame",
    halfVsPlain > 0.5,
    `MAD=${halfVsPlain.toFixed(2)}`,
  );
  check(
    "LUT strength 50% differs from 100%",
    halfVsFull > 0.5,
    `MAD=${halfVsFull.toFixed(2)}`,
  );

  // Save with the look at 50%, reload, and reopen the .k3y.
  const downloadPromise = page.waitForEvent("download", { timeout: 10000 });
  await page.keyboard.press("Control+s");
  const download = await downloadPromise;
  await download.saveAs(SAVE_PATH);
  const saved = JSON.parse(readFileSync(SAVE_PATH, "utf8"));
  const savedEffect = lutEffect(saved);
  check(
    "saved .k3y stores built-in id, 50% strength and full cube text",
    savedEffect?.params.builtInLutId === "cinematic-teal-orange" &&
      savedEffect?.params.intensity === 50 &&
      typeof savedEffect?.params.cubeText === "string" &&
      savedEffect.params.cubeText.includes('TITLE "Cinematic Teal & Orange"') &&
      savedEffect.params.cubeText.includes("LUT_3D_SIZE 17"),
    `cubeText=${String(savedEffect?.params.cubeText ?? "").length} chars`,
  );

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  check(
    "no recovery prompt after a clean save + reload",
    (await page
      .locator('[role="dialog"][aria-label="Recover autosave"]')
      .count()) === 0,
  );
  await page
    .locator('[data-testid="open-project-input"]')
    .setInputFiles(SAVE_PATH);
  await page.waitForTimeout(800);
  await seekToSeconds(5);
  await selectTimelineClip(5, 132);
  await page.getByRole("tab", { name: "Filters/LUTs tab" }).click();
  await page.waitForTimeout(400);
  check(
    "reopened project keeps the built-in LUT active",
    (await cinematic.getAttribute("aria-pressed")) === "true",
  );
  const reopenedPixels = await programPixels();
  const reopenedMad =
    halfStrength !== null && reopenedPixels !== null
      ? meanAbsDiff(halfStrength, reopenedPixels)
      : -1;
  check(
    "reopened project renders the same 50% LUT frame",
    reopenedMad >= 0 && reopenedMad < 0.5,
    `MAD=${reopenedMad.toFixed(3)}`,
  );
  await page.getByRole("tab", { name: "Color workspace" }).click();
  await page.waitForTimeout(500);
  await ensureLutStrengthSlider();
  check(
    "reopened LUT strength slider still reads 50%",
    (await page.getByLabel("LUT strength").inputValue()) === "50",
  );

  // Toggle off from the library, then undo.
  await page.getByRole("tab", { name: "Filters/LUTs tab" }).click();
  await page.waitForTimeout(300);
  await cinematic.click();
  await page.waitForTimeout(700);
  check(
    "clicking the active built-in removes it",
    (await cinematic.getAttribute("aria-pressed")) === "false",
  );
  const removedPixels = await programPixels();
  const removedMad =
    baseline !== null && removedPixels !== null
      ? meanAbsDiff(baseline, removedPixels)
      : -1;
  check(
    "removing the built-in restores the plain frame",
    removedMad >= 0 && removedMad < 0.5,
    `MAD=${removedMad.toFixed(3)}`,
  );
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(700);
  check(
    "Ctrl+Z restores the removed built-in LUT",
    (await cinematic.getAttribute("aria-pressed")) === "true",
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
