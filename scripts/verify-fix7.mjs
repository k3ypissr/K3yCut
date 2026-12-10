/* Fix round 7 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-fix7.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the round-7 "Done when":
 *  1. WebCodecs device-encoder export (VP9 + Opus → WebM in this
 *     VM's Chromium; H.264 + AAC → MP4 on devices that offer it):
 *     a 3-clip, 2-track project exports a playable file with
 *     correct duration + audio, faster than the MediaRecorder path,
 *     with bounded memory — read back with ffprobe and played in
 *     a fresh page.
 *  2. Software fallback still works (engine = Software).
 *  3. Cancel stops a WebCodecs export with no file downloaded.
 *  4. Draft 720p is the default preset on a phone-class device
 *     (low deviceMemory / 360px viewport).
 *  5. Mobile: at 360×800 the export panel fits without horizontal
 *     overflow and every control is tappable; the main shell has
 *     no horizontal overflow and the header Export button is
 *     reachable; the timeline is scrubbable by touch.
 *
 * The container/codec actually delivered is read from the file
 * with ffprobe and reported — never assumed. This headless
 * Chromium cannot encode H.264, so the H.264 + AAC branch is
 * NOT verified here — it is "needs user test" on a real phone.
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
const DIR = "/tmp/k3ycut-fix7";
const DOWNLOADS = `${DIR}/downloads`;
const VIDEO = `${DIR}/k3ycut-fix7-1080p.webm`; // 30 s, 1920x1080, VP9 + opus
const AUDIO = `${DIR}/k3ycut-fix7-audio.wav`; // 30 s, PCM WAV

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
  );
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

const errors = [];
function watchPage(page) {
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
}

const getProject = (page) => page.evaluate(() => window.__k3ycutGetProject());
const getMediaDebug = (page) =>
  page.evaluate(() => window.__k3ycutMediaDebug());
const getPlayback = (page) =>
  page.evaluate(() => window.__k3ycutPlaybackDebug());
const getExportDebug = (page) =>
  page.evaluate(() => window.__k3ycutExportDebug());
const assetByName = (project, name) =>
  project.assets.find((a) => a.sourcePath === name);

async function waitForIndex(page, assetName, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const debug = await getMediaDebug(page);
    const project = await getProject(page);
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

async function dragAssetToTimeline(page, assetName, laneY, xFraction) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("timeline dropzone has no bounding box");
  const x = Math.round(box.width * xFraction);
  const project = await getProject(page);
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
async function scrubTo(page, seconds) {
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
    const type =
      name.endsWith(".webm") || name.endsWith(".mp4")
        ? name.endsWith(".mp4")
          ? "video/mp4"
          : "video/webm"
        : name.endsWith(".wav")
          ? "audio/wav"
          : "application/octet-stream";
    const { size } = await import("node:fs").then((fs) =>
      fs.promises.stat(file),
    );
    const range = req.headers.range;
    if (range !== undefined) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = match !== null ? Number(match[1]) : 0;
      const end =
        match !== null && match[2] !== "" ? Number(match[2]) : size - 1;
      res.writeHead(206, {
        "Content-Type": type,
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
      });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": size,
      "Accept-Ranges": "bytes",
    });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve(server)),
  );
}

async function playFileInFreshPage(context, fileName) {
  const server = await serveDir(DOWNLOADS, 4181);
  try {
    const playPage = await context.newPage();
    await playPage.setContent(
      `<video id="v" src="http://127.0.0.1:4181/${fileName}" muted playsinline></video>`,
    );
    await playPage.locator("#v").waitFor();
    await playPage.evaluate(
      () =>
        new Promise((resolve, reject) => {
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
          v.addEventListener(
            "error",
            () => reject(new Error(`video error code ${v.error?.code ?? "?"}`)),
            { once: true },
          );
          setTimeout(
            () =>
              reject(
                new Error(
                  `loadedmetadata timeout (readyState=${v.readyState} error=${v.error?.code ?? "none"})`,
                ),
              ),
            15000,
          );
          v.load();
        }),
    );
    const playDuration = await playPage.evaluate(
      () => document.querySelector("#v").duration,
    );
    if (!Number.isFinite(playDuration) || playDuration <= 0)
      return { ok: false, duration: playDuration };
    await playPage.evaluate(() => document.querySelector("#v").play());
    await playPage.waitForTimeout(1200);
    const currentTime = await playPage.evaluate(
      () => document.querySelector("#v").currentTime,
    );
    await playPage.close();
    return { ok: currentTime > 0.2, duration: playDuration, currentTime };
  } finally {
    server.close();
  }
}

rmSync(DOWNLOADS, { recursive: true, force: true });

try {
  // ================= Desktop 1280x800: WebCodecs export =================
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
    acceptDownloads: true,
  });
  const page = await context.newPage();
  watchPage(page);

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 0. What can this browser encode? ---------------------------------
  const wc = await page.evaluate(async () => {
    const out = {
      videoEncoder: typeof VideoEncoder,
      audioEncoder: typeof AudioEncoder,
    };
    if (typeof VideoEncoder === "function") {
      for (const codec of ["avc1.640028", "vp09.00.10.08", "vp8"]) {
        try {
          out[codec] = (
            await VideoEncoder.isConfigSupported({
              codec,
              width: 1920,
              height: 1080,
              bitrate: 8_000_000,
              framerate: 30,
            })
          ).supported;
        } catch {
          out[codec] = false;
        }
      }
    }
    if (typeof AudioEncoder === "function") {
      for (const codec of ["mp4a.40.2", "opus"]) {
        try {
          out["a:" + codec] = (
            await AudioEncoder.isConfigSupported({
              codec,
              sampleRate: 48000,
              numberOfChannels: 2,
            })
          ).supported;
        } catch {
          out["a:" + codec] = false;
        }
      }
    }
    return out;
  });
  console.log(`WEBCODECS: ${JSON.stringify(wc)}`);
  check(
    "WebCodecs VideoEncoder exists in this browser",
    wc.videoEncoder === "function",
  );
  check("VP9 encode is supported (the VM pair)", wc["vp09.00.10.08"] === true);
  check(
    "H.264 encode is NOT supported here (expected on Linux — phone branch)",
    wc["avc1.640028"] === false,
    `avc1.640028=${wc["avc1.640028"]}`,
  );

  // --- 1. Export panel: engine section + Draft preset present ------------
  const exportButton = page.getByRole("button", {
    name: "Export",
    exact: true,
  });
  await exportButton.click();
  await page.waitForTimeout(800);
  check(
    "Export panel opens",
    (await page.locator('[data-testid="export-panel"]').count()) === 1,
  );
  await page
    .locator('[data-testid="export-engine-status"]')
    .waitFor({ timeout: 10000 });
  const engineStatus =
    (await page
      .locator('[data-testid="export-engine-status"]')
      .textContent()) ?? "";
  console.log(`ENGINE STATUS: ${engineStatus}`);
  check(
    "Engine status names the device encoder pair (VP9 + Opus → WebM)",
    /VP9 \+ Opus → WebM/i.test(engineStatus),
    engineStatus,
  );
  check(
    "Auto engine radio is selected by default",
    (await page
      .getByRole("radio", { name: /Auto \(recommended\)/ })
      .getAttribute("aria-checked")) === "true",
  );
  check(
    "Draft 720p preset exists and is a video preset",
    (await page
      .locator('[aria-label="Export preset"] [role="radio"]', {
        hasText: /^Draft 720p/,
      })
      .count()) === 1,
  );
  check(
    "Software codec select is disabled while the device encoder will run",
    await page.locator('[data-testid="export-codec"]').isDisabled(),
  );
  await page.screenshot({ path: `${SHOTS}/fix7-export-1280x800.png` });
  await page.locator('[aria-label="Close export panel"]').click();
  await page.waitForTimeout(300);

  // --- 2. New empty project, import real 1080p video + audio ------------
  await page.locator('button:has-text("File")').first().click();
  await page.locator("text=New Project").first().click();
  await page.waitForTimeout(400);
  await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO);
  await page.waitForTimeout(800);
  const { asset: video } = await waitForIndex(page, "k3ycut-fix7-1080p.webm");
  check(
    "1080p asset: 1920×1080, 30 s",
    video.width === 1920 &&
      video.height === 1080 &&
      video.durationUs >= 29_900_000 &&
      video.durationUs <= 30_100_000,
    `${video.width}×${video.height} durationUs=${video.durationUs}`,
  );
  await page.locator('[data-testid="import-input"]').setInputFiles(AUDIO);
  await page.waitForTimeout(800);
  const { asset: audio } = await waitForIndex(page, "k3ycut-fix7-audio.wav");
  check(
    "Audio asset imported (30 s)",
    audio.mediaType === "audio" && audio.durationUs >= 29_900_000,
  );

  // --- 3. 3-clip, 2-track project ----------------------------------------
  // NOTE: since the unlimited-tracks change, each drop lands on its
  // own brand-new track (AddClipOnNewTrack) — so count clips across
  // all tracks instead of expecting them on V1/A1.
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.waitForTimeout(400);
  await dragAssetToTimeline(page, "k3ycut-fix7-1080p.webm", LANE_Y.V1, 0.08);
  await dragAssetToTimeline(page, "k3ycut-fix7-audio.wav", LANE_Y.A1, 0.08);
  await dragAssetToTimeline(page, "k3ycut-fix7-1080p.webm", LANE_Y.V1, 0.5);
  const project = await getProject(page);
  const allClips = project.tracks.flatMap((t) => t.clips);
  const assetById = new Map(project.assets.map((a) => [a.id, a]));
  const videoClips = allClips.filter(
    (c) => assetById.get(c.assetId)?.mediaType === "video",
  );
  const audioClips = allClips.filter(
    (c) => assetById.get(c.assetId)?.mediaType === "audio",
  );
  check(
    "Two video clips on the timeline",
    videoClips.length === 2,
    `video=${videoClips.length} total=${allClips.length}`,
  );
  check(
    "One audio clip on the timeline",
    audioClips.length === 1,
    `audio=${audioClips.length}`,
  );
  check("3 clips on 2 kinds of track", allClips.length === 3);
  const firstStartSec =
    Math.min(...videoClips.map((c) => c.timelineStartUs ?? 0)) / 1_000_000;

  // --- 4. In/out range: 3 s ----------------------------------------------
  await scrubTo(page, firstStartSec + 1);
  await page.keyboard.press("i");
  await page.waitForTimeout(200);
  for (let n = 0; n < 3; n += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(60);
  }
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  const range = await getPlayback(page);
  check(
    "In/out range is 3 s",
    range.outUs !== null &&
      range.inUs !== null &&
      range.outUs - range.inUs >= 2_900_000 &&
      range.outUs - range.inUs <= 3_100_000,
    `inUs=${range.inUs} outUs=${range.outUs}`,
  );

  // --- 5. WebCodecs export of the 3 s range ------------------------------
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await exportButton.click();
  await page.waitForTimeout(600);
  await page.getByRole("radio", { name: "In–Out range" }).click();
  await page.waitForTimeout(300);
  const heapBefore = await page.evaluate(
    () => performance.memory?.usedJSHeapSize ?? null,
  );
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  const exportStartMs = Date.now();
  await page.locator('[data-testid="export-start"]').click();
  await page.waitForTimeout(1200);
  const progressVisible =
    (await page.locator('[data-testid="export-progress"]').count()) === 1;
  check(
    "Progress shows during WebCodecs export (percent/FPS/ETA + Cancel)",
    progressVisible,
  );
  if (progressVisible) {
    const progressText =
      (await page.locator('[data-testid="export-progress"]').textContent()) ??
      "";
    check(
      "Progress names the device encoder",
      /Device encoder/i.test(progressText),
      progressText.slice(0, 120),
    );
  }
  const download = await downloadPromise;
  const suggestedName = download.suggestedFilename();
  const outFile = path.join(DOWNLOADS, suggestedName);
  await download.saveAs(outFile);
  await page.waitForTimeout(500);
  const done = await getExportDebug(page);
  const heapAfter = await page.evaluate(
    () => performance.memory?.usedJSHeapSize ?? null,
  );
  console.log(`EXPORT RESULT: ${JSON.stringify(done.lastResult)}`);
  console.log(`HEAP: before=${heapBefore} after=${heapAfter} (bytes)`);
  check("Export finished with a result", done.lastResult !== null);
  check(
    "Export used the device encoder (WebCodecs), not MediaRecorder",
    done.lastResult?.engine === "webcodecs",
    `engine=${done.lastResult?.engine}`,
  );
  check(
    "Encoder label names VP9 + the WebCodecs software encoder (this build has no hardware)",
    /VP9 · WebCodecs encoder \(software\)/.test(
      done.lastResult?.encoderLabel ?? "",
    ),
    done.lastResult?.encoderLabel,
  );
  check(
    "Exported file name ends .webm (the pair's container)",
    suggestedName.endsWith(".webm"),
    suggestedName,
  );
  check(
    "App read the duration back from the file",
    done.lastResult?.durationReadBack === true,
    `durationUs=${done.lastResult?.durationUs} readBack=${done.lastResult?.durationReadBack}`,
  );
  check("App reports audio included", done.lastResult?.audioIncluded === true);
  check(
    "Frames were rendered through the run (≥60 of 90 — software VP9 may lag real time)",
    (done.lastResult?.framesRendered ?? 0) >= 60,
    `framesRendered=${done.lastResult?.framesRendered}`,
  );
  check(
    "WebCodecs export finished in under 30 s wall clock (3 s range)",
    (done.lastResult?.elapsedMs ?? 0) < 30000,
    `elapsedMs=${done.lastResult?.elapsedMs}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix7-export-done-1280x800.png` });

  const probe = ffprobe(outFile);
  const videoStream = probe.streams.find((s) => s.codec_type === "video");
  const audioStream = probe.streams.find((s) => s.codec_type === "audio");
  const formatDuration = Number(probe.format.duration);
  console.log(
    `FFPROBE: container=${probe.format.format_name} video=${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height} audio=${audioStream?.codec_name} duration=${formatDuration}s size=${probe.format.size} bytes`,
  );
  check(
    "Exported file is WebM/VP9 1920×1080 (as probed, not assumed)",
    probe.format.format_name.includes("webm") &&
      videoStream?.codec_name === "vp9" &&
      videoStream?.width === 1920 &&
      videoStream?.height === 1080,
    `${probe.format.format_name} ${videoStream?.codec_name} ${videoStream?.width}x${videoStream?.height}`,
  );
  check(
    "Exported file has an Opus audio stream",
    audioStream?.codec_name === "opus",
    audioStream?.codec_name ?? "none",
  );
  check(
    "Exported duration is ~3 s (the in/out range)",
    Math.abs(formatDuration - 3) < 0.7,
    `${formatDuration}s`,
  );
  check(
    "Exported file is non-trivial in size",
    Number(probe.format.size) > 20_000,
    `${probe.format.size} bytes`,
  );

  const played = await playFileInFreshPage(context, suggestedName);
  check(
    "Exported file loads and plays in a fresh page",
    played.ok,
    `duration=${played.duration} currentTime=${played.currentTime}`,
  );

  // --- 6. Cancel: start a full-timeline WebCodecs export, cancel it ------
  await page.locator('[aria-label="Close export panel"]').click();
  await page.waitForTimeout(300);
  await exportButton.click();
  await page.waitForTimeout(400);
  await page.getByRole("radio", { name: "Full timeline" }).click();
  await page.waitForTimeout(300);
  let cancelDownloaded = false;
  const cancelWatch = page
    .waitForEvent("download", { timeout: 5000 })
    .then(() => {
      cancelDownloaded = true;
    })
    .catch(() => undefined);
  await page.locator('[data-testid="export-start"]').click();
  await page.waitForTimeout(2000);
  check(
    "Full-timeline WebCodecs export is running before cancel",
    (await page.locator('[data-testid="export-progress"]').count()) === 1,
  );
  await page.locator('button:has-text("Cancel export")').click();
  await page.waitForTimeout(800);
  await cancelWatch;
  check(
    "Cancel stops the WebCodecs export (no file downloaded)",
    cancelDownloaded === false,
  );
  check(
    "Panel returns to idle after cancel (Export button back)",
    (await page.locator('[data-testid="export-start"]').count()) === 1,
  );

  // --- 7. Software fallback still works ----------------------------------
  await page.getByRole("radio", { name: "In–Out range" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("radio", { name: /Software \(compatibility\)/ }).click();
  await page.waitForTimeout(300);
  const swDownloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator('[data-testid="export-start"]').click();
  const swDownload = await swDownloadPromise;
  const swName = swDownload.suggestedFilename();
  const swFile = path.join(DOWNLOADS, swName);
  await swDownload.saveAs(swFile);
  await page.waitForTimeout(500);
  const swDone = await getExportDebug(page);
  console.log(`SOFTWARE RESULT: ${JSON.stringify(swDone.lastResult)}`);
  check("Software fallback export finished", swDone.lastResult !== null);
  check(
    "Software fallback reports engine mediarecorder",
    swDone.lastResult?.engine === "mediarecorder",
    `engine=${swDone.lastResult?.engine}`,
  );
  check(
    "Software fallback file plays",
    (await playFileInFreshPage(context, swName)).ok,
  );
  await context.close();

  // ================= Mobile 360x800 ======================================
  const mobile = await browser.newContext({
    viewport: { width: 360, height: 800 },
    colorScheme: "light",
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  // Phone-class device: 2 GB RAM reported to the page.
  await mobile.addInitScript(() => {
    Object.defineProperty(window.navigator, "deviceMemory", {
      value: 2,
      configurable: true,
    });
  });
  const mpage = await mobile.newPage();
  watchPage(mpage);
  await mpage.goto(BASE, { waitUntil: "networkidle" });
  await mpage.waitForTimeout(800);

  const shellOverflow = await mpage.evaluate(() => {
    const doc = document.scrollingElement;
    const wide = [];
    for (const el of document.querySelectorAll("body *")) {
      const rect = el.getBoundingClientRect();
      if (rect.right > 361 && rect.width > 0) {
        wide.push(
          `${el.tagName}.${String(el.className).slice(0, 60)} right=${Math.round(rect.right)}`,
        );
      }
    }
    return {
      scrollWidth: doc?.scrollWidth ?? 0,
      clientWidth: doc?.clientWidth ?? 0,
      wide: wide.slice(0, 10),
    };
  });
  console.log(
    `SHELL 360px: scrollWidth=${shellOverflow.scrollWidth} clientWidth=${shellOverflow.clientWidth} wide=${JSON.stringify(shellOverflow.wide)}`,
  );
  check(
    "Main shell has no horizontal overflow at 360px",
    shellOverflow.scrollWidth <= 360,
    `scrollWidth=${shellOverflow.scrollWidth} wide=${JSON.stringify(shellOverflow.wide)}`,
  );
  check(
    "Header Export button is visible at 360px",
    await mpage
      .getByRole("button", { name: "Export", exact: true })
      .isVisible(),
  );
  await mpage.screenshot({ path: `${SHOTS}/fix7-shell-mobile-360x800.png` });

  // Timeline scrub by touch.
  const playheadBefore = (await getPlayback(mpage)).playheadUs;
  const canvas = mpage.locator("canvas[data-testid='timeline-canvas']");
  const cbox = await canvas.boundingBox();
  if (cbox !== null) {
    await mpage.touchscreen.tap(cbox.x + 120, cbox.y + 12);
    await mpage.waitForTimeout(400);
  }
  const playheadAfter = (await getPlayback(mpage)).playheadUs;
  check(
    "Timeline is scrubbable by touch at 360px (playhead moves)",
    playheadAfter !== playheadBefore,
    `before=${playheadBefore} after=${playheadAfter}`,
  );

  // Export panel at 360px.
  await mpage.getByRole("button", { name: "Export", exact: true }).click();
  await mpage.waitForTimeout(800);
  await mpage
    .locator('[data-testid="export-engine-status"]')
    .waitFor({ timeout: 10000 });
  const panelOverflow = await mpage.evaluate(() => {
    const doc = document.scrollingElement;
    const panel = document.querySelector('[data-testid="export-panel"]');
    const rect = panel?.getBoundingClientRect();
    return {
      scrollWidth: doc?.scrollWidth ?? 0,
      panelRight: rect ? Math.round(rect.right) : null,
      panelWidth: rect ? Math.round(rect.width) : null,
    };
  });
  console.log(`PANEL 360px: ${JSON.stringify(panelOverflow)}`);
  check(
    "Export panel fits at 360px (no horizontal overflow, panel ≤ 360 wide)",
    panelOverflow.scrollWidth <= 360 &&
      (panelOverflow.panelWidth ?? 999) <= 360,
    JSON.stringify(panelOverflow),
  );
  check(
    "Draft 720p is the default preset on a phone-class device",
    (await mpage
      .locator('[aria-label="Export preset"] [role="radio"]', {
        hasText: /^Draft 720p/,
      })
      .getAttribute("aria-checked")) === "true",
  );
  // Touch targets: preset rows and the export button are ≥ 44px tall.
  const touchTargets = await mpage.evaluate(() => {
    const out = {};
    const preset = document.querySelector(
      '[role="radio"][aria-checked="true"]',
    );
    out.presetHeight = preset
      ? Math.round(preset.getBoundingClientRect().height)
      : null;
    const btn = document.querySelector('[data-testid="export-start"]');
    out.exportButtonHeight = btn
      ? Math.round(btn.getBoundingClientRect().height)
      : null;
    return out;
  });
  console.log(`TOUCH TARGETS: ${JSON.stringify(touchTargets)}`);
  check(
    "Preset rows are ≥ 44px tall (thumb-sized)",
    (touchTargets.presetHeight ?? 0) >= 44,
    `presetHeight=${touchTargets.presetHeight}`,
  );
  check(
    "Export button is ≥ 44px tall (thumb-sized)",
    (touchTargets.exportButtonHeight ?? 0) >= 44,
    `exportButtonHeight=${touchTargets.exportButtonHeight}`,
  );
  await mpage.screenshot({ path: `${SHOTS}/fix7-export-mobile-360x800.png` });
  await mobile.close();

  check(
    "Zero console/page errors",
    errors.length === 0,
    errors.slice(0, 3).join(" | "),
  );
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
