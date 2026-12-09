/* Step 10 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step10.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 10 "Done when" on the seed project (sample clips
 * only, no real media needed):
 *  a. keyframes — add two opacity keyframes through the Inspector,
 *     verify the property animates in the preview render;
 *  b. speed/reverse/freeze — Rate, Reverse, Freeze through the
 *     Inspector, verified in the project model;
 *  c. text engine — add a title clip, edit its text, verify it
 *     renders in the preview;
 *  d. transitions — add a Dissolve between two V1 clips, verify it
 *     is in the project and both clips render at the midpoint;
 *  e. adjustments + .cube LUTs — import a real .cube file, verify
 *     the pixels change;
 *  f. preview vs export match — a frozen clip + title + LUT frame
 *     rendered by the preview path is compared pixel-by-pixel with
 *     the same frame extracted from a real export (same compositor
 *     path, so they must match up to encoder loss).
 * Glitch is checked as honestly disabled; Zoom Blur is implemented.
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const DIR = "/tmp/k3ycut-step10";
const DOWNLOADS = `${DIR}/downloads`;
const LUT_FILE = `${DIR}/invert-red.cube`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function ffprobe(file) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
    { encoding: "utf8" },
  );
  return JSON.parse(out);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  colorScheme: "dark",
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const renderFrame = (timeUs, w, h) =>
  page.evaluate(([t, width, height]) => window.__k3ycutRenderFrame(t, width, height), [timeUs, w, h]);
const clipsOnTrack = (project, trackId) =>
  project.tracks.find((t) => t.id === trackId)?.clips ?? [];

/** Click the ruler at a time (seconds) to scrub the playhead there. */
async function scrubTo(seconds) {
  const canvas = page.locator("canvas[data-testid='timeline-canvas']");
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("timeline canvas has no bounding box");
  const x = Math.min(box.width - 4, Math.max(4, seconds * 16 + 2));
  await page.mouse.click(box.x + x, box.y + 12);
  await page.waitForTimeout(300);
}

/** Click a clip in the V1 lane at a time (seconds). */
async function clickV1ClipAt(seconds) {
  const canvas = page.locator("canvas[data-testid='timeline-canvas']");
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("timeline canvas has no bounding box");
  const x = Math.min(box.width - 4, Math.max(4, seconds * 16 + 2));
  await page.mouse.click(box.x + x, box.y + 132);
  await page.waitForTimeout(300);
}

/** Mean absolute per-channel pixel difference between two renders. */
function meanPixelDiff(a, b) {
  if (a.pixels.length !== b.pixels.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.pixels.length; i += 1) sum += Math.abs(a.pixels[i] - b.pixels[i]);
  return sum / a.pixels.length;
}

function serveDir(dir, port) {
  const server = createServer(async (req, res) => {
    const name = decodeURIComponent((req.url ?? "/").slice(1));
    const file = path.join(dir, name);
    if (!name || name.includes("..") || !existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const type = name.endsWith(".png")
      ? "image/png"
      : name.endsWith(".mp4")
        ? "video/mp4"
        : "application/octet-stream";
    const { size } = await import("node:fs").then((fs) => fs.promises.stat(file));
    const range = req.headers.range;
    if (range !== undefined) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = match !== null ? Number(match[1]) : 0;
      const end = match !== null && match[2] !== "" ? Number(match[2]) : size - 1;
      res.writeHead(206, {
        "Content-Type": type,
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
      });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

rmSync(DOWNLOADS, { recursive: true, force: true });
mkdirSync(DOWNLOADS, { recursive: true });
// A real .cube LUT: invert red only (2x2x2, exact mapping).
writeFileSync(LUT_FILE, `TITLE "Invert red"
LUT_3D_SIZE 2
1.0 0.0 0.0
0.0 0.0 0.0
1.0 1.0 0.0
0.0 1.0 0.0
1.0 0.0 1.0
0.0 0.0 1.0
1.0 1.0 1.0
0.0 1.0 1.0
`);

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 1. Text engine: add a title clip at the playhead (0 s) -----------
  await page.keyboard.press("Home");
  await page.waitForTimeout(200);
  await page.getByRole("tab", { name: "Text tab" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /Add title clip/ }).click();
  await page.waitForTimeout(400);
  let project = await getProject();
  let t1 = clipsOnTrack(project, "T1");
  check("Title clip added on T1 (5 s at the playhead)", t1.length === 2 && t1[0].text !== undefined,
    `t1 clips=${t1.length} text=${t1[0]?.text?.text}`);
  // The Inspector's Text section edits the selected title clip.
  await page.getByLabel("Text clip content").fill("K3yCut Test");
  await page.waitForTimeout(300);
  project = await getProject();
  t1 = clipsOnTrack(project, "T1");
  check("Title text edited in the Inspector", t1[0]?.text?.text === "K3yCut Test");
  await scrubTo(2);
  const textFrame = await renderFrame(2_000_000);
  const noTextFrame = await renderFrame(6_000_000);
  check("Text clip renders in the preview (frame differs from a no-text time)",
    meanPixelDiff(textFrame, noTextFrame) > 1,
    `meanDiff=${meanPixelDiff(textFrame, noTextFrame).toFixed(2)}`);
  await page.screenshot({ path: `${SHOTS}/step10-text-1280x800.png` });

  // --- 2. Keyframes: two opacity keyframes on Interview A -----------------
  await clickV1ClipAt(5);
  await page.waitForTimeout(200);
  check("Clicking the V1 clip selects it (Inspector edits Interview A)",
    (await page.getByText(/Editing “Interview A”/).count()) === 1);
  // Inspector: expand the Animation section, add a keyframe at the playhead.
  await page.getByRole("button", { name: "Animation", exact: true }).click();
  await page.waitForTimeout(300);
  // Baseline renders before any keyframes (the mock frame's bars move
  // with source time, so the animation check compares against these).
  const baselineEarly = await renderFrame(6_000_000);
  const baselineLate = await renderFrame(9_000_000);
  await page.getByRole("button", { name: /Add at playhead/ }).click();
  await page.waitForTimeout(300);
  project = await getProject();
  let v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  check("First opacity keyframe added at the playhead",
    (v1clip?.keyframes ?? []).length === 1, JSON.stringify(v1clip?.keyframes));
  // Second keyframe at 12 s, value 20.
  await scrubTo(12);
  await clickV1ClipAt(5);
  await page.getByRole("button", { name: /Add at playhead/ }).click();
  await page.waitForTimeout(300);
  const valueInputs = page.locator('input[aria-label^="Keyframe value"]');
  check("Two keyframe rows are listed", (await valueInputs.count()) === 2);
  await valueInputs.nth(1).fill("20");
  await page.waitForTimeout(300);
  project = await getProject();
  v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  check("Second keyframe value set to 20",
    (v1clip?.keyframes ?? []).length === 2 &&
    (v1clip?.keyframes ?? []).some((k) => k.value === 20),
    JSON.stringify(v1clip?.keyframes));
  // The property animates in the preview: opacity 100 -> 20 fades the frame.
  // Compared against the pre-keyframe baselines at the same times (the
  // mock frame's bars move with source time, so an absolute comparison
  // would be confounded). At 6 s the opacity is ~69%, at 9 s ~45%.
  const early = await renderFrame(6_000_000);
  const late = await renderFrame(9_000_000);
  console.log(`KEYFRAME BRIGHTNESS: baseline 6s=${baselineEarly.meanBrightness.toFixed(1)} 9s=${baselineLate.meanBrightness.toFixed(1)} | keyframed 6s=${early.meanBrightness.toFixed(1)} 9s=${late.meanBrightness.toFixed(1)}`);
  check("Opacity animates in the preview (6 s frame dims to ~69%)",
    early.meanBrightness < baselineEarly.meanBrightness * 0.85,
    `ratio=${(early.meanBrightness / baselineEarly.meanBrightness).toFixed(2)}`);
  check("Opacity animates in the preview (9 s frame dims to ~45%)",
    late.meanBrightness < baselineLate.meanBrightness * 0.7,
    `ratio=${(late.meanBrightness / baselineLate.meanBrightness).toFixed(2)}`);
  await page.screenshot({ path: `${SHOTS}/step10-keyframes-1280x800.png` });

  // --- 3. Speed: rate, reverse, freeze -------------------------------------
  await page.getByRole("button", { name: "Speed", exact: true }).click();
  await page.waitForTimeout(300);
  await page.locator('input[aria-label="Rate"]').fill("200");
  await page.waitForTimeout(300);
  project = await getProject();
  v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  check("Rate 200% writes a speed point", v1clip?.speedCurve?.[0]?.rate === 200,
    JSON.stringify(v1clip?.speedCurve));
  await page.locator('input[aria-label="Reverse clip"]').check();
  await page.waitForTimeout(200);
  project = await getProject();
  v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  check("Reverse flag set on the clip", v1clip?.reverse === true);
  await page.locator('input[aria-label="Reverse clip"]').uncheck();
  await page.locator('input[aria-label="Freeze frame"]').check();
  await page.waitForTimeout(200);
  project = await getProject();
  v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  check("Freeze frame flag set on the clip", v1clip?.freezeFrame === true);

  // --- 4. Transitions: Dissolve between Interview A and B-roll -------------
  await page.getByRole("tab", { name: "Transitions tab" }).click();
  await page.waitForTimeout(300);
  check("Glitch is listed as disabled with its reason",
    (await page.locator("text=per-slice displacement").count()) >= 1);
  await page.locator("li", { hasText: "Dissolve" }).first()
    .getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(400);
  project = await getProject();
  check("Dissolve transition added between the two V1 clips",
    (project.transitions ?? []).length === 1 &&
    project.transitions[0].shaderId === "dissolve",
    JSON.stringify(project.transitions));
  const midTransition = await renderFrame(16_800_000);
  const preTransition = await renderFrame(15_000_000);
  check("Both clips render at the Dissolve midpoint (frame differs from pre-transition)",
    meanPixelDiff(midTransition, preTransition) > 1,
    `meanDiff=${meanPixelDiff(midTransition, preTransition).toFixed(2)}`);
  await scrubTo(16.8);
  await page.screenshot({ path: `${SHOTS}/step10-transition-1280x800.png` });

  // --- 5. LUT: import a real .cube file ------------------------------------
  // Frame at 2 s before the LUT (frozen clip + title, no LUT yet).
  const beforeLut = await renderFrame(2_000_000);
  // The ruler scrub in step 4 deselected the clip, and the LUT import
  // needs a selected clip — re-select Interview A first.
  await clickV1ClipAt(5);
  await page.getByRole("tab", { name: "Filters/LUTs tab" }).click();
  await page.waitForTimeout(300);
  await page.locator('input[accept=".cube"]').last().setInputFiles(LUT_FILE);
  await page.waitForTimeout(500);
  check("LUT import reports success",
    (await page.locator("text=applied to").count()) >= 1);
  project = await getProject();
  v1clip = clipsOnTrack(project, "V1").find((c) => c.id === "clip-v1-1");
  const lutEffect = (v1clip?.effects ?? []).find((e) => e.shaderId === "lut");
  check("LUT effect stored on the clip (cube text in the project)",
    lutEffect !== undefined && typeof lutEffect.params.cubeText === "string" &&
    lutEffect.params.cubeText.includes("LUT_3D_SIZE 2"));
  const afterLut = await renderFrame(2_000_000);
  check("The LUT visibly changes the frame",
    meanPixelDiff(beforeLut, afterLut) > 5,
    `meanDiff=${meanPixelDiff(beforeLut, afterLut).toFixed(2)}`);
  await scrubTo(2);
  await page.screenshot({ path: `${SHOTS}/step10-lut-1280x800.png` });

  // --- 6. Preview vs export match ------------------------------------------
  // 2 s in/out range (1–3 s): frozen clip + title + red-inverting LUT.
  await scrubTo(1);
  await page.keyboard.press("i");
  await page.waitForTimeout(200);
  await scrubTo(3);
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  const previewPng = await renderFrame(2_000_000, 1920, 1080);
  writeFileSync(`${DIR}/preview.png`, Buffer.from(previewPng.dataUrl.split(",")[1], "base64"));
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  await exportButton.click();
  await page.waitForTimeout(500);
  await page.getByRole("radio", { name: "In–Out range" }).click();
  await page.waitForTimeout(300);
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator('[data-testid="export-start"]').click();
  const download = await downloadPromise;
  const suggestedName = download.suggestedFilename();
  const outFile = path.join(DOWNLOADS, suggestedName);
  await download.saveAs(outFile);
  await page.waitForTimeout(500);
  const probe = ffprobe(outFile);
  const videoStream = probe.streams.find((s) => s.codec_type === "video");
  console.log(`FFPROBE: container=${probe.format.format_name} video=${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height} duration=${probe.format.duration}s`);
  check("Exported file is 1920×1080 video",
    videoStream?.width === 1920 && videoStream?.height === 1080,
    `${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height}`);
  // Same timeline time, from the exported file: 1 s into the 2 s range.
  execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", "1.0", "-i", outFile, "-frames:v", "1", `${DIR}/frame.png`]);
  const server = await serveDir(DIR, 4181);
  try {
    const comparePage = await context.newPage();
    await comparePage.goto("http://127.0.0.1:4181/preview.png", { waitUntil: "load" });
    const diff = await comparePage.evaluate(async () => {
      const load = (src) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`could not load ${src}`));
        img.src = src;
      });
      const imgA = await load("http://127.0.0.1:4181/preview.png");
      const imgB = await load("http://127.0.0.1:4181/frame.png");
      const canvas = document.createElement("canvas");
      canvas.width = imgA.width;
      canvas.height = imgA.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(imgA, 0, 0);
      const dataA = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(imgB, 0, 0, canvas.width, canvas.height);
      const dataB = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0;
      let max = 0;
      for (let i = 0; i < dataA.length; i += 4) {
        const d = (Math.abs(dataA[i] - dataB[i]) + Math.abs(dataA[i + 1] - dataB[i + 1]) + Math.abs(dataA[i + 2] - dataB[i + 2])) / 3;
        sum += d;
        max = Math.max(max, d);
      }
      return { mean: sum / (dataA.length / 4), max };
    });
    console.log(`PREVIEW-vs-EXPORT: mean abs diff=${diff.mean.toFixed(2)} max=${diff.max.toFixed(1)} (0-255 scale)`);
    check("Export frame matches the preview frame (same compositor path)",
      diff.mean < 25, `mean abs diff=${diff.mean.toFixed(2)}`);
    await comparePage.close();
  } finally {
    server.close();
  }

  // --- 7. 1920×1080 screenshots --------------------------------------------
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step10-keyframes-1920x1080.png` });
  await scrubTo(2);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/step10-text-1920x1080.png` });
  await scrubTo(16.8);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/step10-transition-lut-1920x1080.png` });

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
