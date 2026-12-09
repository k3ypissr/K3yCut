/* Step 9 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step9.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 9 "Done when": a 3-clip, 2-track project exports
 * a playable file with correct audio — presets, pre-flight,
 * deterministic render loop, MediaRecorder (WebM) + offline audio
 * mix, percent/FPS/ETA, cancel with cleanup, and read-back
 * verification. The container/codec actually delivered is read
 * from the file with ffprobe and reported — never assumed.
 *
 * Note: this headless Chromium build cannot decode H.264, so the
 * test media is VP9/WebM + WAV — same constraint as verify-step8.
 * The audio clock needs autoplay allowed, hence the launch flag.
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createReadStream, existsSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const DIR = "/tmp/k3ycut-step9";
const DOWNLOADS = `${DIR}/downloads`;
const VIDEO = `${DIR}/k3ycut-step9-1080p.webm`; // 30 s, 1920x1080, VP9 + opus
const AUDIO = `${DIR}/k3ycut-step9-audio.wav`; // 30 s, PCM WAV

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
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
const getExportDebug = () => page.evaluate(() => window.__k3ycutExportDebug());
const assetByName = (project, name) => project.assets.find((a) => a.sourcePath === name);
const clipsOnTrack = (project, trackId) =>
  project.tracks.find((t) => t.id === trackId)?.clips ?? [];

async function waitForIndex(assetName, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const debug = await getMediaDebug();
    const project = await getProject();
    const asset = assetByName(project, assetName);
    if (asset !== undefined) {
      const state = debug.assets[asset.id];
      const running = debug.jobs.some(
        (j) => j.status === "running" && j.assetId === asset.id,
      );
      if (!running && state !== undefined) return { asset, state };
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`timed out waiting for indexing of ${assetName}`);
}

/** Lane centre-y inside the timeline canvas (ruler 24 + T1 36 + V2 48 + V1 48 + A1 48). */
const LANE_Y = { V1: 24 + 36 + 48 + 24, A1: 24 + 36 + 48 + 48 + 24 };

async function dragAssetToTimeline(assetName, laneY, xFraction) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("timeline dropzone has no bounding box");
  const x = Math.round(box.width * xFraction);
  const project = await getProject();
  const asset = assetByName(project, assetName);
  await page.evaluate(
    ({ assetId, dropX, dropY }) => {
      const el = document.querySelector('[data-testid="timeline-dropzone"]');
      const rect = el.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.setData("application/x-k3ycut-asset", assetId);
      el.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + dropX,
          clientY: rect.top + dropY,
          dataTransfer: dt,
        }),
      );
    },
    { assetId: asset.id, dropX: x, dropY: laneY },
  );
  await page.waitForTimeout(400);
}

/** Click the ruler at a time (seconds) to scrub the playhead there. */
async function scrubTo(seconds) {
  const canvas = page.locator("canvas[data-testid='timeline-canvas']");
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("timeline canvas has no bounding box");
  const x = Math.min(box.width - 4, Math.max(4, seconds * 16 + 2));
  await page.mouse.click(box.x + x, box.y + 12);
  await page.waitForTimeout(300);
}

/** Tiny static server so a fresh page can play a downloaded file over http. */
function serveDir(dir, port) {
  const server = createServer(async (req, res) => {
    const name = decodeURIComponent((req.url ?? "/").slice(1));
    const file = path.join(dir, name);
    if (!name || name.includes("..") || !existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const type = name.endsWith(".webm") || name.endsWith(".mp4")
      ? name.endsWith(".mp4") ? "video/mp4" : "video/webm"
      : name.endsWith(".wav")
        ? "audio/wav"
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

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 0. What can this browser record? ----------------------------------
  const caps = (await getExportDebug()).capabilities;
  console.log(`CAPABILITIES: mediaRecorder=${caps.mediaRecorder} webm=${JSON.stringify(caps.supportedMimeTypes)} webCodecs=${caps.webCodecsVideoEncoder} captureStream=${caps.canvasCaptureStream} offlineAudio=${caps.offlineAudioContext}`);
  check("Browser offers a MediaRecorder format", caps.supportedMimeTypes.length > 0,
    caps.supportedMimeTypes.join(", ") || "none");

  // --- 1. Export button is enabled and opens the panel -------------------
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  check("Title-bar Export button is enabled", await exportButton.isEnabled());
  await exportButton.click();
  await page.waitForTimeout(500);
  check("Export panel opens", (await page.locator('[data-testid="export-panel"]').count()) === 1);
  check("GIF preset is disabled with an honest reason",
    (await page.getByRole("radio", { name: "GIF" }).isDisabled()) &&
    (await page.locator("text=GIF export needs a dedicated encoder").count()) === 1);
  // The app starts with the seed project (6 sample clips), which is
  // exportable — sample clips render as generated frames, so
  // pre-flight passes here. The empty-timeline case is unit-tested.
  check("Pre-flight passes for the seed project",
    (await page.locator('[data-testid="export-preflight-ok"]').count()) === 1);
  await page.screenshot({ path: `${SHOTS}/step9-export-panel-1280x800.png` });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step9-export-panel-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  // Close the panel while building the project.
  await page.locator('[aria-label="Close export panel"]').click();
  await page.waitForTimeout(300);

  // --- 2. New empty project, import real 1080p video + audio ------------
  await page.locator('button:has-text("File")').first().click();
  await page.locator('text=New Project').first().click();
  await page.waitForTimeout(400);
  await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO);
  await page.waitForTimeout(800);
  const { asset: video } = await waitForIndex("k3ycut-step9-1080p.webm");
  check("1080p asset: 1920×1080, 30 s", video.width === 1920 && video.height === 1080 && video.durationUs >= 29_900_000 && video.durationUs <= 30_100_000,
    `${video.width}×${video.height} durationUs=${video.durationUs}`);
  await page.locator('[data-testid="import-input"]').setInputFiles(AUDIO);
  await page.waitForTimeout(800);
  const { asset: audio } = await waitForIndex("k3ycut-step9-audio.wav");
  check("Audio asset imported (30 s)", audio.mediaType === "audio" && audio.durationUs >= 29_900_000);

  // --- 3. 3-clip, 2-track project: V1 video ×2, A1 audio ------------------
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.waitForTimeout(400);
  await dragAssetToTimeline("k3ycut-step9-1080p.webm", LANE_Y.V1, 0.08);
  await dragAssetToTimeline("k3ycut-step9-audio.wav", LANE_Y.A1, 0.08);
  await dragAssetToTimeline("k3ycut-step9-1080p.webm", LANE_Y.V1, 0.5);
  const project = await getProject();
  const v1 = clipsOnTrack(project, "V1");
  const a1 = clipsOnTrack(project, "A1");
  check("V1 has two video clips", v1.length === 2, `starts=${v1.map((c) => c.timelineStartUs).join(",")}`);
  check("A1 has the audio clip", a1.length === 1 && a1[0].assetId === audio.id);
  check("3 clips on 2 tracks", v1.length + a1.length === 3);
  const firstStartSec = (v1[0].timelineStartUs ?? 0) / 1_000_000;

  // --- 4. In/out range: 3 s inside the first V1 clip -----------------------
  await scrubTo(firstStartSec + 1);
  await page.keyboard.press("i");
  await page.waitForTimeout(200);
  for (let n = 0; n < 3; n += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(60);
  }
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  const range = await getPlayback();
  check("In/out range is 3 s", range.outUs !== null && range.inUs !== null && range.outUs - range.inUs >= 2_900_000 && range.outUs - range.inUs <= 3_100_000,
    `inUs=${range.inUs} outUs=${range.outUs}`);

  // --- 5. Export panel: pre-flight passes, cover preview renders ----------
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await exportButton.click();
  await page.waitForTimeout(500);
  check("Pre-flight passes for the 3-clip project",
    (await page.locator('[data-testid="export-preflight-ok"]').count()) === 1);
  await page.getByRole("radio", { name: "In–Out range" }).click();
  await page.waitForTimeout(300);
  check("Range summary shows 90 frames at 30 fps for the 3 s in/out range",
    ((await page.locator('[data-testid="export-range-summary"]').textContent()) ?? "").includes("90 frames"));
  const codec = await page.locator('[data-testid="export-codec"]').inputValue();
  console.log(`CODEC SELECTED: ${codec}`);
  // Cover preview renders (debounced render of the range-start frame).
  await page.locator('[data-testid="cover-preview"]').waitFor({ timeout: 20000 });
  check("Cover-frame preview renders", true);

  // --- 6. Export the 3 s range: progress, download, read-back --------------
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator('[data-testid="export-start"]').click();
  await page.waitForTimeout(1500);
  const progressVisible = (await page.locator('[data-testid="export-progress"]').count()) === 1;
  check("Progress shows during export (percent/FPS/ETA)", progressVisible);
  if (progressVisible) {
    await page.screenshot({ path: `${SHOTS}/step9-export-progress-1280x800.png` });
  }
  const download = await downloadPromise;
  const suggestedName = download.suggestedFilename();
  const outFile = path.join(DOWNLOADS, suggestedName);
  await download.saveAs(outFile);
  await page.waitForTimeout(500);
  const done = await getExportDebug();
  console.log(`EXPORT RESULT: ${JSON.stringify(done.lastResult)}`);
  check("Export finished with a result", done.lastResult !== null);
  // What the browser actually delivered: this Chromium's
  // MediaRecorder offers bare video/mp4 first, so the file is an
  // MP4 container holding VP9 + Opus. The check follows the app's
  // own report instead of assuming WebM.
  const deliveredContainer = done.lastResult?.container ?? "?";
  const expectedExt = `.${deliveredContainer}`;
  check(`Exported file name ends ${expectedExt} (the format actually delivered)`,
    suggestedName.endsWith(expectedExt), suggestedName);
  await page.screenshot({ path: `${SHOTS}/step9-export-done-1280x800.png` });

  const probe = ffprobe(outFile);
  const videoStream = probe.streams.find((s) => s.codec_type === "video");
  const audioStream = probe.streams.find((s) => s.codec_type === "audio");
  const formatDuration = Number(probe.format.duration);
  console.log(`FFPROBE: container=${probe.format.format_name} video=${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height} audio=${audioStream?.codec_name} duration=${formatDuration}s size=${probe.format.size} bytes`);
  check("Exported file is MP4/VP9 1920×1080 (as probed, not assumed)",
    probe.format.format_name.includes("mp4") && videoStream?.codec_name === "vp9" && videoStream?.width === 1920 && videoStream?.height === 1080,
    `${probe.format.format_name} ${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height}`);
  check("Exported file has an audio stream", audioStream !== undefined,
    audioStream?.codec_name ?? "none");
  check("Exported duration is ~3 s (the in/out range)",
    Math.abs(formatDuration - 3) < 0.7, `${formatDuration}s`);
  check("Exported file is non-trivial in size", Number(probe.format.size) > 20_000,
    `${probe.format.size} bytes`);
  check("App read the duration back from the file", done.lastResult?.durationReadBack === true,
    `durationUs=${done.lastResult?.durationUs} readBack=${done.lastResult?.durationReadBack}`);
  check("App reports audio included", done.lastResult?.audioIncluded === true);
  // Real-time capture: the draw count is approximate (timer-paced),
  // but the recording length is exact — so this is a floor, not 90.
  check("Frames were rendered through the run (≥80 of 90)", (done.lastResult?.framesRendered ?? 0) >= 80,
    `framesRendered=${done.lastResult?.framesRendered}`);
  check("Export took about real time (3 s range, not 18 s)",
    (done.lastResult?.elapsedMs ?? 0) < 12000, `elapsedMs=${done.lastResult?.elapsedMs}`);

  // --- 7. The exported file plays in a fresh page --------------------------
  const server = await serveDir(DOWNLOADS, 4180);
  try {
    const playPage = await context.newPage();
    await playPage.setContent(
      `<video id="v" src="http://127.0.0.1:4180/${suggestedName}" muted playsinline></video>`,
    );
    await playPage.locator("#v").waitFor();
    await playPage.evaluate(() => new Promise((resolve, reject) => {
      const v = document.querySelector("#v");
      if (v.error !== null) {
        reject(new Error(`video error code ${v.error.code}`));
        return;
      }
      if (v.readyState >= 1 && Number.isFinite(v.duration)) {
        resolve();
        return;
      }
      v.addEventListener("loadedmetadata", () => resolve(), { once: true });
      v.addEventListener("error", () => reject(new Error(`video error code ${v.error?.code ?? "?"}`)), { once: true });
      setTimeout(() => reject(new Error(`loadedmetadata timeout (readyState=${v.readyState} error=${v.error?.code ?? "none"} networkState=${v.networkState})`)), 15000);
      // Restart loading after the listeners are attached, so an
      // error that fired before this evaluate is not missed.
      v.load();
    }));
    const playDuration = await playPage.evaluate(() => document.querySelector("#v").duration);
    check("Exported file loads in a video element", Number.isFinite(playDuration) && playDuration > 0,
      `duration=${playDuration}`);
    await playPage.evaluate(() => document.querySelector("#v").play());
    await playPage.waitForTimeout(1200);
    const currentTime = await playPage.evaluate(() => document.querySelector("#v").currentTime);
    check("Exported file actually plays (currentTime advances)", currentTime > 0.2,
      `currentTime=${currentTime}`);
    await playPage.close();
  } finally {
    server.close();
  }

  // --- 8. Cancel: start a full-timeline export, cancel it -------------------
  await page.locator('[aria-label="Close export panel"]').click();
  await page.waitForTimeout(300);
  await exportButton.click();
  await page.waitForTimeout(400);
  await page.getByRole("radio", { name: "Full timeline" }).click();
  await page.waitForTimeout(300);
  const resultBeforeCancel = (await getExportDebug()).lastResult;
  let cancelDownloaded = false;
  const cancelWatch = page.waitForEvent("download", { timeout: 5000 })
    .then(() => { cancelDownloaded = true; })
    .catch(() => undefined);
  await page.locator('[data-testid="export-start"]').click();
  await page.waitForTimeout(2000);
  check("Full-timeline export is running before cancel",
    (await page.locator('[data-testid="export-progress"]').count()) === 1);
  await page.locator('button:has-text("Cancel export")').click();
  await page.waitForTimeout(800);
  await cancelWatch;
  check("Cancel stops the export (no file downloaded)", cancelDownloaded === false);
  check("Panel returns to idle after cancel (Export button back)",
    (await page.locator('[data-testid="export-start"]').count()) === 1);
  const resultAfterCancel = (await getExportDebug()).lastResult;
  check("Cancel leaves no partial result behind",
    resultAfterCancel?.fileName === resultBeforeCancel?.fileName);

  // --- 9. Audio-only preset: WAV of the same 3 s range -----------------------
  await page.getByRole("radio", { name: "Audio only" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("radio", { name: "In–Out range" }).click();
  await page.waitForTimeout(300);
  const wavPromise = page.waitForEvent("download", { timeout: 60000 });
  await page.locator('[data-testid="export-start"]').click();
  const wavDownload = await wavPromise;
  const wavName = wavDownload.suggestedFilename();
  const wavFile = path.join(DOWNLOADS, wavName);
  await wavDownload.saveAs(wavFile);
  await page.waitForTimeout(300);
  check("Audio-only file is a .wav", wavName.endsWith(".wav"), wavName);
  const wavProbe = ffprobe(wavFile);
  const wavStream = wavProbe.streams[0];
  const wavDuration = Number(wavProbe.format.duration);
  console.log(`WAV: codec=${wavStream?.codec_name} sampleRate=${wavStream?.sample_rate} duration=${wavDuration}s`);
  check("WAV is 16-bit PCM with ~3 s duration",
    wavStream?.codec_name === "pcm_s16le" && Math.abs(wavDuration - 3) < 0.7,
    `${wavStream?.codec_name} ${wavDuration}s`);

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
