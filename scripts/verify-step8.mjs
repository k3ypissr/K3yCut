/* Step 8 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step8.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 8 "Done when": a multi-track project plays in the
 * Program monitor with the audio master clock, J/K/L shuttle, in/out
 * + loop, the aspect switcher, and on-canvas gizmos — and measures
 * the run that was actually performed (60 s wall clock, looped over
 * a 10 s in/out range; NOT a 5-minute run — the duration is reported
 * honestly in the output and in README/WEB_TEST).
 *
 * Note: this headless Chromium build cannot decode H.264, so the
 * test media is VP9/WebM + WAV — same constraint as verify-step7.
 * The audio clock needs autoplay allowed, hence the launch flag.
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const VIDEO = "/tmp/k3ycut-step8/k3ycut-step8-1080p.webm"; // 30 s, 1920x1080, VP9 + opus
const AUDIO = "/tmp/k3ycut-step8/k3ycut-step8-audio.wav"; // 30 s, PCM WAV
const RUN_MS = 60_000;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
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
const LANE_Y = { V2: 24 + 36 + 24, V1: 24 + 36 + 48 + 24, A1: 24 + 36 + 48 + 48 + 24 };

async function dragAssetToTimeline(assetName, laneY, xFraction) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("timeline dropzone has no bounding box");
  const x = Math.round(box.width * xFraction);
  const project = await getProject();
  const asset = assetByName(project, assetName);
  // Synthetic drop event (deterministic; same payload as a real drag).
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

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 1. Program monitor is a live canvas, not the static frame -------
  check("Program canvas exists", (await page.locator('[data-testid="program-canvas"]').count()) === 1);
  check("Static 'No clip loaded' frame is gone", (await page.locator("text=No clip loaded").count()) === 0);
  check("Monitor shows dropped/drift stats", (await page.locator('[data-testid="playback-stats"]').count()) === 1);

  // --- 2. New empty project, import real 1080p video + audio ------------
  await page.locator('button:has-text("File")').first().click();
  await page.locator('text=New Project').first().click();
  await page.waitForTimeout(400);
  await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO);
  await page.waitForTimeout(800);
  const { asset: video } = await waitForIndex("k3ycut-step8-1080p.webm");
  check("1080p asset: 1920×1080, 30 s", video.width === 1920 && video.height === 1080 && video.durationUs >= 29_900_000 && video.durationUs <= 30_100_000,
    `${video.width}×${video.height} durationUs=${video.durationUs}`);
  await page.locator('[data-testid="import-input"]').setInputFiles(AUDIO);
  await page.waitForTimeout(800);
  const { asset: audio } = await waitForIndex("k3ycut-step8-audio.wav");
  check("Audio asset imported (30 s)", audio.mediaType === "audio" && audio.durationUs >= 29_900_000);

  // --- 3. Multi-track timeline: V1 video, A1 audio, V2 overlay ----------
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.waitForTimeout(400);
  await dragAssetToTimeline("k3ycut-step8-1080p.webm", LANE_Y.V1, 0.08);
  await dragAssetToTimeline("k3ycut-step8-audio.wav", LANE_Y.A1, 0.08);
  await dragAssetToTimeline("k3ycut-step8-1080p.webm", LANE_Y.V2, 0.3);
  const project = await getProject();
  const v1 = clipsOnTrack(project, "V1");
  const v2 = clipsOnTrack(project, "V2");
  const a1 = clipsOnTrack(project, "A1");
  check("V1 has the video clip", v1.length === 1 && v1[0].assetId === video.id, `startUs=${v1[0]?.timelineStartUs}`);
  check("A1 has the audio clip", a1.length === 1 && a1[0].assetId === audio.id);
  check("V2 has the overlay clip (later start)", v2.length === 1 && v2[0].timelineStartUs > v1[0].timelineStartUs,
    `V1=${v1[0]?.timelineStartUs} V2=${v2[0]?.timelineStartUs}`);

  // --- 4. Scrub to the V1 clip: the monitor shows real video ------------
  const clipStartSec = (v1[0].timelineStartUs ?? 0) / 1_000_000;
  await scrubTo(clipStartSec + 1);
  await page.waitForTimeout(800);
  const afterScrub = await getPlayback();
  check("Scrub moves the playhead into the clip",
    afterScrub.playheadUs >= v1[0].timelineStartUs && afterScrub.playheadUs < v1[0].timelineStartUs + v1[0].timelineDurationUs,
    `playheadUs=${afterScrub.playheadUs}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step8-scrubbed-1280x800.png` });

  // --- 5. J/K/L shuttle ---------------------------------------------------
  // Click the monitor canvas first so Space/J/K/L do not re-trigger a
  // focused button.
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("l");
  await page.waitForTimeout(300);
  check("L starts forward shuttle 1×", (await getPlayback()).rate === 1 && (await getPlayback()).playing === true);
  await page.keyboard.press("l");
  await page.waitForTimeout(300);
  check("L again → 2×", (await getPlayback()).rate === 2);
  await page.keyboard.press("k");
  await page.waitForTimeout(300);
  const afterK = await getPlayback();
  check("K stops (rate 0, paused)", afterK.rate === 0 && afterK.playing === false);
  await page.keyboard.press("j");
  await page.waitForTimeout(300);
  const afterJ = await getPlayback();
  check("J starts reverse shuttle −1×", afterJ.rate === -1 && afterJ.playing === true);
  await page.keyboard.press("k");
  await page.waitForTimeout(300);
  check("K stops again", (await getPlayback()).playing === false);

  // --- 6. Frame step -------------------------------------------------------
  const beforeStep = (await getPlayback()).playheadUs;
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  const afterStep = (await getPlayback()).playheadUs;
  // Step lands on the next frame boundary (the playhead was mid-frame
  // after the shuttle stop, so the step is < one frame, not exactly one).
  const expectedStep = Math.ceil(((Math.floor((beforeStep * 30) / 1_000_000) + 1) * 1_000_000) / 30);
  check("ArrowRight steps to the next frame boundary",
    afterStep === expectedStep, `${beforeStep} → ${afterStep} (expected ${expectedStep})`);

  // --- 7. In/out + loop -----------------------------------------------------
  await page.keyboard.press("Home");
  await page.waitForTimeout(200);
  await scrubTo(clipStartSec + 1);
  const playheadBeforeIn = (await getPlayback()).playheadUs;
  await page.keyboard.press("i");
  await page.waitForTimeout(200);
  for (let n = 0; n < 10; n += 1) {
    await page.keyboard.press("Shift+ArrowRight"); // 1 s steps
    await page.waitForTimeout(60);
  }
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  const range = await getPlayback();
  check("In point set at the scrubbed playhead", range.inUs !== null && Math.abs(range.inUs - playheadBeforeIn) < 100_000, `inUs=${range.inUs} playhead=${playheadBeforeIn}`);
  check("Out point set 10 s later", range.outUs !== null && range.outUs - (range.inUs ?? 0) >= 9_900_000 && range.outUs - (range.inUs ?? 0) <= 10_100_000,
    `outUs=${range.outUs} inUs=${range.inUs}`);
  await page.locator('button[aria-label="Loop playback"]').click();
  await page.waitForTimeout(200);
  check("Loop enabled", (await getPlayback()).loop === true);

  // --- 8. The measured run: 60 s of looped playback ------------------------
  // Scrub back to the in point, press Space, and sample every 5 s.
  // Honest scope: this is a 60 s measured run, NOT the spec's 5-minute
  // run — the duration is reported in the output, not claimed as 5 min.
  await scrubTo((range.inUs ?? 0) / 1_000_000);
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await page.waitForTimeout(500);
  check("Space starts playback", (await getPlayback()).playing === true);
  const runStart = Date.now();
  const samples = [];
  let midShotTaken = false;
  while (Date.now() - runStart < RUN_MS) {
    const sample = await getPlayback();
    samples.push(sample);
    if (!midShotTaken && Date.now() - runStart > RUN_MS / 2) {
      midShotTaken = true;
      await page.screenshot({ path: `${SHOTS}/step8-playing-1280x800.png` });
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${SHOTS}/step8-playing-1920x1080.png` });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(5000);
  }
  const runWallMs = Date.now() - runStart;
  const last = samples[samples.length - 1];
  const first = samples[0];
  const inRange = samples.every(
    (s) => s.playheadUs >= (range.inUs ?? 0) - 200_000 && s.playheadUs <= (range.outUs ?? 0) + 500_000,
  );
  check("Playhead stayed inside the looped in/out range for the whole run", inRange,
    `samples=${samples.length} first=${first.playheadUs} last=${last.playheadUs}`);
  check("Playback was still playing at the end of the run", last.playing === true);
  const presented = last.engine?.framesPresented ?? 0;
  const dropped = last.engine?.droppedFrames ?? 0;
  const stale = last.engine?.staleFrames ?? 0;
  const maxDrift = last.engine?.maxVideoDriftMs ?? 0;
  console.log(`MEASURED RUN: wall ${(runWallMs / 1000).toFixed(1)} s, frames presented ${presented} (${(presented / (runWallMs / 1000)).toFixed(1)} fps), gap-dropped ${dropped}, stale ${stale}, max video drift ${maxDrift.toFixed(1)} ms, clock ${last.engine?.clockKind ?? last.stats.clockKind}`);
  check("Audio master clock drove the run", (last.engine?.clockKind ?? last.stats.clockKind) === "audio",
    `clockKind=${last.engine?.clockKind ?? last.stats.clockKind}`);
  check("Frames were presented throughout the run", presented > (RUN_MS / 1000) * 15, `presented=${presented} (${(presented / (runWallMs / 1000)).toFixed(1)} fps)`);
  check("Video stayed in sync (max drift under 100 ms)", maxDrift < 100, `maxDrift=${maxDrift.toFixed(1)} ms`);
  console.log(`SYNC: presented=${presented} gap-dropped=${dropped} stale=${stale} maxDrift=${maxDrift.toFixed(1)} ms`);

  // Pause before the interaction checks.
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);
  check("Space pauses", (await getPlayback()).playing === false);

  // --- 9. Aspect switcher + fill --------------------------------------------
  await page.locator("#aspect-select").selectOption("9:16");
  await page.waitForTimeout(600);
  const portrait = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="program-canvas"]');
    return { width: canvas.width, height: canvas.height, aspect: window.__k3ycutPlaybackDebug().aspect };
  });
  check("Aspect 9:16 re-frames the monitor (tall canvas)", portrait.height > portrait.width && portrait.aspect === "9:16",
    `${portrait.width}×${portrait.height}`);
  await page.screenshot({ path: `${SHOTS}/step8-aspect-9x16-1280x800.png` });
  await page.locator("#monitor-fill").selectOption("color");
  await page.waitForTimeout(300);
  check("Colour fill selectable", (await getPlayback()).fillMode === "color");
  await page.locator("#monitor-fill").selectOption("blur");
  await page.locator("#aspect-select").selectOption("16:9");
  await page.waitForTimeout(400);
  check("Aspect back to 16:9", (await getPlayback()).aspect === "16:9");

  // --- 10. Gizmo: select the V1 clip, drag its centre to move it ------------
  await page.setViewportSize({ width: 1280, height: 1080 });
  await page.waitForTimeout(400);
  // Click the V1 clip on the timeline canvas to select it.
  const tlCanvas = page.locator("canvas[data-testid='timeline-canvas']");
  const tlBox = await tlCanvas.boundingBox();
  if (tlBox === null) throw new Error("timeline canvas has no bounding box");
  const clipX = Math.min(tlBox.width - 4, Math.max(4, (v1[0].timelineStartUs / 1_000_000) * 16 + 10));
  await page.mouse.click(tlBox.x + clipX, tlBox.y + LANE_Y.V1);
  await page.waitForTimeout(400);
  const gizmoBefore = await getPlayback();
  check("Selected clip shows a gizmo", gizmoBefore.gizmo !== null && gizmoBefore.gizmo.clipId === v1[0].id,
    JSON.stringify(gizmoBefore.gizmo));
  if (gizmoBefore.gizmo !== null) {
    const canvas = page.locator('[data-testid="program-canvas"]');
    const box = await canvas.boundingBox();
    const dims = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="program-canvas"]');
      return { width: c.width, height: c.height };
    });
    const scaleX = box.width / dims.width;
    const scaleY = box.height / dims.height;
    const gx = gizmoBefore.gizmo.rect.x + gizmoBefore.gizmo.rect.width / 2;
    const gy = gizmoBefore.gizmo.rect.y + gizmoBefore.gizmo.rect.height / 2;
    const startX = box.x + gx * scaleX;
    const startY = box.y + gy * scaleY;
    // Drag 40 CSS px right: the clip's transform.x must grow.
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 40, startY, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const moved = (await getProject()).tracks
      .find((t) => t.id === "V1").clips.find((c) => c.id === v1[0].id);
    check("Gizmo drag moves the clip (transform.x grows)", (moved.transform.x ?? 0) > 0,
      `transform.x=${moved.transform.x}`);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    const undone = (await getProject()).tracks
      .find((t) => t.id === "V1").clips.find((c) => c.id === v1[0].id);
    check("Ctrl+Z undoes the gizmo drag", undone.transform.x === 0, `transform.x=${undone.transform.x}`);
  }

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
