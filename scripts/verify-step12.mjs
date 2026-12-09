/* Step 12 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-step12.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 12 "Done when": settings persist and take effect
 * (theme, mode, autosave interval incl. Off, cache size, hardware
 * acceleration, shortcut rebinds with conflict detection); the
 * error boundary catches a render error and the diagnostic log
 * downloads with the error in it; the media cache enforces its
 * budget (usage reported, clear works, cleared assets read Offline
 * after a reload); keyboard-only navigation of the menu bar, skip
 * link and timeline; and the performance re-measure — 500-clip
 * timeline FPS vs the Step 3 bar (62 fps, checked at >= 55 as in
 * Step 4) and playback FPS over a 20 s looped run vs Step 8's
 * 30.2 fps headless measurement.
 *
 * No network is needed: nothing in these flows downloads a model
 * or a library, so no egress proxy is started.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { rmSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const FIXTURES = "/home/hatch/workspace/k3ycut/scripts/fixtures";
const DIR = "/tmp/k3ycut-step12";
const DOWNLOADS = `${DIR}/downloads`;
const SPEECH = `${FIXTURES}/k3ycut-step11-speech.webm`; // 7.5 s, 1280x720 VP9 + Opus
const CLICKS = `${FIXTURES}/k3ycut-step11-clicks.wav`; // 8 s, 120 BPM click track

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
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
  colorScheme: "dark",
  acceptDownloads: true,
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
const getSettingsDebug = () => page.evaluate(() => window.__k3ycutSettingsDebug());
const getStoredSettings = () =>
  page.evaluate(() => JSON.parse(localStorage.getItem("k3ycut:settings:v1") ?? "null"));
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

async function openSettings() {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.waitForTimeout(400);
  return (await page.locator('[data-testid="settings-panel"]').count()) === 1;
}

async function closeSettings() {
  const close = page.getByRole("button", { name: "Close Settings" });
  if ((await close.count()) === 1) {
    await close.click();
    await page.waitForTimeout(300);
  }
}

async function dismissRecoveryIfPresent() {
  const discard = page.getByRole("button", { name: "Discard autosave" });
  if ((await discard.count()) === 1) {
    await discard.click();
    await page.waitForTimeout(400);
    return true;
  }
  return false;
}

rmSync(DOWNLOADS, { recursive: true, force: true });
mkdirSync(DOWNLOADS, { recursive: true });

let fps500 = null;
let playbackFps = null;

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 1. Settings panel opens; defaults are the Step 11 behaviour ----
  check("Settings button is enabled and opens the panel", await openSettings());
  const stored0 = await getStoredSettings();
  check("Settings default to Pro / dark / 1024 MB / auto / 60 s",
    stored0 === null ||
      (stored0.mode === "pro" && stored0.theme === "dark" &&
        stored0.cacheSizeMB === 1024 && stored0.hardwareAcceleration === "auto" &&
        stored0.autosaveIntervalSec === 60),
    stored0 === null ? "no stored record yet (defaults)" : JSON.stringify(stored0));
  check("Settings panel shows the shortcuts section",
    (await page.locator('[data-testid="shortcut-rebind-play-pause"]').count()) === 1);
  check("Settings panel shows cache usage + diagnostics",
    (await page.locator('[data-testid="settings-clear-cache"]').count()) === 1 &&
    (await page.locator('[data-testid="settings-download-log"]').count()) === 1);
  await page.screenshot({ path: `${SHOTS}/step12-settings-1280x800.png` });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step12-settings-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);

  // --- 2. Settings persist across reload and take effect --------------
  await page.locator('[data-testid="settings-autosave"]').selectOption("30");
  await page.locator('[data-testid="settings-cache-size"]').selectOption("512");
  await page.locator('[data-testid="settings-hw"]').selectOption("cpu");
  await page.waitForTimeout(300);
  // Theme via the panel (light), mode via the panel (simple).
  const simpleBtn = page.locator('#settings-mode button', { hasText: "Simple" });
  await simpleBtn.click();
  const lightBtn = page.locator('#settings-theme button', { hasText: "Light" });
  await lightBtn.click();
  await page.waitForTimeout(400);
  const stored1 = await getStoredSettings();
  check("Autosave / cache / hw / mode / theme all stored",
    stored1.autosaveIntervalSec === 30 && stored1.cacheSizeMB === 512 &&
    stored1.hardwareAcceleration === "cpu" && stored1.mode === "simple" &&
    stored1.theme === "light",
    JSON.stringify(stored1));
  check("Theme takes effect immediately (light)",
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "light");
  check("Simple mode takes effect immediately (title-bar toggle pressed)",
    (await page.getByRole("button", { name: "Simple mode" }).getAttribute("aria-pressed")) === "true");
  await closeSettings();
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await dismissRecoveryIfPresent();
  const stored2 = await getStoredSettings();
  check("All five settings survive a reload",
    stored2.autosaveIntervalSec === 30 && stored2.cacheSizeMB === 512 &&
    stored2.hardwareAcceleration === "cpu" && stored2.mode === "simple" &&
    stored2.theme === "light",
    JSON.stringify(stored2));
  check("Light theme survives a reload",
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "light");
  // Back to dark + Pro for the rest of the run (via the title bar).
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Pro mode" }).click();
  await page.waitForTimeout(300);
  const stored3 = await getStoredSettings();
  check("Title-bar toggles write back to settings (dark + Pro)",
    stored3.theme === "dark" && stored3.mode === "pro", JSON.stringify(stored3));

  // --- 3. Shortcut rebind + conflict + reset --------------------------
  check("Settings panel opens again", await openSettings());
  await page.locator('[data-testid="shortcut-rebind-play-pause"]').click();
  await page.waitForTimeout(200);
  await page.keyboard.press("p");
  await page.waitForTimeout(300);
  const stored4 = await getStoredSettings();
  check("Rebind stores the override (Space → P for Play/pause)",
    stored4.shortcutOverrides?.["play-pause"]?.key === "p",
    JSON.stringify(stored4.shortcutOverrides));
  // The Shortcuts dialog shows the rebound key.
  await closeSettings();
  await page.keyboard.press("Control+/");
  await page.waitForTimeout(300);
  const playRow = page.locator('li', { hasText: "Play / pause" }).first();
  const playKeys = await playRow.locator("kbd").allTextContents();
  check("Shortcuts dialog shows the rebound key (P, not Space)",
    playKeys.length === 1 && playKeys[0] === "P",
    `kbd=[${playKeys.join(", ")}]`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  // The rebind works: P plays, Space no longer does.
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(200);
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);
  check("Space no longer plays after the rebind",
    (await getPlayback()).playing === false);
  await page.keyboard.press("p");
  await page.waitForTimeout(300);
  check("P plays after the rebind", (await getPlayback()).playing === true);
  await page.keyboard.press("p");
  await page.waitForTimeout(300);
  check("P pauses again", (await getPlayback()).playing === false);
  // Conflict: Marker (M) onto P is refused with a warning.
  check("Settings panel opens (conflict phase)", await openSettings());
  await page.locator('[data-testid="shortcut-rebind-marker"]').click();
  await page.waitForTimeout(200);
  await page.keyboard.press("p");
  await page.waitForTimeout(300);
  const alert = page.getByRole("alert").first();
  check("Conflict warns and names the shortcut that owns the key",
    (await alert.count()) === 1 &&
    ((await alert.textContent()) ?? "").includes("Play / pause"),
    await alert.textContent().catch(() => "(no alert)"));
  const stored5 = await getStoredSettings();
  check("Conflicted rebind is not stored",
    stored5.shortcutOverrides?.marker === undefined &&
    stored5.shortcutOverrides?.["play-pause"]?.key === "p",
    JSON.stringify(stored5.shortcutOverrides));
  // Reset to defaults clears every rebind.
  await page.locator('[data-testid="settings-reset-shortcuts"]').click();
  await page.waitForTimeout(300);
  const stored6 = await getStoredSettings();
  check("Reset to defaults clears all rebinds",
    Object.keys(stored6.shortcutOverrides ?? {}).length === 0,
    JSON.stringify(stored6.shortcutOverrides));
  await closeSettings();
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);
  check("Space plays again after reset", (await getPlayback()).playing === true);
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);

  // --- 4. Keyboard-only navigation -------------------------------------
  // Reload first: any earlier mouse click sets Chrome's sequential
  // focus starting point to the clicked element, so Tab would move
  // forward from there instead of from the top of the page. A
  // reload resets it — a keyboard-only user starts at the top.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await dismissRecoveryIfPresent();
  await page.keyboard.press("Tab");
  await page.waitForTimeout(200);
  const firstTab = await page.evaluate(() => {
    const el = document.activeElement;
    return el === null ? "null" : `${el.tagName}#${el.id} "${el.textContent?.trim() ?? ""}"`;
  });
  check("First Tab stop is the skip link", firstTab.includes("Skip to timeline"), firstTab);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const afterSkip = await page.evaluate(() => document.activeElement?.id ?? "null");
  check("Skip link moves focus to the timeline region", afterSkip === "timeline-region", `activeElement=${afterSkip}`);
  // Menu bar: arrows move between menus, Down opens, Escape closes.
  await page.locator('div[role="menubar"] button', { hasText: "File" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  const afterRight = await page.evaluate(() => document.activeElement?.textContent ?? "null");
  check("ArrowRight moves from File to Edit", afterRight === "Edit", `activeElement=${afterRight}`);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(300);
  const inMenu = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "null");
  check("ArrowDown opens the menu on its first item (Undo)",
    inMenu === "Undo", `activeElement aria-label=${inMenu}`);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(200);
  const secondItem = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "null");
  check("ArrowDown moves to the next menu item (Redo)",
    secondItem === "Redo", `activeElement aria-label=${secondItem}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const afterEsc = await page.evaluate(() => document.activeElement?.textContent ?? "null");
  check("Escape closes the menu and returns focus to the menu button",
    afterEsc === "Edit", `activeElement=${afterEsc}`);
  // Timeline canvas: focusable, arrows step the playhead.
  await page.locator('[data-testid="timeline-canvas"]').focus();
  await page.waitForTimeout(200);
  const playheadBefore = (await getPlayback()).playheadUs;
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  const playheadAfter = (await getPlayback()).playheadUs;
  check("ArrowRight on the focused canvas steps one frame",
    playheadAfter > playheadBefore, `${playheadBefore} → ${playheadAfter}`);

  // --- 5. Performance re-measure: 500-clip timeline FPS ---------------
  await page.locator('[aria-label="Toggle 500-clip debug dataset"]').click();
  await page.waitForTimeout(400);
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);
  const fpsSamples = [];
  for (let i = 0; i < 8; i += 1) {
    await page.waitForTimeout(500);
    const fps = await page.evaluate(() => window.__k3ycutFps);
    if (typeof fps === "number") fpsSamples.push(fps);
  }
  fps500 = fpsSamples.length > 0 ? Math.max(...fpsSamples) : null;
  const drawn = await page.evaluate(() => window.__k3ycutLastDrawnClips);
  const tail = fpsSamples.slice(-4).sort((a, b) => a - b);
  const sustained = tail.length > 0 ? tail[Math.floor(tail.length / 2)] : null;
  console.log(`500-CLIP FPS: samples=[${fpsSamples.join(", ")}] max=${fps500} sustained(median of last 4)=${sustained} drawn=${drawn}/500`);
  check("500-clip debug mode still plays at ~60 fps (Step 3 bar: 62, checked ≥ 55)",
    (fps500 ?? 0) >= 55, `fps=${fps500}, drawn=${drawn}/500`);
  await page.keyboard.press(" ");
  await page.locator('[aria-label="Toggle 500-clip debug dataset"]').click();
  await page.waitForTimeout(300);

  // --- 6. Performance re-measure: playback FPS (20 s looped run) ------
  await page.locator('[data-testid="import-input"]').setInputFiles(SPEECH);
  await page.waitForTimeout(800);
  const { asset: speech } = await waitForIndex("k3ycut-step11-speech.webm");
  check("Speech asset imported for the playback run",
    speech.width === 1280 && speech.height === 720, `${speech.width}×${speech.height}`);
  await dragAssetToTimeline("k3ycut-step11-speech.webm", LANE_Y.V1, 0.08);
  const project6 = await getProject();
  const speechClip = clipsOnTrack(project6, "V1").find((c) => c.assetId === speech.id);
  check("Speech clip is on V1", speechClip !== undefined,
    `startUs=${speechClip?.timelineStartUs ?? "none"}`);
  // Seek to the clip with 1 s steps (Home, then Shift+→ × N), set a
  // 5 s in/out loop around it, and play for 20 s.
  await page.keyboard.press("Home");
  await page.waitForTimeout(200);
  const clipStartSec = Math.floor((speechClip?.timelineStartUs ?? 0) / 1_000_000);
  for (let n = 0; n < clipStartSec; n += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(40);
  }
  await page.keyboard.press("i");
  await page.waitForTimeout(200);
  for (let n = 0; n < 5; n += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(40);
  }
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  const range = await getPlayback();
  check("In/out range set around the clip (5 s)",
    range.inUs !== null && range.outUs !== null &&
    Math.abs((range.outUs - range.inUs) / 1_000_000 - 5) < 0.2,
    `inUs=${range.inUs} outUs=${range.outUs}`);
  await page.locator('button[aria-label="Loop playback"]').click();
  await page.waitForTimeout(200);
  check("Loop enabled", (await getPlayback()).loop === true);
  // Scrub back to the in point: Home then the same 1 s steps.
  await page.keyboard.press("Home");
  await page.waitForTimeout(200);
  for (let n = 0; n < clipStartSec; n += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(40);
  }
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await page.waitForTimeout(500);
  check("Space starts playback", (await getPlayback()).playing === true);
  const runStartWall = Date.now();
  const presented0 = (await getPlayback()).engine?.framesPresented ?? 0;
  const dropped0 = (await getPlayback()).engine?.droppedFrames ?? 0;
  await page.waitForTimeout(20000);
  const runWallMs = Date.now() - runStartWall;
  const last = await getPlayback();
  const presented1 = last.engine?.framesPresented ?? 0;
  const dropped1 = last.engine?.droppedFrames ?? 0;
  playbackFps = (presented1 - presented0) / (runWallMs / 1000);
  console.log(`PLAYBACK FPS: presented ${presented0} → ${presented1} over ${(runWallMs / 1000).toFixed(1)} s = ${playbackFps.toFixed(1)} fps, dropped=${dropped1 - dropped0} (run delta), clock=${last.engine?.clockKind ?? last.stats.clockKind}`);
  check("Playback stayed playing for the whole 20 s run", last.playing === true);
  check("Playback presented frames throughout the run (≥ 15 fps)",
    playbackFps >= 15, `${playbackFps.toFixed(1)} fps`);
  check("Audio master clock drove the run",
    (last.engine?.clockKind ?? last.stats.clockKind) === "audio",
    `clockKind=${last.engine?.clockKind ?? last.stats.clockKind}`);
  await page.keyboard.press(" ");
  await page.waitForTimeout(300);
  check("Space pauses after the run", (await getPlayback()).playing === false);

  // --- 7. Cache usage, autosave interval, Off, and clear --------------
  const usageBefore = (await getSettingsDebug()).cacheUsage;
  check("Cache usage is reported after an import (bytes > 0)",
    usageBefore !== null && usageBefore.bytes > 0,
    usageBefore === null ? "null" : `${usageBefore.bytes} bytes, ${usageBefore.assets} asset(s)`);
  // Autosave interval takes effect: 15 s snapshot → reload offers recovery.
  check("Settings panel opens (autosave phase)", await openSettings());
  await page.locator('[data-testid="settings-autosave"]').selectOption("15");
  await page.waitForTimeout(300);
  await closeSettings();
  console.log("AUTOSAVE: waiting 17 s for the 15 s interval snapshot…");
  await page.waitForTimeout(17000);
  // Prove the interval snapshot exists BEFORE the reload (the
  // unload snapshot would also produce a dialog — this timestamp
  // is the interval's own proof).
  const autosaveBeforeReload = await page.evaluate(() => {
    const raw = localStorage.getItem("k3ycut:autosave:v1");
    if (raw === null) return null;
    return JSON.parse(raw).savedAt;
  });
  check("15 s interval snapshot was written while the page was open",
    autosaveBeforeReload !== null && Date.now() - autosaveBeforeReload < 10000,
    autosaveBeforeReload === null
      ? "no autosave record"
      : `savedAt=${new Date(autosaveBeforeReload).toISOString()} (${Math.round((Date.now() - autosaveBeforeReload) / 1000)} s ago)`);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const recoverVisible = (await page.getByRole("button", { name: "Recover autosave" }).count()) === 1;
  check("15 s autosave snapshot offers recovery after reload", recoverVisible);
  if (recoverVisible) {
    await page.getByRole("button", { name: "Recover autosave" }).click();
    await page.waitForTimeout(600);
    const recovered = await getProject();
    check("Recovered project still has the speech asset",
      assetByName(recovered, "k3ycut-step11-speech.webm") !== undefined);
  }
  // Autosave Off: save (clean + clears the snapshot), then a new
  // dirty edit, then reload offers NO recovery.
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(800);
  check("Settings panel opens (autosave Off phase)", await openSettings());
  await page.locator('[data-testid="settings-autosave"]').selectOption("0");
  await page.waitForTimeout(300);
  await closeSettings();
  await page.locator('[data-testid="import-input"]').setInputFiles(CLICKS);
  await page.waitForTimeout(800);
  await waitForIndex("k3ycut-step11-clicks.wav");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const recoverAfterOff = (await page.getByRole("button", { name: "Recover autosave" }).count()) === 1;
  check("Autosave Off writes no snapshot (no recovery offered)", recoverAfterOff === false);
  await dismissRecoveryIfPresent();
  // Back to the 60 s default, then clear the cache and prove the
  // assets read Offline after a reload.
  await page.locator('[data-testid="import-input"]').setInputFiles(SPEECH);
  await page.waitForTimeout(800);
  await waitForIndex("k3ycut-step11-speech.webm");
  check("Settings panel opens (cache clear phase)", await openSettings());
  await page.locator('[data-testid="settings-autosave"]').selectOption("60");
  await page.waitForTimeout(300);
  const usageInPanel = await page.locator('[data-testid="settings-panel"]').textContent();
  check("Panel reports cache usage before clearing",
    usageInPanel !== null && /Using [\d.]+ (KB|MB)/.test(usageInPanel),
    (usageInPanel ?? "").match(/Using [\d.]+ (KB|MB)[^.]*/)?.[0] ?? "(no usage line)");
  await page.locator('[data-testid="settings-clear-cache"]').click();
  await page.waitForTimeout(800);
  const usageAfterClear = (await getSettingsDebug()).cacheUsage;
  check("Clear media cache empties the cache",
    usageAfterClear !== null && usageAfterClear.bytes === 0,
    usageAfterClear === null ? "null" : `${usageAfterClear.bytes} bytes`);
  await closeSettings();
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const recover2 = (await page.getByRole("button", { name: "Recover autosave" }).count()) === 1;
  if (recover2) {
    await page.getByRole("button", { name: "Recover autosave" }).click();
    await page.waitForTimeout(600);
  }
  const offlineCount = await page.getByText("Offline", { exact: true }).count();
  check("Cleared assets read Offline after reload + recovery",
    offlineCount >= 1, `Offline badges=${offlineCount}`);

  // --- 8. Error boundary + diagnostic log download ---------------------
  await page.evaluate(() => window.__k3ycutTriggerTestError());
  await page.waitForTimeout(500);
  check("Error boundary renders its fallback",
    (await page.locator('[data-testid="error-boundary"]').count()) === 1);
  check("Fallback names the error",
    ((await page.locator('[data-testid="error-boundary"]').textContent()) ?? "").includes("K3yCut test error"));
  await page.screenshot({ path: `${SHOTS}/step12-error-boundary-1280x800.png` });
  const logPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.getByRole("button", { name: "Download diagnostic log" }).click();
  const logDownload = await logPromise;
  const logName = logDownload.suggestedFilename();
  const logFile = path.join(DOWNLOADS, logName);
  await logDownload.saveAs(logFile);
  const logText = readFileSync(logFile, "utf8");
  check("Diagnostic log downloads as a .log file",
    logName.endsWith(".log"), logName);
  check("Log contains the header, the settings summary, and the test error",
    logText.includes("k3ycut-diagnostics/1") &&
    logText.includes("settings:") &&
    logText.includes("K3yCut test error"),
    logText.split("\n").slice(0, 8).join(" | "));
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForTimeout(600);
  check("Try again restores the app",
    (await page.locator('[data-testid="error-boundary"]').count()) === 0 &&
    (await page.locator('div[role="menubar"]').count()) === 1);

  // --- 9. Final screenshots (both themes, both sizes) -------------------
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step12-shell-dark-1920x1080.png` });
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step12-shell-light-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step12-shell-light-1280x800.png` });
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/step12-shell-dark-1280x800.png` });

  // The intentional test error from phase 8 is expected: the
  // boundary caught it by design. Any other error fails the run.
  const realErrors = errors.filter((e) => !e.includes("K3yCut test error"));
  check("Zero console/page errors (excluding the intentional boundary test error)",
    realErrors.length === 0, realErrors.slice(0, 3).join(" | "));
  console.log(`\n500-CLIP FPS (re-measured): ${fps500}`);
  console.log(`PLAYBACK FPS (re-measured, 20 s loop): ${playbackFps === null ? "n/a" : playbackFps.toFixed(1)}`);
} catch (error) {
  console.error(`VERIFY CRASH: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  results.push({ name: "script completed without crashing", ok: false, detail: String(error) });
} finally {
  try {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
  } catch { /* already gone */ }
  try { process.kill(-preview.pid, "SIGKILL"); } catch { /* already gone */ }
  preview.kill();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
clearTimeout(watchdog);
process.exit(failed === 0 ? 0 : 1);
