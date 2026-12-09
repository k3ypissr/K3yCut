/* Step 7 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step7.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 7 "Done when": a 4K clip imports without freezing
 * the UI (main-thread block measured with a longtask observer + an
 * rAF gap sampler, reported in ms), thumbnails/waveform/proxy are
 * generated in the background and appear progressively, the import
 * persists across a reload (IndexedDB), and dragging an asset onto
 * the timeline creates an undoable clip.
 *
 * Note: this headless Chromium build cannot decode H.264, so the
 * test media is VP9/WebM + WAV — same constraint as verify-step6.
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const VIDEO_4K = "/tmp/k3ycut-step7/k3ycut-step7-4k.webm"; // 5 s, 3840x2160, VP9
const AUDIO = "/tmp/k3ycut-step7/k3ycut-step7-audio.wav"; // 5 s, PCM WAV

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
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
      if (!running && state !== undefined) return { asset, state, debug };
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`timed out waiting for indexing of ${assetName}`);
}

/** Lane centre-y inside the timeline canvas (ruler 24 + T1 36 + V2 48 + V1 48 + A1 48). */
const LANE_Y = { V1: 24 + 36 + 48 + 24, A1: 24 + 36 + 48 + 48 + 24 };

/** Drag a panel asset onto a timeline lane; returns how it was done. */
async function dragAssetToTimeline(assetName, laneY) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("timeline dropzone has no bounding box");
  const x = Math.round(box.width * 0.3);
  const before = await getProject();
  const countBefore =
    laneY === LANE_Y.V1
      ? clipsOnTrack(before, "V1").length
      : clipsOnTrack(before, "A1").length;

  // Real HTML5 drag first (short timeout — the synthetic fallback
  // below is the deterministic path if the browser drag stalls).
  try {
    await page.dragAndDrop(
      `[data-testid="media-item"][data-asset-name="${assetName}"]`,
      '[data-testid="timeline-dropzone"]',
      { targetPosition: { x, y: laneY }, timeout: 8000 },
    );
  } catch (error) {
    console.log(`  (real dragAndDrop did not complete: ${error.message.split("\n")[0]})`);
  }
  await page.waitForTimeout(400);
  let after = await getProject();
  let count =
    laneY === LANE_Y.V1
      ? clipsOnTrack(after, "V1").length
      : clipsOnTrack(after, "A1").length;
  if (count === countBefore + 1) return "real dragAndDrop";

  // Fallback: synthetic drop event with the same payload.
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
  after = await getProject();
  count =
    laneY === LANE_Y.V1
      ? clipsOnTrack(after, "V1").length
      : clipsOnTrack(after, "A1").length;
  if (count === countBefore + 1) return "synthetic drop event (dragAndDrop did not land)";
  throw new Error(`drop of ${assetName} did not add a clip`);
}

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 1. Seed state -----------------------------------------------------
  check("6 sample items labelled Sample", (await page.locator('[data-testid="media-list"] >> text=Sample').count()) === 6);

  // --- 2. Install the main-thread block measurement -----------------------
  await page.evaluate(() => {
    window.__k3ycutLongTasks = [];
    window.__k3ycutFrameGaps = [];
    window.__k3ycutSamplerOn = true;
    window.__k3ycutLastFrameT = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__k3ycutLongTasks.push(entry.duration);
      }
    }).observe({ entryTypes: ["longtask"] });
    const loop = (t) => {
      if (!window.__k3ycutSamplerOn) return;
      if (window.__k3ycutLastFrameT) {
        window.__k3ycutFrameGaps.push(t - window.__k3ycutLastFrameT);
      }
      window.__k3ycutLastFrameT = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

  // --- 3. Import the 4K clip (measurement window starts here) ------------
  await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO_4K);
  await page.waitForTimeout(1200);
  const toast = await page.locator('[role="status"]').textContent();
  check("Import toast names the 4K file", (toast ?? "").includes("Imported k3ycut-step7-4k.webm"), toast ?? "");

  const { asset: video4k, state: videoState } = await waitForIndex("k3ycut-step7-4k.webm");
  check("4K asset: 3840×2160, 5 s", video4k.width === 3840 && video4k.height === 2160 && video4k.durationUs >= 4_900_000 && video4k.durationUs <= 5_100_000,
    `${video4k.width}×${video4k.height} durationUs=${video4k.durationUs}`);
  // 5.008 s at 1 frame/s = frames at 0..5 s = 6 frames.
  const expectedThumbs = Math.floor(video4k.durationUs / 1_000_000) + 1;
  check("Filmstrip: one thumbnail per second (6 for 5.008 s)", videoState.thumbnails === expectedThumbs, `thumbnails=${videoState.thumbnails}`);
  check("Waveform peaks generated for the 4K clip", videoState.peaks === true);
  check("720p preview proxy generated for the 4K clip", videoState.proxy === true);
  // The worker path cannot run in this headless Chromium: it exposes
  // no Web Audio API in workers at all (verified: both AudioContext
  // and OfflineAudioContext are undefined in a dedicated worker), so
  // the main-thread fallback decodes instead. The worker is
  // implemented + unit-tested and runs on desktop Chrome (AudioContext
  // in workers, Chrome 110+); the fallback is what is verified here.
  console.log(`WAVEFORM PATH: ${videoState.waveformUsedWorker === true ? "Web Worker" : "main-thread fallback (no Web Audio API in workers in this headless Chromium)"}`);
  check("Waveform peaks generated (either path)", videoState.peaks === true, `usedWorker=${videoState.waveformUsedWorker}`);

  // --- 4. Stop the measurement, report the numbers -------------------------
  const block = await page.evaluate(() => {
    window.__k3ycutSamplerOn = false;
    const longTasks = window.__k3ycutLongTasks;
    const gaps = window.__k3ycutFrameGaps;
    return {
      maxLongTask: longTasks.length === 0 ? 0 : Math.max(...longTasks),
      longTaskCount: longTasks.length,
      maxFrameGap: gaps.length === 0 ? 0 : Math.max(...gaps),
    };
  });
  console.log(`MAIN-THREAD BLOCK during 4K import+index: max longtask ${block.maxLongTask.toFixed(1)} ms (${block.longTaskCount} longtasks), max rAF gap ${block.maxFrameGap.toFixed(1)} ms`);
  check("Main-thread block <100 ms per chunk (longtask)", block.maxLongTask < 100, `max longtask=${block.maxLongTask.toFixed(1)} ms`);

  // --- 5. Project panel shows the real thumb + Proxy badge -----------------
  const videoItem = page.locator('[data-testid="media-item"][data-asset-name="k3ycut-step7-4k.webm"]');
  check("Panel item shows a real thumbnail <img>", (await page.locator('li:has([data-asset-name="k3ycut-step7-4k.webm"]) img').count()) === 1);
  check("Panel item shows the Proxy badge", (await page.locator('li:has([data-asset-name="k3ycut-step7-4k.webm"]) >> text=Proxy').count()) === 1);
  check("4K item has no Offline badge", (await page.locator('li:has([data-asset-name="k3ycut-step7-4k.webm"]) >> text=Offline').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/step7-imported-1280x800.png` });

  // --- 6. Import the audio file ----------------------------------------------
  await page.locator('[data-testid="import-input"]').setInputFiles(AUDIO);
  await page.waitForTimeout(1000);
  const { asset: audioAsset, state: audioState } = await waitForIndex("k3ycut-step7-audio.wav");
  check("Audio asset imported (5 s)", audioAsset.mediaType === "audio" && audioAsset.durationUs >= 4_900_000 && audioAsset.durationUs <= 5_100_000,
    `type=${audioAsset.mediaType} durationUs=${audioAsset.durationUs}`);
  check("Audio: waveform peaks, no thumbnails, no proxy",
    audioState.peaks === true && audioState.thumbnails === 0 && audioState.proxy === false,
    JSON.stringify(audioState));
  check("Audio item shows a waveform mini in the panel",
    (await page.locator('li:has([data-asset-name="k3ycut-step7-audio.wav"]) svg').count()) >= 1);

  // --- 7. Drag the 4K video onto V1 -------------------------------------------
  // At 1280x800 the A1 lane sits below the visible canvas (known
  // Step 3 issue), so the drags run at 1280x1080 where all lanes fit.
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.waitForTimeout(400);
  const v1Before = clipsOnTrack(await getProject(), "V1").length;
  const howVideo = await dragAssetToTimeline("k3ycut-step7-4k.webm", LANE_Y.V1);
  const v1After = clipsOnTrack(await getProject(), "V1");
  check(`Drag video → V1 adds one clip (${howVideo})`, v1After.length === v1Before + 1, `V1 ${v1Before} → ${v1After.length}`);
  const droppedVideo = v1After.find((c) => c.assetId === video4k.id);
  check("Dropped video clip references the 4K asset", droppedVideo !== undefined,
    `assetId=${droppedVideo?.assetId} startUs=${droppedVideo?.timelineStartUs}`);

  // --- 8. Drag the audio onto A1 ------------------------------------------------
  const a1Before = clipsOnTrack(await getProject(), "A1").length;
  const howAudio = await dragAssetToTimeline("k3ycut-step7-audio.wav", LANE_Y.A1);
  const a1After = clipsOnTrack(await getProject(), "A1");
  check(`Drag audio → A1 adds one clip (${howAudio})`, a1After.length === a1Before + 1, `A1 ${a1Before} → ${a1After.length}`);
  const droppedAudio = a1After.find((c) => c.assetId === audioAsset.id);
  check("Dropped audio clip references the audio asset", droppedAudio !== undefined);

  // --- 9. Screenshots: real filmstrip on V1, real waveform on A1 ----------------
  // Back to 1280x800: scroll the timeline down so the A1 lane is in
  // view (it sits below the fold at this height).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  const zoneBox = await page.locator('[data-testid="timeline-dropzone"]').boundingBox();
  if (zoneBox !== null) {
    await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2);
    await page.mouse.wheel(0, 120);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step7-timeline-1280x800.png` });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step7-timeline-1920x1080.png` });

  // --- 10. Undo / redo of the drops ----------------------------------------------
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(300);
  check("Ctrl+Z removes the dropped audio clip",
    clipsOnTrack(await getProject(), "A1").length === a1Before);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(300);
  check("Ctrl+Z removes the dropped video clip",
    clipsOnTrack(await getProject(), "V1").length === v1Before);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(300);
  check("Ctrl+Shift+Z ×2 brings both drops back",
    clipsOnTrack(await getProject(), "V1").length === v1Before + 1 &&
    clipsOnTrack(await getProject(), "A1").length === a1Before + 1);

  // --- 11. Reload: imports persist (IndexedDB), no Offline -----------------------
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const recoveryDialog = page.locator('[role="dialog"][aria-label="Recover autosave"]');
  check("Recovery prompt appears after reload with unsaved edits",
    (await recoveryDialog.count()) === 1);
  await page.locator('button:has-text("Recover autosave")').click();
  await page.waitForTimeout(1500);
  const reloadedDebug = await getMediaDebug();
  check("Cache is persistent (IndexedDB)", reloadedDebug.persistent === true);
  const reloadedProject = await getProject();
  const reloadedVideo = assetByName(reloadedProject, "k3ycut-step7-4k.webm");
  const reloadedState = reloadedDebug.assets[reloadedVideo?.id ?? ""];
  check("4K thumbnails restored after reload", reloadedState?.thumbnails === expectedThumbs, `thumbnails=${reloadedState?.thumbnails}`);
  check("4K waveform restored after reload", reloadedState?.peaks === true);
  check("4K proxy restored after reload", reloadedState?.proxy === true);
  check("No Offline badge on the 4K item after reload",
    (await page.locator('li:has([data-asset-name="k3ycut-step7-4k.webm"]) >> text=Offline').count()) === 0);
  check("Panel thumb still shows after reload",
    (await page.locator('li:has([data-asset-name="k3ycut-step7-4k.webm"]) img').count()) === 1);
  await page.screenshot({ path: `${SHOTS}/step7-persisted-1920x1080.png` });

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
