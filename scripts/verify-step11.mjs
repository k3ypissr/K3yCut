/* Step 11 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-step11.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 11 "Done when": Whisper auto-captions from a
 * real speech clip land as editable Text clips on T1; .srt/.vtt
 * import/export round-trips; beat detection finds 120 BPM on a
 * click track and drops markers; the transcript fallback works;
 * ONNX background removal loads, computes masks on real frames,
 * and applies them in the compositor.
 *
 * VM network note: the sandbox egress proxy answers a missing
 * Proxy-Authorization with 403 instead of a 407 challenge, so
 * Chromium never sends credentials and every tunnel fails. This
 * script starts the local auth-injecting proxy from
 * ./egress-proxy.mjs (VM test tooling only) and points Chromium
 * at it; the app itself is unchanged — on a normal machine the
 * browser reaches jsDelivr / the Hugging Face Hub directly.
 * --ignore-certificate-errors is needed because the egress proxy
 * terminates TLS with the sandbox CA.
 *
 * A second VM network quirk: after the first model's downloads,
 * a second model's fetches hang with no response (the pooled
 * connections through the proxy go stale — verified with and
 * without a page reload; a fresh browser's fetches complete).
 * Phase 6 (background removal) therefore runs in its OWN freshly
 * launched browser; see launchAppBrowser. The app itself loads
 * both models in one session — on a normal machine that works.
 *
 * The whisper model (~43 MB) and the MODNet model (~7 MB) download
 * from the Hugging Face Hub on first use; the script allows up to
 * 8 minutes for the caption run and 5 for the background model.
 * Whichever engine produced the captions is read from the app's
 * own debug record and printed — never assumed.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { writeFileSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { startEgressProxy } from "./egress-proxy.mjs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
// Test media lives in the repo (scripts/fixtures/) so a re-run
// never depends on /tmp, which the VM wipes between sessions.
const FIXTURES = "/home/hatch/workspace/k3ycut/scripts/fixtures";
const DIR = "/tmp/k3ycut-step11";
const DOWNLOADS = `${DIR}/downloads`;
const SPEECH = `${FIXTURES}/k3ycut-step11-speech.webm`; // 7.5 s, 1280x720 VP9 + Opus (flite speech)
const CLICKS = `${FIXTURES}/k3ycut-step11-clicks.wav`; // 8 s, 120 BPM click track
const SRT = `${DIR}/test-captions.srt`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // A throw from fn is fatal (e.g. the model reported an error),
    // not "not ready yet" — let it propagate instead of retrying
    // until the timeout.
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${label}`);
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
  // Detached so teardown can kill the whole process group: killing
  // npm alone leaves the vite child holding port 4173, and the
  // next run would silently verify a stale build.
  detached: true,
});
// Safety net: if any teardown step hangs (browser/proxy close),
// force-exit instead of hanging forever. Unref'd, so it only
// fires while the process is still alive at 25 minutes.
const watchdog = setTimeout(() => {
  console.error("WATCHDOG: forcing exit after 25 minutes");
  process.exit(2);
}, 25 * 60 * 1000);
watchdog.unref();
const proxy = await startEgressProxy();
console.log(`egress proxy on ${proxy.url}`);

const errors = [];
/**
 * Launch a fresh Chromium for the app. Phase 6 (background
 * removal) gets its OWN browser: in this VM, a second model's
 * downloads hang when they reuse the first model's pooled
 * connections through the sandbox egress proxy (verified: the
 * fetches are sent but no response ever arrives, with or without
 * a page reload; a fresh browser's fetches complete in seconds).
 * A fresh browser is a fresh network service, so the bg fetches
 * work. This is a VM test-harness workaround for the sandbox
 * proxy, not an app behaviour — on a normal machine both models
 * load in one browser session.
 */
async function launchAppBrowser() {
  const launched = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--ignore-certificate-errors"],
  });
  const created = await launched.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
    acceptDownloads: true,
    // Localhost must bypass the proxy: the egress proxy cannot
    // reach this VM's loopback, so vite preview would never load.
    proxy: { server: proxy.url, bypass: "127.0.0.1,localhost" },
  });
  const newPage = await created.newPage();
  newPage.on("pageerror", (e) => errors.push(String(e)));
  newPage.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return { browser: launched, context: created, page: newPage };
}
let { browser, context, page } = await launchAppBrowser();

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
const getAiDebug = () => page.evaluate(() => window.__k3ycutAiDebug());
const assetByName = (project, name) => project.assets.find((a) => a.sourcePath === name);
const clipsOnTrack = (project, trackId) =>
  project.tracks.find((t) => t.id === trackId)?.clips ?? [];

async function waitForIndex(assetName, timeoutMs = 90000) {
  return waitFor(async () => {
    const debug = await getMediaDebug();
    const project = await getProject();
    const asset = assetByName(project, assetName);
    if (asset === undefined) return null;
    const running = debug.jobs.some(
      (j) => j.status === "running" && j.assetId === asset.id,
    );
    if (running) return null;
    return { asset, state: debug.assets[asset.id] };
  }, timeoutMs, `indexing of ${assetName}`);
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

async function openCaptionsPanel() {
  await page.getByRole("button", { name: "Auto-Captions" }).click();
  await page.waitForTimeout(500);
  return (await page.locator('[data-testid="captions-panel"]').count()) === 1;
}

async function closeCaptionsPanel() {
  const close = page.locator('[aria-label="Close captions panel"]');
  if ((await close.count()) === 1) {
    await close.click();
    await page.waitForTimeout(300);
  }
}

/** Fresh seed project: clear the autosave, then reload. */
async function freshProject() {
  await closeCaptionsPanel();
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  // The reload's beforeunload re-writes the autosave of the dirty
  // project AFTER the clear above, so the recovery dialog appears
  // on load. Discard it: a fresh seed project is what each phase
  // wants. (Escape also discards, per the dialog's own behaviour.)
  const discard = page.getByRole("button", { name: "Discard autosave" });
  if ((await discard.count()) === 1) {
    await discard.click();
    await page.waitForTimeout(400);
  }
}

rmSync(DOWNLOADS, { recursive: true, force: true });
mkdirSync(DOWNLOADS, { recursive: true });
writeFileSync(
  SRT,
  [
    "1",
    // 30 s / 33.5 s: clear of the seed T1 title card (10.8–24 s)
    // and of any Whisper captions (~44.4 s on), so the import
    // places exactly where the cues say.
    "00:00:30,000 --> 00:00:32,000",
    "Imported first cue",
    "",
    "2",
    "00:00:33,500 --> 00:00:36,000",
    "Imported second cue",
    "",
  ].join("\n"),
);

let whisperEngineLabel = "(not run)";
let whisperTranscription = "";

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 0. Panel opens; engines report honestly ---------------------------
  check("Captions panel opens from the timeline button", await openCaptionsPanel());
  const ai0 = await getAiDebug();
  // Headless Chromium DOES expose window.webkitSpeechRecognition
  // (the API object exists), but there is no speech service or
  // microphone in this VM, so dictation cannot be run end-to-end
  // here — it is a manual check in WEB_TEST.md §13. The panel
  // enables the option and surfaces the service error honestly if
  // the user starts it somewhere the service is absent.
  check("Web Speech API object is present in headless Chromium",
    ai0.speechRecognition === true, `speechRecognition=${ai0.speechRecognition}`);
  check("Whisper model starts not-downloaded",
    ai0.models["whisper-tiny"].status === "not-downloaded",
    ai0.models["whisper-tiny"].status);
  check("Background model starts not-downloaded",
    ai0.models["bg-remove"].status === "not-downloaded",
    ai0.models["bg-remove"].status);
  check("Generate is disabled with no source clip",
    await page.locator('[data-testid="captions-generate"]').isDisabled());
  check("Dictation option is enabled when the API object exists",
    await page.getByRole("radio", { name: /Dictate/ }).isEnabled());
  await page.screenshot({ path: `${SHOTS}/step11-captions-panel-1280x800.png` });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step11-captions-panel-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await closeCaptionsPanel();

  // --- 1. Import the speech clip, drop it on V1 ---------------------------
  await page.locator('[data-testid="import-input"]').setInputFiles(SPEECH);
  await page.waitForTimeout(800);
  const { asset: speech } = await waitForIndex("k3ycut-step11-speech.webm");
  check("Speech asset imported (1280×720, ~7.5 s)",
    speech.width === 1280 && speech.height === 720 && speech.durationUs > 7_000_000,
    `${speech.width}×${speech.height} durationUs=${speech.durationUs}`);
  await dragAssetToTimeline("k3ycut-step11-speech.webm", LANE_Y.V1, 0.08);
  // The app loads a seeded demo project (6 mock clips), so the
  // drop lands in the first free V1 slot and the check is a
  // before/after delta, not an absolute count. The dropped clip is
  // found by its asset, never by track index.
  const project1 = await getProject();
  const speechClip = clipsOnTrack(project1, "V1").find((c) => c.assetId === speech.id);
  check("Speech clip is on V1 (one drop = one clip)",
    speechClip !== undefined, `startUs=${speechClip?.timelineStartUs ?? "none"}`);

  // --- 2. Whisper auto-captions from the real clip -------------------------
  check("Captions panel opens again", await openCaptionsPanel());
  const sourceOptions = await page.locator('[data-testid="captions-source"] option').allTextContents();
  check("Source select lists the speech clip",
    sourceOptions.some((text) => text.includes("k3ycut-step11-speech") || text.includes("speech")),
    sourceOptions.join(" | "));
  // Select the speech clip explicitly: after the click-track
  // import there will be two real sources, and the default is
  // whichever starts first.
  await page.locator('[data-testid="captions-source"]').selectOption(speechClip.id);
  await page.waitForTimeout(300);
  await page.locator('[data-testid="captions-generate"]').click();
  console.log("WHISPER: generating — model download + transcription (up to 8 min)…");
  let whisperRun = null;
  try {
    whisperRun = await waitFor(async () => {
      const debug = await getAiDebug();
      if (debug.models["whisper-tiny"].status === "error") {
        throw new Error(`whisper model error: ${debug.models["whisper-tiny"].error ?? "unknown"}`);
      }
      const run = debug.lastCaptionRun;
      if (run !== null && run.engine === "whisper" && run.placed > 0) return run;
      const errorVisible = (await page.locator('[data-testid="captions-error"]').count()) === 1;
      if (errorVisible) {
        throw new Error(`panel error: ${await page.locator('[data-testid="captions-error"]').textContent()}`);
      }
      return null;
    }, 480000, "whisper caption run");
  } catch (error) {
    const debug = await getAiDebug();
    console.log(`WHISPER FAILURE: ${error.message}`);
    console.log(`WHISPER MODEL STATE: ${JSON.stringify(debug.models["whisper-tiny"])}`);
    check("Whisper captions generate from the real test clip", false, error.message);
  }
  if (whisperRun !== null) {
    whisperEngineLabel = whisperRun.engineLabel;
    const project2 = await getProject();
    const captionClips = clipsOnTrack(project2, "T1").filter((c) => c.caption === true);
    whisperTranscription = captionClips.map((c) => c.text?.text ?? "").join(" / ");
    console.log(`WHISPER ENGINE: ${whisperRun.engineLabel}`);
    console.log(`WHISPER TRANSCRIPTION: ${whisperTranscription}`);
    check("Whisper captions generate from the real test clip", true,
      `${whisperRun.placed} clip(s), ${whisperRun.segments} segment(s)`);
    check("Caption clips are editable Text clips on T1 (caption flag + text)",
      captionClips.length === whisperRun.placed &&
        captionClips.every((c) => typeof c.text?.text === "string" && c.text.text.length > 0),
      captionClips.map((c) => c.text?.text ?? "").join(" | "));
    check("Caption text mentions the spoken words",
      /hello|k3ycut|captions|timeline|working|test/i.test(whisperTranscription), whisperTranscription);
    await page.screenshot({ path: `${SHOTS}/step11-whisper-captions-1280x800.png` });
  }

  // --- 3. Beat detection on the 120 BPM click track ------------------------
  await page.locator('[data-testid="import-input"]').setInputFiles(CLICKS);
  await page.waitForTimeout(800);
  const { asset: clicks } = await waitForIndex("k3ycut-step11-clicks.wav");
  const a1Before = clipsOnTrack(await getProject(), "A1").length;
  await dragAssetToTimeline("k3ycut-step11-clicks.wav", LANE_Y.A1, 0.08);
  const project3 = await getProject();
  const a1clips = clipsOnTrack(project3, "A1");
  const clickClip = a1clips.find((c) => c.assetId === clicks.id);
  check("Click track is on A1 (one drop = one clip)",
    a1clips.length === a1Before + 1 && clickClip !== undefined,
    `startUs=${clickClip?.timelineStartUs ?? "none"}`);
  // Select the click clip as the beat source.
  const clickClipId = clickClip?.id ?? "";
  await page.locator('[data-testid="captions-source"]').selectOption(clickClipId);
  await page.waitForTimeout(300);
  await page.locator('[data-testid="beats-detect"]').click();
  const beatRun = await waitFor(async () => {
    const debug = await getAiDebug();
    if (debug.beats.markersUs.length >= 10) return debug.beats;
    const errorVisible = (await page.locator('[data-testid="beats-error"]').count()) === 1;
    if (errorVisible) throw new Error(await page.locator('[data-testid="beats-error"]').textContent());
    return null;
  }, 120000, "beat detection");
  console.log(`BEATS: ${beatRun.bpm.toFixed(1)} BPM, ${beatRun.markersUs.length} markers, confidence ${(beatRun.confidence * 100).toFixed(0)}%`);
  check("Beat detection finds ~120 BPM on the click track",
    Math.abs(beatRun.bpm - 120) < 6, `${beatRun.bpm.toFixed(1)} BPM`);
  check("Beat markers land on the timeline (≥14 for 8 s at 120 BPM)",
    beatRun.markersUs.length >= 14, `${beatRun.markersUs.length} markers`);
  const gaps = [];
  for (let i = 1; i < beatRun.markersUs.length; i += 1) {
    gaps.push((beatRun.markersUs[i] - beatRun.markersUs[i - 1]) / 1_000_000);
  }
  const medianGap = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  check("Beat markers are ~0.5 s apart", Math.abs(medianGap - 0.5) < 0.06, `median gap ${medianGap.toFixed(3)} s`);
  check("Beat result is shown in the panel",
    (await page.locator('[data-testid="beats-result"]').count()) === 1);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step11-timeline-captions-beats-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);

  // --- 4. .srt import + .vtt export round-trip ------------------------------
  const t1Before = clipsOnTrack(await getProject(), "T1").length;
  await page.locator('[data-testid="captions-import-input"]').setInputFiles(SRT);
  await waitFor(async () => {
    const project = await getProject();
    return clipsOnTrack(project, "T1").length >= t1Before + 2;
  }, 30000, ".srt import placing 2 clips");
  const project4 = await getProject();
  const imported = clipsOnTrack(project4, "T1").filter((c) => c.caption === true);
  check("Imported .srt places 2 caption clips on T1",
    imported.some((c) => c.text?.text === "Imported first cue") &&
      imported.some((c) => c.text?.text === "Imported second cue"),
    imported.map((c) => c.text?.text ?? "").join(" | "));
  const vttPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.locator('[data-testid="captions-export-vtt"]').click();
  const vttDownload = await vttPromise;
  const vttName = vttDownload.suggestedFilename();
  const vttFile = path.join(DOWNLOADS, vttName);
  await vttDownload.saveAs(vttFile);
  const vttText = readFileSync(vttFile, "utf8");
  check("Exported .vtt has a WEBVTT header and the imported cues",
    vttText.startsWith("WEBVTT") &&
      vttText.includes("Imported first cue") &&
      vttText.includes("Imported second cue"),
    vttName);
  const srtPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.locator('[data-testid="captions-export-srt"]').click();
  const srtDownload = await srtPromise;
  const srtName = srtDownload.suggestedFilename();
  const srtFile = path.join(DOWNLOADS, srtName);
  await srtDownload.saveAs(srtFile);
  const srtText = readFileSync(srtFile, "utf8");
  check("Exported .srt round-trips the cues with comma timestamps",
    srtText.includes("Imported first cue") && /-->\s*\d\d:\d\d:\d\d,\d\d\d/.test(srtText),
    srtName);
  await closeCaptionsPanel();

  // --- 5. Transcript fallback (fresh project) --------------------------------
  await freshProject();
  await page.locator('[data-testid="import-input"]').setInputFiles(SPEECH);
  await page.waitForTimeout(800);
  const { asset: speechT } = await waitForIndex("k3ycut-step11-speech.webm");
  await dragAssetToTimeline("k3ycut-step11-speech.webm", LANE_Y.V1, 0.08);
  const speechClipT = clipsOnTrack(await getProject(), "V1").find((c) => c.assetId === speechT.id);
  check("Captions panel opens (transcript phase)", await openCaptionsPanel());
  await page.locator('[data-testid="captions-source"]').selectOption(speechClipT.id);
  await page.waitForTimeout(300);
  await page.getByRole("radio", { name: /Transcript/ }).click();
  await page.locator('[data-testid="captions-transcript"]').fill(
    "First spoken line here. And a second line follows.",
  );
  await page.locator('[data-testid="captions-generate"]').click();
  await waitFor(async () => {
    const project = await getProject();
    return clipsOnTrack(project, "T1").filter((c) => c.caption === true).length >= 2;
  }, 30000, "transcript captions");
  const transcriptRun = (await getAiDebug()).lastCaptionRun;
  check("Transcript fallback places timed caption clips",
    transcriptRun !== null && transcriptRun.engine === "transcript" && transcriptRun.placed === 2,
    `engine=${transcriptRun?.engineLabel ?? "?"} placed=${transcriptRun?.placed ?? 0}`);
  await closeCaptionsPanel();

  // --- 6. Background removal: model, effect, masks ---------------------------
  // Fresh browser for this phase (see launchAppBrowser): the bg
  // model's fetches hang when they reuse this VM's pooled
  // connections from the Whisper downloads, so this phase runs in
  // its own browser with fresh connections.
  try {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
  } catch { /* already gone */ }
  ({ browser, context, page } = await launchAppBrowser());
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await page.locator('[data-testid="import-input"]').setInputFiles(SPEECH);
  await page.waitForTimeout(800);
  const { asset: speechB } = await waitForIndex("k3ycut-step11-speech.webm");
  await dragAssetToTimeline("k3ycut-step11-speech.webm", LANE_Y.V1, 0.08);
  // Select the V1 clip by clicking it on the canvas.
  const project6 = await getProject();
  const speechClipBg = clipsOnTrack(project6, "V1").find((c) => c.assetId === speechB.id);
  const canvas = page.locator("canvas[data-testid='timeline-canvas']");
  const canvasBox = await canvas.boundingBox();
  if (canvasBox === null || speechClipBg === undefined) throw new Error("timeline canvas or clip missing");
  const clickX = canvasBox.x + ((speechClipBg.timelineStartUs / 1_000_000) * 16) + 10;
  const clickY = canvasBox.y + LANE_Y.V1;
  await page.mouse.click(clickX, clickY);
  await page.waitForTimeout(400);
  check("Captions panel opens (bg phase)", await openCaptionsPanel());
  // The bg-apply button is only enabled when a video clip is
  // selected — its state proves the canvas click selected the clip.
  check("V1 clip is selected for background removal",
    await page.locator('[data-testid="bg-apply"]').isEnabled(),
    `clip=${speechClipBg.id}`);
  await page.locator('[data-testid="model-download-bg-remove"]').click();
  console.log("BG-REMOVE: downloading MODNet model (up to 5 min, one retry on failure)…");
  let bgReady = false;
  let bgFailure = "";
  for (let attempt = 1; attempt <= 2 && !bgReady; attempt += 1) {
    try {
      bgReady = await waitFor(async () => {
        const debug = await getAiDebug();
        const state = debug.models["bg-remove"];
        if (state.status === "error") throw new Error(`bg model error: ${state.error ?? "unknown"}`);
        return state.status === "ready";
      }, 300000, "bg-remove model ready");
    } catch (error) {
      bgFailure = error instanceof Error ? error.message : String(error);
      console.log(`BG MODEL ATTEMPT ${attempt} FAILURE: ${bgFailure}`);
      if (attempt === 1) {
        await page.locator('[data-testid="model-download-bg-remove"]').click();
        console.log("BG-REMOVE: retrying the download…");
      }
    }
  }
  if (!bgReady) {
    check("Background-removal model downloads and loads", false, bgFailure);
  }
  if (bgReady) {
    const bgState = (await getAiDebug()).models["bg-remove"];
    console.log(`BG DEVICE: ${bgState.device ?? "?"}`);
    check("Background-removal model downloads and loads", true, `device=${bgState.device ?? "?"}`);
    await page.locator('[data-testid="bg-apply"]').click();
    await page.waitForTimeout(400);
    const project7 = await getProject();
    const appliedClip = clipsOnTrack(project7, "V1").find((c) => c.assetId === speechB.id);
    check("bg-remove effect is on the selected clip",
      appliedClip?.effects.some((e) => e.shaderId === "bg-remove") === true);
    // The clip sits at ~44.4 s (first free V1 slot); playing from
    // 0 would never show it, so seek the playhead onto the clip
    // first. The open Captions drawer covers the clip's ruler
    // position, so close it, re-measure the canvas (the layout
    // widens when the drawer closes), then click the ruler above
    // the clip and confirm the playhead actually moved.
    await closeCaptionsPanel();
    const canvasBox2 = await canvas.boundingBox();
    if (canvasBox2 === null) throw new Error("timeline canvas has no bounding box");
    const seekX = canvasBox2.x + ((speechClipBg.timelineStartUs / 1_000_000) * 16) + 2;
    await page.mouse.click(seekX, canvasBox2.y + 12);
    await page.waitForTimeout(500);
    const playhead = await page.evaluate(() => window.__k3ycutPlaybackDebug().playheadUs);
    check("Playhead seeks onto the bg clip",
      Math.abs(playhead - speechClipBg.timelineStartUs) < 1_000_000,
      `playheadUs=${playhead}`);
    // Play so the compositor requests masks for real frames, then
    // poll: mask computation is async (wasm inference per 500 ms
    // bucket) and may lag playback, so wait for both counters
    // instead of asserting once.
    await page.keyboard.press(" ");
    await page.waitForTimeout(8000);
    await page.keyboard.press(" ");
    await page.waitForTimeout(500);
    let bgStats = (await getAiDebug()).bg;
    try {
      bgStats = await waitFor(async () => {
        const stats = (await getAiDebug()).bg;
        if (stats.computed > 0 && stats.applied > 0) return stats;
        return null;
      }, 90000, "bg masks computed and applied");
    } catch {
      // One nudge: if masks computed but were never applied, a
      // short play burst forces fresh draws that pick them up.
      if (bgStats.computed > 0) {
        await page.keyboard.press(" ");
        await page.waitForTimeout(2000);
        await page.keyboard.press(" ");
        await page.waitForTimeout(500);
        bgStats = (await getAiDebug()).bg;
      }
    }
    console.log(`BG MASKS: computed=${bgStats.computed} applied=${bgStats.applied} device=${bgStats.device ?? "?"}`);
    check("ONNX segmentation computed masks for real frames", bgStats.computed > 0,
      `computed=${bgStats.computed}`);
    check("Masks were applied by the compositor", bgStats.applied > 0,
      `applied=${bgStats.applied}`);
    await page.screenshot({ path: `${SHOTS}/step11-bg-removal-1280x800.png` });
  }
  await closeCaptionsPanel();

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  console.log(`\nWHISPER ENGINE (final): ${whisperEngineLabel}`);
  console.log(`WHISPER TRANSCRIPTION (final): ${whisperTranscription}`);
} catch (error) {
  console.error(`VERIFY CRASH: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  results.push({ name: "script completed without crashing", ok: false, detail: String(error) });
} finally {
  // Each teardown step gets its own try/catch so one hanging
  // close cannot block the rest — and the watchdog above forces
  // the exit if anything here still hangs. browser.close() itself
  // gets a 10 s race: a launched Chromium keeps the Node event
  // loop alive, so a hanging close would hang the script forever.
  try {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
  } catch { /* already gone */ }
  try { await proxy.close(); } catch { /* already gone */ }
  try { process.kill(-preview.pid, "SIGKILL"); } catch { /* already gone */ }
  preview.kill();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
clearTimeout(watchdog);
process.exit(failed === 0 ? 0 : 1);
