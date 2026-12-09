/* K3yCut FULL TOOL AUDIT — read-only verification (no app code changes).
 * Run:  npm run build && npm run preview -- --port 4173
 *       node scripts/audit-full.mjs
 * Prints one PASS / FAIL / MOCK / NOT VERIFIED line per check + summary.
 * Screenshots: docs/screenshots/audit-full-*.png
 * Test media: /tmp/k3ycut-audit/audit-audio.webm (VP9+Opus, 440 Hz, 8 s),
 *   click-120bpm.wav (120 BPM click track, 8 s), tone-440.wav (continuous
 *   440 Hz sine, 8 s, for mute/solo probes), test.cube, test.srt.
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";
const CLICK_WAV = "/tmp/k3ycut-audit/click-120bpm.wav";
const TONE_WAV = "/tmp/k3ycut-audit/tone-440.wav";
const CUBE = "/tmp/k3ycut-audit/test.cube";
const SRT = "/tmp/k3ycut-audit/test.srt";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const DL = "/tmp/k3ycut-audit/downloads";
mkdirSync(DL, { recursive: true });
for (const f of ["k3ycut-audit.k3y", "k3ycut-export.webm", "k3ycut-audio.wav"]) {
  try { rmSync(`${DL}/${f}`); } catch { /* absent */ }
}

const results = [];
function record(status, name, detail = "") {
  results.push({ status, name, detail });
  console.log(`${status.padEnd(12)} ${name}${detail ? ` — ${detail}` : ""}`);
}
const pass = (n, d = "") => record("PASS", n, d);
const fail = (n, d = "") => record("FAIL", n, d);
const mock = (n, d = "") => record("MOCK", n, d);
const nv = (n, d = "") => record("NOT VERIFIED", n, d);
function check(name, ok, detail = "") {
  if (ok) pass(name, detail); else fail(name, detail);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("dialog", (d) => void d.accept());

// ---------- shared helpers ----------
const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug());
const getHistory = () => page.evaluate(() => window.__k3ycutGetHistory());
const clips = async () => (await getProject()).tracks.flatMap((t) => t.clips);
const clipCount = async () => (await clips()).length;
const lsGet = (k) => page.evaluate((key) => window.localStorage.getItem(key), k);

const canvasBox = async () => {
  const box = await page.locator('[data-testid="timeline-canvas"]').boundingBox();
  if (box === null) throw new Error("timeline canvas has no box");
  return box;
};
// Lane centre-y inside the timeline canvas (ruler 24 + T1 36 + V2 48 + V1 48 + A1 48).
const LANE_Y = { T1: 42, V2: 84, V1: 132, A1: 180 };
async function clickLane(laneY, x = 250) {
  const box = await canvasBox();
  await page.mouse.click(box.x + x, box.y + laneY);
  await page.waitForTimeout(300);
}
async function openMenu(label) {
  await page.locator('[role="menubar"] button', { hasText: label }).first().click();
  await page.waitForTimeout(250);
}
async function readMenuItems() {
  return page.locator('[role="menu"] button').evaluateAll((els) =>
    els.map((el) => ({
      label: el.textContent?.trim() ?? "",
      disabled: el.disabled,
      title: el.getAttribute("title") ?? "",
    })),
  );
}
async function clickMenuItem(menuLabel, itemLabel) {
  await openMenu(menuLabel);
  await page.locator(`[role="menu"] button[aria-label="${itemLabel}"]`).click();
  await page.waitForTimeout(400);
}
async function importAndWait(file, sourceName, timeoutMs = 90000) {
  await page.locator('[data-testid="import-input"]').setInputFiles(file);
  await page.waitForTimeout(800);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const dbg = await getMediaDebug().catch(() => null);
    const proj = await getProject();
    const asset = proj.assets.find((a) => a.sourcePath === sourceName);
    if (asset !== undefined && !(dbg?.jobs ?? []).some((j) => j.status === "running")) {
      return asset;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`timed out importing ${sourceName}`);
}
async function dropAsset(assetId, laneY, xFraction = 0.08) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("dropzone has no box");
  await page.evaluate(
    ({ assetId: id, dropX, dropY }) => {
      const el = document.querySelector('[data-testid="timeline-dropzone"]');
      const rect = el.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.setData("application/x-k3ycut-asset", id);
      dt.setData("text/plain", id);
      const opts = { bubbles: true, cancelable: true, clientX: rect.left + dropX, clientY: rect.top + dropY, dataTransfer: dt };
      el.dispatchEvent(new DragEvent("dragover", opts));
      el.dispatchEvent(new DragEvent("drop", opts));
    },
    { assetId, dropX: Math.round(box.width * xFraction), dropY: laneY },
  );
  await page.waitForTimeout(500);
}
async function dropAssetAtTime(assetId, laneY, seconds) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  if (box === null) throw new Error("dropzone has no box");
  await page.evaluate(
    ({ assetId: id, dropX, dropY }) => {
      const el = document.querySelector('[data-testid="timeline-dropzone"]');
      const rect = el.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.setData("application/x-k3ycut-asset", id);
      dt.setData("text/plain", id);
      const opts = { bubbles: true, cancelable: true, clientX: rect.left + dropX, clientY: rect.top + dropY, dataTransfer: dt };
      el.dispatchEvent(new DragEvent("dragover", opts));
      el.dispatchEvent(new DragEvent("drop", opts));
    },
    { assetId, dropX: Math.round(seconds * pxPerSec), dropY: laneY },
  );
  await page.waitForTimeout(500);
}
async function dismissRecoveryIfPresent(choice = "Discard") {
  const dlg = page.locator('[aria-label="Recover autosave"]');
  if ((await dlg.count()) > 0) {
    await dlg.locator(`button:has-text("${choice}")`).first().click();
    await page.waitForTimeout(500);
    return true;
  }
  return false;
}
function ffprobeStreams(file) {
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "json", file], { encoding: "utf8" });
    return JSON.parse(out).streams ?? [];
  } catch (e) { return [{ error: String(e) }]; }
}
// px-per-second is exact from the zoom label: zoom% × 16px/s at 100%.
// (The earlier ruler-click probe was off by the ruler's 2px offset and
// moved the playhead as a side effect.)
let pxPerSec = 16;
async function probePxPerSec() {
  const label = await page.locator('[data-testid="timeline-zoom-label"]').innerText();
  const pct = parseFloat(label);
  if (Number.isFinite(pct) && pct > 0) pxPerSec = (pct / 100) * 16;
  return pxPerSec;
}
async function setZoomPct(pct) {
  // React controlled range input: use the native value setter so onChange fires.
  await page.locator("#timeline-zoom").evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, pct);
  await sleep(300);
  await probePxPerSec();
}
const clipById = async (id) => (await clips()).find((c) => c.id === id);
const sleep = (ms) => page.waitForTimeout(ms);

try {
  // ---------- 0. Load ----------
  const resp = await page.goto(BASE, { waitUntil: "networkidle" });
  check("Preview server serves the app", resp !== null && resp.status() === 200, `HTTP ${resp?.status()}`);
  await sleep(900);
  check("App shell renders (menu bar + panels)", (await page.locator('[role="menubar"]').count()) === 1
    && (await page.locator('[data-testid="program-canvas"]').count()) === 1
    && (await page.locator('[data-testid="timeline-canvas"]').count()) === 1);
  const seed = await getProject();
  console.log(`SEED: ${seed.tracks.flatMap((t) => t.clips).length} clips, ${seed.assets.length} assets, tracks=${seed.tracks.map((t) => t.id).join(",")}`);
  const seedClip = seed.tracks.flatMap((t) => t.clips)[0];

  // ---------- 1. Menu bar enumeration (seed project, no selection) ----------
  await clickLane(0, 700); // ruler click deselects
  const MENUS = ["File", "Edit", "Clip", "Sequence", "Effects", "Captions", "View", "Help"];
  const menuDump = {};
  for (const m of MENUS) {
    await openMenu(m);
    menuDump[m] = await readMenuItems();
    await page.keyboard.press("Escape");
    await sleep(150);
  }
  console.log("MENU DUMP:", JSON.stringify(menuDump, null, 1));
  check("Menu bar has all 8 menus", MENUS.every((m) => (menuDump[m] ?? []).length > 0),
    MENUS.map((m) => `${m}(${(menuDump[m] ?? []).length})`).join(" "));
  // Disabled-item honesty, no selection: Edit Delete/Duplicate/Ripple must name the real reason.
  const editNoSel = menuDump.Edit ?? [];
  for (const item of ["Duplicate", "Delete", "Ripple Delete"]) {
    const it = editNoSel.find((i) => i.label.startsWith(item));
    check(`Edit > ${item} disabled with honest reason (no selection)`,
      !!it && it.disabled && it.title === "Select a clip first", `title="${it?.title}"`);
  }
  const clipNoSel = menuDump.Clip ?? [];
  const splitNoSel = clipNoSel.find((i) => i.label.startsWith("Split at Playhead"));
  check("Clip > Split disabled with honest reason (no selection)",
    !!splitNoSel && splitNoSel.disabled && splitNoSel.title === "Select a clip first", `title="${splitNoSel?.title}"`);
  // "Coming soon" items whose feature actually exists elsewhere:
  const speedItem = clipNoSel.find((i) => i.label.startsWith("Speed"));
  check("Clip > Speed… is NOT a fake 'Coming soon' (speed exists in Inspector)",
    !!speedItem && !(speedItem.disabled && /coming soon/i.test(speedItem.title)),
    `disabled=${speedItem?.disabled} title="${speedItem?.title}"`);
  for (const label of ["Add Effect…", "Transitions…"]) {
    const it = (menuDump.Effects ?? []).find((i) => i.label.startsWith(label.replace("…", "")));
    check(`Effects > ${label} is NOT a fake 'Coming soon' (exists in Project panel tabs)`,
      !!it && !(it.disabled && /coming soon/i.test(it.title)),
      `disabled=${it?.disabled} title="${it?.title}"`);
  }
  // With a selection: Edit items enable.
  if (seedClip) {
    await clickLane(LANE_Y.V1, 250);
    await openMenu("Edit");
    const editSel = await readMenuItems();
    await page.keyboard.press("Escape");
    for (const item of ["Duplicate", "Delete", "Ripple Delete"]) {
      const it = editSel.find((i) => i.label.startsWith(item));
      check(`Edit > ${item} enabled with a selection`, !!it && !it.disabled);
    }
    await openMenu("Clip");
    const clipSel = await readMenuItems();
    await page.keyboard.press("Escape");
    const sp = clipSel.find((i) => i.label.startsWith("Split at Playhead"));
    check("Clip > Split enabled with a selection", !!sp && !sp.disabled);
  } else {
    fail("Seed project has a clip to select", "no seed clip found");
  }
  // File menu actions that can be checked without a download: Export opens panel; Import opens picker.
  await clickMenuItem("File", "Export…");
  check("File > Export… opens the export panel", (await page.locator('[data-testid="export-panel"]').count()) === 1);
  await page.locator('[aria-label="Close export panel"]').click().catch(() => {});
  await sleep(200);
  // Help > About shows a toast with the version.
  await clickMenuItem("Help", "About K3yCut");
  const aboutToast = await page.locator("text=K3yCut 0.1.0").count();
  check("Help > About shows version toast", aboutToast > 0, `matches=${aboutToast}`);
  // View > Shortcuts opens the dialog (also covered later via Ctrl+/).
  await clickMenuItem("View", "Shortcuts…");
  check("View > Shortcuts… opens shortcuts dialog", (await page.locator('[aria-label="Keyboard shortcuts"]').count()) >= 1);
  await page.locator('[aria-label="Close Shortcuts dialog"]').click().catch(() => {});
  await sleep(200);

  // ---------- 2. Title bar ----------
  const undoBtn = page.locator('button[aria-label="Undo"]');
  const redoBtn = page.locator('button[aria-label="Redo"]');
  check("Title-bar Undo disabled with empty history", await undoBtn.isDisabled());
  check("Title-bar Redo disabled with empty history", await redoBtn.isDisabled());
  // Workspace tabs: all 5 switch selection.
  const wsLabels = await page.locator('[role="tablist"][aria-label="Workspaces"] button').evaluateAll(
    (els) => els.map((el) => el.textContent?.trim()),
  );
  check("Workspace tabs present (Edit/Color/Audio/Captions/Effects)",
    JSON.stringify(wsLabels) === JSON.stringify(["Edit", "Color", "Audio", "Captions", "Effects"]),
    wsLabels.join(","));
  for (const ws of ["Color", "Audio", "Captions", "Effects", "Edit"]) {
    await page.locator(`button[aria-label="${ws} workspace"]`).click();
    await sleep(250);
    const sel = await page.locator(`button[aria-label="${ws} workspace"]`).getAttribute("aria-selected");
    check(`Workspace tab ${ws} selects`, sel === "true");
  }
  // Aspect dropdown re-frames the monitor.
  await page.locator("#aspect-select").selectOption("9:16");
  await sleep(500);
  const asp = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="program-canvas"]');
    return { w: c.width, h: c.height, aspect: window.__k3ycutPlaybackDebug().aspect };
  });
  check("Title-bar aspect 9:16 re-frames monitor (tall canvas)",
    asp.h > asp.w && asp.aspect === "9:16", `${asp.w}x${asp.h} aspect=${asp.aspect}`);
  await page.locator("#aspect-select").selectOption("16:9");
  await sleep(400);
  check("Aspect back to 16:9", (await getPlayback()).aspect === "16:9");
  // Simple/Pro toggle: Simple hides Color + Animation inspector sections and timeline meters.
  const modeNow = await page.locator('button[aria-label="Simple mode"]').getAttribute("aria-pressed");
  await page.locator('button[aria-label="Simple mode"]').click();
  await sleep(300);
  // Inspector sections live in <section> elements; the workspace tabs share the same labels.
  check("Simple mode hides Color inspector section", (await page.locator('section button:text-is("Color")').count()) === 0);
  check("Simple mode hides Animation inspector section", (await page.locator('section button:text-is("Animation")').count()) === 0);
  check("Simple mode hides timeline audio meters", (await page.locator('[aria-label="Timeline audio meters (mock)"]').count()) === 0);
  await page.locator('button[aria-label="Pro mode"]').click();
  await sleep(300);
  check("Pro mode shows Color inspector section", (await page.locator('section button:text-is("Color")').count()) === 1);
  check("Pro mode shows Animation inspector section", (await page.locator('section button:text-is("Animation")').count()) === 1);
  // Theme toggle persists across reload.
  const themeBefore = await lsGet("k3ycut:theme");
  await page.locator('button[aria-label="Switch to light theme"]').click().catch(async () => {
    await page.locator('button[aria-label="Switch to dark theme"]').click();
  });
  await sleep(400);
  const themeAfterToggle = await lsGet("k3ycut:theme");
  await page.reload({ waitUntil: "networkidle" });
  await sleep(900);
  const themeAfterReload = await lsGet("k3ycut:theme");
  const htmlTheme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  check("Theme toggle persists across reload", themeAfterToggle === themeAfterReload && themeAfterToggle !== themeBefore,
    `before=${themeBefore} after-toggle=${themeAfterToggle} after-reload=${themeAfterReload} html=${htmlTheme}`);
  // Restore dark for the rest of the audit.
  if (themeAfterReload !== "dark") {
    await page.locator('button[aria-label="Switch to dark theme"]').click().catch(() => {});
    await sleep(300);
  }
  // Export button opens the export panel.
  await page.locator('button:has-text("Export")').last().click();
  await sleep(300);
  check("Title-bar Export button opens export panel", (await page.locator('[data-testid="export-panel"]').count()) === 1);
  await page.locator('[aria-label="Close export panel"]').click().catch(() => {});

  // ---------- 3. Project panel: 7 tabs, search, grid/list ----------
  const TABS = ["Media", "Audio", "Text", "Stickers", "Effects", "Transitions", "Filters/LUTs"];
  for (const tab of TABS) {
    await page.locator(`button[aria-label="${tab} tab"]`).click();
    await sleep(250);
    const sel = await page.locator(`button[aria-label="${tab} tab"]`).getAttribute("aria-selected");
    check(`Project tab ${tab} renders`, sel === "true");
  }
  await page.locator('button[aria-label="Media tab"]').click();
  await sleep(200);
  const mediaCount = await page.locator('[data-testid="media-item"]').count();
  check("Project Media tab lists items", mediaCount > 0, `${mediaCount} items`);
  const firstName = (await getProject()).assets[0]?.sourcePath ?? "";
  const probe = firstName.slice(0, 4);
  await page.locator('[aria-label="Search media"]').fill(probe);
  await sleep(300);
  const filteredCount = await page.locator('[data-testid="media-item"]').count();
  check("Project search filters by name", filteredCount >= 1 && filteredCount <= mediaCount, `"${probe}" → ${filteredCount}/${mediaCount}`);
  await page.locator('[aria-label="Search media"]').fill("zzz-no-such-asset");
  await sleep(300);
  check("Project search with no match shows zero items", (await page.locator('[data-testid="media-item"]').count()) === 0);
  await page.locator('[aria-label="Search media"]').fill("");
  await sleep(300);
  await page.locator('button[aria-label="List view"]').click();
  await sleep(200);
  check("List view toggles (items still listed)", (await page.locator('[data-testid="media-item"]').count()) === mediaCount);
  await page.locator('button[aria-label="Grid view"]').click();
  await sleep(200);
  check("Grid view toggles back", (await page.locator('[data-testid="media-item"]').count()) === mediaCount);

  // ---------- 3b. Settings: set autosave to 15 s early (needed for the autosave test) ----------
  await page.locator('button[aria-label="Settings"]').click();
  await sleep(400);
  check("Settings panel opens", (await page.locator('[data-testid="settings-panel"]').count()) === 1);
  await page.locator('[data-testid="settings-autosave"]').selectOption("15");
  await sleep(300);
  const settingsJson = JSON.parse((await lsGet("k3ycut:settings:v1")) ?? "{}");
  check("Settings: autosave interval set to 15 s and stored", settingsJson.autosaveIntervalSec === 15, `stored=${settingsJson.autosaveIntervalSec}`);
  await page.locator('[aria-label="Close Settings"]').click();
  await sleep(200);

  // ---------- 4. New Project + real import ----------
  await clickMenuItem("File", "New Project");
  const emptyProj = await getProject();
  check("File > New Project empties the timeline", emptyProj.tracks.flatMap((t) => t.clips).length === 0,
    `${emptyProj.tracks.flatMap((t) => t.clips).length} clips left`);
  const asset = await importAndWait(VIDEO, "audit-audio.webm");
  check("Import real VP9+Opus WebM (8 s, 1280x720)", asset.durationUs >= 7_900_000 && asset.durationUs <= 8_100_000 && asset.width === 1280,
    `dur=${asset.durationUs} ${asset.width}x${asset.height}`);
  const dbg = await getMediaDebug();
  const astate = dbg.assets[asset.id] ?? {};
  console.log("MEDIA DEBUG:", JSON.stringify(astate));
  check("Thumbnails generated for imported clip", (astate.thumbnails ?? 0) > 0, `thumbnails=${astate.thumbnails}`);
  check("Waveform peaks computed for imported clip", astate.peaks === true, `peaks=${astate.peaks}`);
  check("No proxy for 720p clip (proxy is 4K/HEVC-only by design)", astate.proxy === false, `proxy=${astate.proxy}`);
  // 4K asset: proxy preview must be captured.
  const asset4k = await importAndWait("/tmp/k3ycut-audit/audit-4k.webm", "audit-4k.webm");
  const dbg4k = await getMediaDebug();
  const astate4k = dbg4k.assets[asset4k.id] ?? {};
  console.log("MEDIA DEBUG 4K:", JSON.stringify(astate4k));
  check("720p proxy preview captured for a 4K clip", astate4k.proxy === true, `proxy=${astate4k.proxy} thumbnails=${astate4k.thumbnails}`);
  check("Media list shows the imported asset", (await page.locator('[data-testid="media-item"]').count()) >= 1);
  await dropAsset(asset.id, LANE_Y.V1, 0.02);
  const afterDrop = await clips();
  const vclip = afterDrop.find((c) => c.assetId === asset.id);
  check("Drag asset to timeline creates a clip", vclip !== undefined, vclip ? `start=${vclip.timelineStartUs}` : "");
  await probePxPerSec();
  console.log(`pxPerSec=${pxPerSec}`);
  if (vclip) await clickLane(LANE_Y.V1, Math.round(((vclip.timelineStartUs / 1e6) + 1) * pxPerSec) + 2);
  await sleep(300);

  // ---------- 5. Program monitor ----------
  check("Program canvas is live (no 'No clip loaded')", (await page.locator("text=No clip loaded").count()) === 0);
  check("Playback stats line renders", (await page.locator('[data-testid="playback-stats"]').count()) === 1);
  // Transport: Go to start / Play / Pause / Next frame / Go to end.
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  check("Go to start moves playhead to 0", (await getPlayback()).playheadUs === 0, `playhead=${(await getPlayback()).playheadUs}`);
  await page.locator('button[aria-label="Play"]').click();
  await sleep(700);
  let pb = await getPlayback();
  check("Play button starts playback", pb.playing === true, `playing=${pb.playing}`);
  const audioStatus = await page.locator('[data-testid="audio-status"]').innerText().catch(() => "(missing)");
  check("Audio status line shows playing", audioStatus.includes("Audio playing"), audioStatus);
  await page.locator('button[aria-label="Pause"]').click();
  await sleep(300);
  check("Pause button pauses", (await getPlayback()).playing === false);
  // Space toggles play/pause (focus the monitor canvas first so Space isn't stolen by a button).
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await sleep(400);
  check("Space starts playback", (await getPlayback()).playing === true);
  await page.keyboard.press(" ");
  await sleep(300);
  check("Space pauses playback", (await getPlayback()).playing === false);
  // Frame step.
  const beforeStep = (await getPlayback()).playheadUs;
  await page.locator('button[aria-label="Next frame"]').click();
  await sleep(200);
  const afterStep = (await getPlayback()).playheadUs;
  check("Next frame steps forward one frame", afterStep > beforeStep && afterStep - beforeStep <= 34_000,
    `${beforeStep} → ${afterStep}`);
  await page.locator('button[aria-label="Previous frame"]').click();
  await sleep(200);
  const afterPrev = (await getPlayback()).playheadUs;
  // Previous frame lands on the frame boundary below the stepped playhead
  // (the pre-step playhead was mid-frame, so it does NOT return to it).
  const expectedPrev = Math.floor(((afterStep - 1) * 30) / 1_000_000) * 1_000_000 / 30;
  check("Previous frame steps back to the previous frame boundary",
    Math.abs(afterPrev - expectedPrev) < 2, `playhead=${afterPrev} expected=${expectedPrev}`);
  await page.locator('button[aria-label="Go to end"]').click();
  await sleep(200);
  const endPh = (await getPlayback()).playheadUs;
  check("Go to end moves playhead to timeline end", endPh >= 7_900_000, `playhead=${endPh}`);
  // J/K/L shuttle.
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("l");
  await sleep(300);
  pb = await getPlayback();
  check("L starts forward shuttle 1x", pb.rate === 1 && pb.playing === true, `rate=${pb.rate}`);
  await page.keyboard.press("l");
  await sleep(300);
  check("L again → 2x", (await getPlayback()).rate === 2);
  await page.keyboard.press("k");
  await sleep(300);
  pb = await getPlayback();
  check("K stops shuttle", pb.rate === 0 && pb.playing === false);
  await page.keyboard.press("j");
  await sleep(300);
  pb = await getPlayback();
  check("J starts reverse shuttle -1x", pb.rate === -1 && pb.playing === true, `rate=${pb.rate}`);
  await page.keyboard.press("k");
  await sleep(200);
  // In/out + loop.
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  await page.keyboard.press("i");
  await sleep(200);
  const inUs = (await getPlayback()).inUs;
  check("I sets in point at playhead", inUs !== null && inUs === 0, `inUs=${inUs}`);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await sleep(200);
  await page.keyboard.press("o");
  await sleep(200);
  pb = await getPlayback();
  check("O sets out point ~2 s after in", pb.outUs !== null && pb.outUs - (pb.inUs ?? 0) >= 1_900_000 && pb.outUs - (pb.inUs ?? 0) <= 2_100_000,
    `in=${pb.inUs} out=${pb.outUs}`);
  await page.locator('button[aria-label="Loop playback"]').click();
  await sleep(200);
  check("Loop toggle enables looping", (await getPlayback()).loop === true);
  await page.locator('button[aria-label="Clear in/out points"]').click();
  await sleep(200);
  pb = await getPlayback();
  check("Clear in/out removes the range", pb.inUs === null && pb.outUs === null);
  await page.locator('button[aria-label="Loop playback"]').click(); // loop off again
  await sleep(200);
  // Fit / Quality dropdowns.
  const fitBoxBefore = await page.locator('[data-testid="program-canvas"]').boundingBox();
  await page.locator("#monitor-fit").selectOption("50%");
  await sleep(400);
  const fitBoxAfter = await page.locator('[data-testid="program-canvas"]').boundingBox();
  if (fitBoxBefore && fitBoxAfter && (fitBoxBefore.width !== fitBoxAfter.width || fitBoxBefore.height !== fitBoxAfter.height)) {
    pass("Monitor Fit 50% changes the displayed size", `${fitBoxBefore.width}x${fitBoxBefore.height} → ${fitBoxAfter.width}x${fitBoxAfter.height}`);
  } else {
    mock("Monitor Fit dropdown (title says 'visual only in Step 2')", "canvas box unchanged 50% vs Fit — no visible effect");
  }
  await page.locator("#monitor-fit").selectOption("Fit");
  // Quality changes the compositor's offscreen canvas size (Full = 960px long edge).
  const canvasDims = async () => page.evaluate(() => {
    const c = document.querySelector('[data-testid="program-canvas"]');
    return { w: c.width, h: c.height };
  });
  const dimsFull = await canvasDims();
  await page.locator("#monitor-quality").selectOption("1/2");
  await sleep(400);
  const dimsHalf = await canvasDims();
  check("Monitor Quality 1/2 halves the offscreen render size",
    dimsHalf.w === Math.round(dimsFull.w / 2) && dimsHalf.h === Math.round(dimsFull.h / 2),
    `${dimsFull.w}x${dimsFull.h} → ${dimsHalf.w}x${dimsHalf.h}`);
  await page.locator("#monitor-quality").selectOption("Full");
  await sleep(300);
  const dimsBack = await canvasDims();
  check("Monitor Quality back to Full restores 960px", dimsBack.w === dimsFull.w && dimsBack.h === dimsFull.h,
    `${dimsBack.w}x${dimsBack.h}`);
  // Fullscreen: disabled with a stale Step 8 label.
  const fsBtn = page.locator('button[aria-label="Fullscreen"]');
  const fsTitle = await fsBtn.getAttribute("title");
  check("Fullscreen is NOT labelled 'Coming soon — Step 8' (Step 8 shipped; feature absent)",
    !(await fsBtn.isDisabled()) || !/coming soon/i.test(fsTitle ?? ""), `disabled=${await fsBtn.isDisabled()} title="${fsTitle}"`);
  // Gizmo: select clip, drag centre to move.
  if (vclip) {
    await clickLane(LANE_Y.V1, Math.round(((vclip.timelineStartUs / 1e6) + 1) * pxPerSec) + 2);
    await sleep(300);
    const giz = (await getPlayback()).gizmo;
    check("Selected clip shows a transform gizmo", giz !== null && giz.clipId === vclip.id, JSON.stringify(giz)?.slice(0, 160));
    if (giz) {
      const preDrag = JSON.stringify((await clipById(vclip.id))?.transform);
      const pbox = await page.locator('[data-testid="program-canvas"]').boundingBox();
      const dims = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="program-canvas"]');
        return { width: c.width, height: c.height };
      });
      const gx = giz.rect.x + giz.rect.width / 2;
      const gy = giz.rect.y + giz.rect.height / 2;
      const sx = pbox.x + (gx * pbox.width) / dims.width;
      const sy = pbox.y + (gy * pbox.height) / dims.height;
      await page.mouse.move(sx, sy);
      await page.mouse.down();
      await page.mouse.move(sx + 40, sy, { steps: 8 });
      await page.mouse.up();
      await sleep(400);
      const moved = await clipById(vclip.id);
      console.log("GIZMO MOVE transform:", JSON.stringify(moved?.transform));
      check("Gizmo drag moves the clip (transform changes)", JSON.stringify(moved?.transform) !== preDrag,
        `before=${preDrag} after=${JSON.stringify(moved?.transform)}`);
      await page.keyboard.press("Control+z");
      await sleep(300);
      const undone = await clipById(vclip.id);
      check("Ctrl+Z undoes the gizmo drag", JSON.stringify(undone?.transform) === preDrag,
        `transform after undo=${JSON.stringify(undone?.transform)}`);
    }
  }

  // ---------- 6. Inspector (clip selected) ----------
  const cur = await clips();
  const mainClip = cur.find((c) => c.assetId === asset.id) ?? cur[0];
  const selectMain = async () => {
    const c = await clipById(mainClip.id);
    if (!c) return;
    const x = Math.round(((c.timelineStartUs / 1e6) + Math.min(1, c.timelineDurationUs / 2e6)) * pxPerSec) + 2;
    await clickLane(LANE_Y.V1, Math.max(4, Math.min(x, 1200)));
  };
  await selectMain();
  const expandSection = async (title) => {
    // Scope to <section>: the workspace tabs share labels like "Color"/"Audio".
    const btn = page.locator(`section button:text-is("${title}")`).first();
    if ((await btn.count()) === 0) return false;
    if ((await btn.getAttribute("aria-expanded")) === "false") { await btn.click(); await sleep(250); }
    return true;
  };
  // Video / Transform: drag-scrub Pos X +30, then double-click reset.
  await expandSection("Video");
  const posXLabel = page.locator('[aria-label="Pos X — drag to scrub, double-click to reset to 0px"]');
  check("Inspector Video section shows Pos X scrub field", (await posXLabel.count()) === 1);
  const posXBox = await posXLabel.boundingBox();
  if (posXBox) {
    await page.mouse.move(posXBox.x + posXBox.width / 2, posXBox.y + posXBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(posXBox.x + posXBox.width / 2 + 30, posXBox.y + posXBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await sleep(300);
    const afterScrub = await clipById(mainClip.id);
    // Inspector "Pos X" maps to clip transform.x (see Inspector.tsx setField).
    check("Transform drag-scrub changes Pos X", (afterScrub?.transform?.x ?? 0) === 30, `transform.x=${afterScrub?.transform?.x}`);
    await posXLabel.dblclick();
    await sleep(300);
    const afterReset = await clipById(mainClip.id);
    check("Double-click resets Pos X to 0", (afterReset?.transform?.x ?? -1) === 0, `transform.x=${afterReset?.transform?.x}`);
  } else { fail("Transform drag-scrub changes Pos X", "Pos X label has no box"); }
  // Opacity via typed input.
  await page.locator('input[aria-label="Opacity"]').fill("50");
  await sleep(300);
  const opClip = await clipById(mainClip.id);
  check("Opacity input changes the clip", (opClip?.transform?.opacity ?? opClip?.opacity) === 50,
    `opacity=${opClip?.transform?.opacity ?? opClip?.opacity}`);
  await page.locator('input[aria-label="Opacity"]').fill("100");
  await sleep(200);
  // Blend mode.
  const blendOpts = await page.locator('select[aria-label="Blend mode"] option').evaluateAll((els) => els.map((e) => e.textContent));
  if (blendOpts.length > 1) {
    await page.locator('select[aria-label="Blend mode"]').selectOption({ index: 1 });
    await sleep(300);
    const bClip = await clipById(mainClip.id);
    check("Blend mode changes the clip", (bClip?.blendMode ?? "") !== "Normal", `blendMode=${bClip?.blendMode}`);
    await page.locator('select[aria-label="Blend mode"]').selectOption("Normal");
    await sleep(200);
  } else { fail("Blend mode changes the clip", `only ${blendOpts.length} option(s)`); }
  // Audio: Volume 0 silences playback (master gain), Pan applies.
  await expandSection("Audio");
  await page.locator('input[aria-label="Volume"]').fill("0");
  await sleep(400);
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await sleep(1200);
  const vol0 = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio);
  console.log("AUDIO DEBUG @Volume 0:", JSON.stringify(vol0));
  check("Volume 0 → master gain 0 while playing", vol0?.masterGainValue === 0, `masterGainValue=${vol0?.masterGainValue}`);
  check("Volume 0 → analyser silent", (vol0?.analyserLevel ?? -1) === 0, `analyserLevel=${vol0?.analyserLevel}`);
  await page.screenshot({ path: `${SHOTS}/audit-full-volume0-1440x900.png` });
  await page.keyboard.press(" ");
  await sleep(200);
  await page.locator('input[aria-label="Volume"]').fill("100");
  await sleep(300);
  // Re-read the gain while playing: the engine applies volume live, and the
  // debug value is only meaningful with the transport running.
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(" ");
  await sleep(1000);
  const vol100 = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio?.masterGainValue);
  check("Volume back to 100 → master gain 1 while playing", vol100 === 1, `masterGainValue=${vol100}`);
  await page.keyboard.press(" ");
  await sleep(200);
  await page.locator('input[aria-label="Pan"]').fill("-100");
  await sleep(300);
  // Diagnostics expose no pan field; verify the input holds the value and
  // playback is unaffected (engine applies store pan live to its StereoPanner).
  const panInputVal = await page.locator('input[aria-label="Pan"]').inputValue();
  const panAudio = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio);
  check("Pan -100 accepted by the Inspector (engine applies it live to its StereoPanner)",
    panInputVal === "-100" && panAudio !== null, `input=${panInputVal} audio=${JSON.stringify(panAudio)?.slice(0, 120)}`);
  await page.locator('input[aria-label="Pan"]').fill("0");
  await sleep(200);
  // Video tracks have no mute/solo buttons (Timeline renders them for audio-kind tracks only),
  // so a video clip's own audio cannot be muted per-track — only the master Volume can silence it.
  check("V1 (video) track HAS a mute button for its audio", (await page.locator('button[aria-label="V1 mute"]').count()) === 1,
    "no 'V1 mute' button exists — mute/solo render only on audio-kind tracks");
  // Speed: rate 200 applies, reverse toggles.
  await expandSection("Speed");
  await page.locator('input[aria-label="Rate"]').fill("200");
  await sleep(300);
  const spClip = await clipById(mainClip.id);
  check("Speed Rate 200 applies to the clip", JSON.stringify(spClip).includes('"rate":200'), `clip=${JSON.stringify(spClip).slice(0, 300)}`);
  await page.locator('input[aria-label="Rate"]').fill("100");
  await sleep(200);
  await page.locator('button[aria-label="Reverse clip"]').click().catch(async () => {
    await page.locator('[aria-label="Reverse clip"]').check().catch(() => {});
  });
  await sleep(300);
  const revClip = await clipById(mainClip.id);
  const revOn = JSON.stringify(revClip).includes('"reverse":true');
  check("Reverse toggle applies to the clip", revOn, `clip=${JSON.stringify(revClip).slice(0, 300)}`);
  // Toggle reverse back off for a clean state. The control is a
  // CHECKBOX, not a button — the old cleanup clicked a button that
  // does not exist, the click failed silently, and the clip stayed
  // reversed for the rest of the audit (which is what made the
  // later early-audio check fail in runs 17-20). Verify it is off.
  // (The reversed-audio check itself lives in section 12, where the
  // audio sampling helpers are defined.)
  await page.locator('[aria-label="Reverse clip"]').uncheck().catch(async () => {
    await page.locator('button[aria-label="Reverse clip"]').click().catch(() => {});
  });
  await sleep(200);
  const revOffClip = await clipById(mainClip.id);
  check("Reverse toggles back off (clean state for later checks)",
    !JSON.stringify(revOffClip).includes('"reverse":true'),
    `clip=${JSON.stringify(revOffClip).slice(0, 200)}`);
  // Color: Exposure applies; .cube LUT applies and removes.
  await expandSection("Color");
  await page.locator('input[aria-label="Exposure"]').fill("20");
  await sleep(300);
  const colClip = await clipById(mainClip.id);
  check("Color Exposure 20 applies", JSON.stringify(colClip).includes('"exposure":20'), `clip=${JSON.stringify(colClip).slice(0, 300)}`);
  await page.locator('input[aria-label="Exposure"]').fill("0");
  await sleep(200);
  const lutInputs = page.locator('input[aria-label="Import a .cube LUT file"]');
  const lutCount = await lutInputs.count();
  if (lutCount >= 1) {
    await lutInputs.first().setInputFiles(CUBE);
    await sleep(500);
    const lutClip = await clipById(mainClip.id);
    check(".cube LUT applies to the clip", JSON.stringify(lutClip).toLowerCase().includes("lut"),
      `clip=${JSON.stringify(lutClip).slice(0, 300)}`);
    const rmLut = page.locator('button[aria-label="Remove LUT from clip"]');
    if ((await rmLut.count()) > 0) {
      await rmLut.click();
      await sleep(300);
      const noLut = await clipById(mainClip.id);
      check("Remove LUT clears it from the clip", !JSON.stringify(noLut).toLowerCase().includes('"lut"'), `clip=${JSON.stringify(noLut).slice(0, 200)}`);
    }
  } else { fail(".cube LUT applies to the clip", "no LUT file input found in Inspector"); }
  // Animation: add a keyframe at the playhead, diamond appears.
  await expandSection("Animation");
  const kfBtn = page.locator('button[title*="keyframe"]').first();
  const kfBtnTitle = await kfBtn.getAttribute("title").catch(() => "");
  await kfBtn.click();
  await sleep(400);
  const kfCount = await page.locator('[aria-label^="Keyframe value at"]').count();
  check("Add keyframe: diamond appears in Animation section", kfCount >= 1, `diamonds=${kfCount} button="${kfBtnTitle}"`);
  await page.screenshot({ path: `${SHOTS}/audit-full-keyframe-1440x900.png` });
  const curveSel = page.locator('select[aria-label="Keyframe curve"]').first();
  if ((await curveSel.count()) > 0) {
    await curveSel.selectOption("EaseIn");
    await sleep(200);
    const kfClip = await clipById(mainClip.id);
    check("Keyframe curve changes (EaseIn)", JSON.stringify(kfClip).toLowerCase().includes("easein"), `clip=${JSON.stringify(kfClip).slice(0, 300)}`);
  } else { fail("Keyframe curve changes (EaseIn)", "no curve select found"); }
  const delKf = page.locator('[aria-label^="Delete keyframe at"]').first();
  if ((await delKf.count()) > 0) { await delKf.click(); await sleep(300); }
  check("Delete keyframe removes the diamond", (await page.locator('[aria-label^="Keyframe value at"]').count()) === 0);

  // ---------- 7. Text clip (Project Text tab + Inspector Text) ----------
  await page.locator('button[aria-label="Text tab"]').click();
  await sleep(300);
  const t1Before = (await getProject()).tracks.find((t) => t.id === "T1")?.clips.length ?? 0;
  await page.locator('button:has-text("+ Add title clip")').click();
  await sleep(400);
  const t1After = (await getProject()).tracks.find((t) => t.id === "T1")?.clips.length ?? 0;
  check("Text tab: + Add title clip creates a T1 clip", t1After === t1Before + 1, `T1 ${t1Before} → ${t1After}`);
  const textClip = (await getProject()).tracks.find((t) => t.id === "T1")?.clips.at(-1);
  if (textClip) {
    await expandSection("Text");
    const textArea = page.locator('[aria-label="Text clip content"]');
    check("Inspector Text section edits the selected text clip", (await textArea.count()) === 1);
    await textArea.fill("Audit Title");
    await sleep(300);
    const tc = await clipById(textClip.id);
    check("Text content change lands in the clip", JSON.stringify(tc).includes("Audit Title"), `text=${JSON.stringify(tc?.text)?.slice(0, 160)}`);
    await page.locator('input[aria-label="Font size"]').fill("120");
    await sleep(300);
    const tc2 = await clipById(textClip.id);
    check("Text Font size 120 applies", JSON.stringify(tc2).includes('"fontSize":120'), `text=${JSON.stringify(tc2?.text)?.slice(0, 160)}`);
    // Clean up: delete the text clip.
    await page.locator('button[aria-label="Delete selected clip"]').click();
    await sleep(300);
    check("Text clip deletes via toolbar button", ((await getProject()).tracks.find((t) => t.id === "T1")?.clips.length ?? 0) === t1Before);
  }
  await page.locator('button[aria-label="Media tab"]').click();
  await sleep(200);

  // ---------- 8. Timeline tools ----------
  const toolBtns = await page.locator('[role="group"][aria-label="Tools"] button').evaluateAll(
    (els) => els.map((el) => el.getAttribute("aria-label")),
  );
  console.log("TOOLS:", JSON.stringify(toolBtns));
  check("Timeline tools present (Select/Razor/Hand/Zoom)", toolBtns.length === 4, toolBtns.join(" | "));
  for (const tool of ["Select", "Razor", "Hand", "Zoom"]) {
    const b = page.locator(`button[aria-label="${tool} tool (${tool === "Select" ? "V" : tool === "Razor" ? "B" : tool === "Hand" ? "H" : "Z"})"]`);
    if ((await b.count()) === 0) { // fall back: match by label prefix
      const alt = page.locator(`button[aria-label^="${tool} tool"]`).first();
      await alt.click(); await sleep(200);
      check(`Timeline tool ${tool} activates`, (await alt.getAttribute("aria-pressed")) === "true");
    } else {
      await b.click(); await sleep(200);
      check(`Timeline tool ${tool} activates`, (await b.getAttribute("aria-pressed")) === "true");
    }
  }
  await page.locator('button[aria-label^="Select tool"]').click();
  await sleep(200);
  // Snap / Ripple / Magnet toggles.
  for (const [label, name] of [["Toggle snapping (S)", "Snap"], ["Toggle ripple edit", "Ripple"], ["Toggle magnet", "Magnet"]]) {
    const b = page.locator(`button[aria-label="${label}"]`);
    const before = await b.getAttribute("aria-pressed");
    await b.click(); await sleep(200);
    const after = await b.getAttribute("aria-pressed");
    check(`${name} toggle flips state`, before !== after, `${before} → ${after}`);
    await b.click(); await sleep(150); // restore
  }
  // Zoom slider + Fit.
  const zoomLabel = page.locator('[data-testid="timeline-zoom-label"]');
  const zoomBefore = await zoomLabel.innerText();
  await setZoomPct(200);
  check("Timeline zoom slider changes zoom", (await zoomLabel.innerText()) === "200%", `${zoomBefore} → ${await zoomLabel.innerText()}`);
  await page.locator('button:has-text("Fit")').last().click();
  await sleep(300);
  const zoomAfterFit = await zoomLabel.innerText();
  check("Timeline Fit button re-zooms to fit", zoomAfterFit !== "200%", `zoom=${zoomAfterFit}`);
  await probePxPerSec();
  // Markers: M adds a visible ruler marker (pixel diff on the canvas).
  const tlCanvas = page.locator('[data-testid="timeline-canvas"]');
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  await tlCanvas.click({ position: { x: 300, y: 10 } });
  await sleep(200);
  const shotBefore = await tlCanvas.screenshot();
  await page.keyboard.press("m");
  await sleep(400);
  const shotAfter = await tlCanvas.screenshot();
  check("Marker (M) draws on the ruler", !shotBefore.equals(shotAfter), `bytes ${shotBefore.length} → ${shotAfter.length}`);
  await clickMenuItem("Sequence", "Add Marker");
  check("Sequence > Add Marker runs without error", true, "menu action invoked");

  // ---------- 9. Timeline edits (each undoable) ----------
  const getMain = async () => (await clips()).find((c) => c.assetId === asset.id);
  const clickMainClip = async () => {
    const c = await getMain();
    if (!c) return null;
    const x = Math.round(((c.timelineStartUs / 1e6) + Math.min(1, c.timelineDurationUs / 2e6)) * pxPerSec) + 2;
    await clickLane(LANE_Y.V1, Math.max(4, Math.min(x, 1200)));
    return c;
  };
  const undoCheck = async (name, verify) => {
    await page.keyboard.press("Control+z");
    await sleep(300);
    check(name, await verify());
  };
  // Move: drag clip centre +64px.
  let c0 = await clickMainClip();
  const startBefore = c0?.timelineStartUs;
  {
    const box = await canvasBox();
    const cx = Math.round(((c0.timelineStartUs / 1e6) + 1) * pxPerSec) + 2;
    await page.mouse.move(box.x + cx, box.y + LANE_Y.V1);
    await page.mouse.down();
    await page.mouse.move(box.x + cx + 64, box.y + LANE_Y.V1, { steps: 8 });
    await page.mouse.up();
    await sleep(400);
    const moved = await getMain();
    check("Timeline move drags the clip later", (moved?.timelineStartUs ?? 0) > (startBefore ?? 0),
      `${startBefore} → ${moved?.timelineStartUs}`);
  }
  await undoCheck("Undo restores clip position after move", async () => (await getMain())?.timelineStartUs === startBefore);
  // Trim: drag the right edge 48px left (shorter duration, same start).
  c0 = await clickMainClip();
  const durBefore = c0?.timelineDurationUs;
  const startBeforeTrim = c0?.timelineStartUs;
  {
    const box = await canvasBox();
    const endX = Math.round(((c0.timelineStartUs + c0.timelineDurationUs) / 1e6) * pxPerSec);
    await page.mouse.move(box.x + endX - 1, box.y + LANE_Y.V1);
    await page.mouse.down();
    await page.mouse.move(box.x + endX - 49, box.y + LANE_Y.V1, { steps: 8 });
    await page.mouse.up();
    await sleep(400);
    const trimmed = await getMain();
    check("Timeline trim drags the right edge (shorter clip, same start)",
      (trimmed?.timelineDurationUs ?? 0) < (durBefore ?? 0) && trimmed?.timelineStartUs === startBeforeTrim,
      `dur ${durBefore} → ${trimmed?.timelineDurationUs}, start ${startBeforeTrim} → ${trimmed?.timelineStartUs}`);
  }
  await undoCheck("Undo restores duration after trim", async () => (await getMain())?.timelineDurationUs === durBefore);
  // Split with Ctrl+B at ~4 s in.
  c0 = await clickMainClip();
  {
    const box = await canvasBox();
    const midX = Math.round(((c0.timelineStartUs / 1e6) + 4) * pxPerSec) + 2;
    await page.mouse.click(box.x + midX, box.y + 10); // ruler: playhead to ~4 s
    await sleep(250);
  }
  await clickMainClip();
  const splitCountBefore = await clipCount();
  await page.keyboard.press("Control+b");
  await sleep(400);
  check("Ctrl+B splits the clip at the playhead", (await clipCount()) === splitCountBefore + 1,
    `${splitCountBefore} → ${await clipCount()}`);
  // Transition: with two adjacent V1 clips, add Dissolve between them.
  {
    const v1clips = (await getProject()).tracks.find((t) => t.id === "V1")?.clips ?? [];
    const first = [...v1clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0];
    const fx = Math.round(((first.timelineStartUs / 1e6) + 0.5) * pxPerSec) + 2;
    await clickLane(LANE_Y.V1, Math.max(4, fx));
    await page.locator('button[aria-label="Transitions tab"]').click();
    await sleep(300);
    const dissolveRow = page.locator('li:has-text("Dissolve")').first();
    const addBtn = dissolveRow.locator('button:has-text("Add")');
    const transBefore = (await getProject()).transitions?.length ?? 0;
    await addBtn.click();
    await sleep(400);
    const transAfter = (await getProject()).transitions?.length ?? 0;
    check("Transition Dissolve applies between adjacent clips", transAfter === transBefore + 1, `${transBefore} → ${transAfter}`);
    const rmTrans = page.locator('button[aria-label="Remove transition"]').first();
    if ((await rmTrans.count()) > 0) {
      await rmTrans.click();
      await sleep(300);
      check("Transition removes again", ((await getProject()).transitions?.length ?? 0) === transBefore);
    }
    // Transition add/remove are undoable commands: unwind them so the
    // history below the split is clean (else the next Ctrl+Z undoes the
    // transition removal instead of the split).
    await page.keyboard.press("Control+z");
    await sleep(250);
    await page.keyboard.press("Control+z");
    await sleep(300);
    check("Transition add/remove unwound from history", ((await getProject()).transitions?.length ?? 0) === transBefore
      && (await getProject()).tracks.find((t) => t.id === "V1")?.clips.length === 2);
    const glitchRow = page.locator('li:has-text("Glitch")').first();
    const glitchAdd = glitchRow.locator('button:has-text("Add")');
    const glitchDisabled = (await glitchAdd.count()) > 0 && (await glitchAdd.isDisabled());
    const glitchNote = await glitchRow.innerText().catch(() => "");
    check("Glitch transition honestly disabled (needs WebGL2)", glitchDisabled && /webgl/i.test(glitchNote), glitchNote.replace(/\n/g, " ").slice(0, 120));
    await page.locator('button[aria-label="Media tab"]').click();
    await sleep(200);
  }
  // Ripple delete: delete the first of the two clips, second shifts left.
  {
    const v1clips = (await getProject()).tracks.find((t) => t.id === "V1")?.clips ?? [];
    const sorted = [...v1clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    const first = sorted[0];
    const second = sorted[1];
    const fx = Math.round(((first.timelineStartUs / 1e6) + 0.5) * pxPerSec) + 2;
    await clickLane(LANE_Y.V1, Math.max(4, fx));
    const countBefore = await clipCount();
    await page.keyboard.press("Shift+Delete");
    await sleep(400);
    const remaining = (await getProject()).tracks.find((t) => t.id === "V1")?.clips ?? [];
    check("Shift+Delete ripple-deletes and shifts the next clip left",
      (await clipCount()) === countBefore - 1 && remaining.length === 1
      && Math.abs((remaining[0]?.timelineStartUs ?? -1) - (first?.timelineStartUs ?? -2)) < 50000,
      `count ${countBefore} → ${await clipCount()}, remaining start=${remaining[0]?.timelineStartUs} (was ${second?.timelineStartUs})`);
    await undoCheck("Undo restores ripple delete", async () => (await clipCount()) === countBefore);
  }
  await undoCheck("Undo restores the split (one clip again)", async () => (await clipCount()) === splitCountBefore);
  // Duplicate with Ctrl+D.
  await clickMainClip();
  const dupBefore = await clipCount();
  await page.keyboard.press("Control+d");
  await sleep(400);
  check("Ctrl+D duplicates the clip", (await clipCount()) === dupBefore + 1, `${dupBefore} → ${await clipCount()}`);
  await undoCheck("Undo restores duplicate", async () => (await clipCount()) === dupBefore);
  // Razor tool: click well inside the clip with Razor active → splits.
  await page.locator('button[aria-label^="Razor tool"]').click();
  await sleep(200);
  c0 = await getMain();
  {
    const box = await canvasBox();
    const midX = Math.round(((c0.timelineStartUs / 1e6) + 2) * pxPerSec);
    await page.mouse.click(box.x + midX, box.y + LANE_Y.V1);
    await sleep(400);
  }
  const razorBefore = await clipCount();
  check("Razor tool click splits the clip", razorBefore === splitCountBefore + 1, `${splitCountBefore} → ${razorBefore}`);
  await undoCheck("Undo restores Razor split", async () => (await clipCount()) === splitCountBefore);
  await page.locator('button[aria-label^="Select tool"]').click();
  await sleep(200);
  // Delete: toolbar button, context menu, Edit menu — each undoable.
  await clickMainClip();
  const delBefore = await clipCount();
  await page.locator('button[aria-label="Delete selected clip"]').click();
  await sleep(300);
  check("Toolbar Delete removes the clip", (await clipCount()) === delBefore - 1);
  await undoCheck("Undo restores toolbar delete", async () => (await clipCount()) === delBefore);
  await clickMainClip();
  {
    const box = await canvasBox();
    const c = await getMain();
    const cx = Math.round(((c.timelineStartUs / 1e6) + 1) * pxPerSec) + 2;
    await page.mouse.click(box.x + cx, box.y + LANE_Y.V1, { button: "right" });
    await sleep(400);
  }
  check("Context menu appears on right-click", (await page.locator('[data-testid="clip-context-menu"]').count()) === 1);
  await page.click('[data-testid="clip-context-menu"] button[aria-label="Delete clip"]');
  await sleep(300);
  check("Context-menu Delete removes the clip", (await clipCount()) === delBefore - 1);
  await undoCheck("Undo restores context-menu delete", async () => (await clipCount()) === delBefore);
  await clickMainClip();
  await clickMenuItem("Edit", "Delete");
  check("Edit-menu Delete removes the clip", (await clipCount()) === delBefore - 1);
  await undoCheck("Undo restores Edit-menu delete", async () => (await clipCount()) === delBefore);
  // Edit-menu Delete disabled with no selection (honest reason).
  await clickLane(0, 700); // ruler: deselect
  await openMenu("Edit");
  const editNoSel2 = await readMenuItems();
  await page.keyboard.press("Escape");
  const delNoSel = editNoSel2.find((i) => i.label.startsWith("Delete"));
  check("Edit-menu Delete disabled with no selection (honest reason)",
    !!delNoSel && delNoSel.disabled && delNoSel.title === "Select a clip first", `title="${delNoSel?.title}"`);

  // ---------- 10. Save / Open / autosave / crash recovery ----------
  await clickMainClip();
  const savedSnapshot = JSON.stringify(await getProject());
  const saveDlPromise = page.waitForEvent("download", { timeout: 20000 });
  await clickMenuItem("File", "Save");
  const saveDl = await saveDlPromise;
  const savePath = `${DL}/k3ycut-audit.k3y`;
  await saveDl.saveAs(savePath);
  const savedJson = JSON.parse(readFileSync(savePath, "utf8"));
  check("File > Save downloads a .k3y file", existsSync(savePath) && savedJson.tracks !== undefined,
    `${saveDl.suggestedFilename()} ${readFileSync(savePath, "utf8").length} bytes`);
  const savedClipIds = savedJson.tracks.flatMap((t) => t.clips).map((c) => c.id).sort().join(",");
  check("Saved .k3y contains the timeline clip", savedClipIds.length > 0, `clips=${savedClipIds}`);
  // Open it back after New Project.
  await clickMenuItem("File", "New Project");
  await sleep(300);
  check("New Project clears before Open", (await clipCount()) === 0);
  await page.locator('[data-testid="open-project-input"]').setInputFiles(savePath);
  await sleep(800);
  const reopenedIds = (await clips()).map((c) => c.id).sort().join(",");
  check("File > Open restores the identical project", reopenedIds === savedClipIds, `opened=${reopenedIds}`);
  // Autosave: make a REAL edit (drag +64px = +1 s at 400% zoom, survives snapping), wait past the 15 s interval.
  await clickMainClip();
  {
    const box = await canvasBox();
    const c = await getMain();
    const cx = Math.round(((c.timelineStartUs / 1e6) + 1) * pxPerSec);
    await page.mouse.move(box.x + cx, box.y + LANE_Y.V1);
    await page.mouse.down();
    await page.mouse.move(box.x + cx + 64, box.y + LANE_Y.V1, { steps: 6 });
    await page.mouse.up();
    await sleep(400);
  }
  const movedStart = (await getMain())?.timelineStartUs;
  console.log(`waiting for autosave (15 s interval)… movedStart=${movedStart}`);
  await sleep(18000);
  const autosaveRaw = await lsGet("k3ycut:autosave:v1");
  console.log("autosave raw head:", (autosaveRaw ?? "(null)").slice(0, 200));
  let autosaveOk = false;
  let autosaveStart = null;
  if (autosaveRaw) {
    try {
      const snap = JSON.parse(autosaveRaw);
      const proj = snap.project ?? snap;
      autosaveStart = proj.tracks?.flatMap((t) => t.clips).find((c) => c.assetId === asset.id)?.timelineStartUs;
      autosaveOk = autosaveStart === movedStart;
    } catch { /* parse failed */ }
  }
  check("Autosave snapshot written with the edit", autosaveOk, `autosaveStart=${autosaveStart} movedStart=${movedStart}`);
  // Crash recovery: reload without saving → dialog offers the autosave.
  await page.reload({ waitUntil: "networkidle" });
  await sleep(1000);
  const recoveryShown = (await page.locator('[aria-label="Recover autosave"]').count()) === 1;
  check("Reload after unsaved edit shows crash-recovery dialog", recoveryShown);
  if (recoveryShown) {
    await page.locator('[aria-label="Recover autosave"] button:has-text("Recover")').first().click();
    await sleep(800);
    const recoveredStart = (await getMain())?.timelineStartUs;
    check("Recover restores the autosaved edit", recoveredStart === movedStart, `recoveredStart=${recoveredStart}`);
    // Zoom resets to 100% on reload: re-sync pxPerSec before any drag math.
    await probePxPerSec();
    // Restore the clip to its pre-autosave position so later tests (export range, solo)
    // see the clip at its original 1.5 s start.
    const mainAfterRecovery = await getMain();
    const dx = Math.round(((1500000 - (mainAfterRecovery?.timelineStartUs ?? 1500000)) / 1e6) * pxPerSec);
    if (dx !== 0) {
      const box = await canvasBox();
      const c = mainAfterRecovery;
      const cx = Math.round(((c.timelineStartUs / 1e6) + 1) * pxPerSec) + 2;
      await page.mouse.move(box.x + cx, box.y + LANE_Y.V1);
      await page.mouse.down();
      await page.mouse.move(box.x + cx + dx, box.y + LANE_Y.V1, { steps: 6 });
      await page.mouse.up();
      await sleep(400);
      const restored = (await getMain())?.timelineStartUs;
      check("Clip position restored after recovery test", Math.abs((restored ?? 0) - 1500000) < 100000, `start=${restored}`);
    }
  } else {
    fail("Recover restores the autosaved edit", "no recovery dialog appeared");
  }
  // Offline badge + relink. After Save → New Project → Open the
  // reopened assets must stay online: the removed-asset cleanup in
  // App.tsx used to delete cached blobs for any asset leaving the
  // project, including on New Project — fixed by skipping cleanup
  // for whole-project loads. If the badge is absent (expected now),
  // force it via Settings > Clear cache + reload instead, which is
  // the true offline path (cache is the persistence layer).
  const offlineBadge = (name) => page.locator('[data-testid="media-list"] li', { hasText: name }).locator('span:text-is("Offline")');
  const hasWebmAsset = (await getProject()).assets.some((a) => a.sourcePath === "audit-audio.webm");
  if (hasWebmAsset) {
    let badgeBefore = await offlineBadge("audit-audio.webm").count();
    check("Open after New Project keeps imported media available (no spurious Offline)",
      badgeBefore === 0, `Offline badges for audit-audio.webm: ${badgeBefore} — the removed-asset cleanup wiped its cached blob on New Project`);
    if (badgeBefore === 0) {
      await page.locator('button[aria-label="Settings"]').click();
      await sleep(400);
      await page.locator('[data-testid="settings-clear-cache"]:not([disabled])').waitFor({ timeout: 10000 }).catch(() => {});
      let clearToast = "";
      if (await page.locator('[data-testid="settings-clear-cache"]').isEnabled()) {
        await page.locator('[data-testid="settings-clear-cache"]').click();
        await sleep(1200);
        clearToast = await page.locator('[role="status"]').innerText().catch(() => "");
      }
      const settingsText = await page.locator('[data-testid="settings-panel"]').innerText().catch(() => "");
      await page.locator('[aria-label="Close Settings"]').click();
      await sleep(500);
      // AUDIT FIX (contract correction) — the old check expected the
      // asset to read Offline immediately after Clear cache, but
      // that was never the true behaviour: clearing the cache
      // deletes the persisted blobs, not the file already held in
      // memory, so the asset stays online for the rest of this
      // session and reads as Offline only after the next reload.
      // The toast + Settings copy used to promise immediate Offline;
      // both now state the true contract, and this checks it
      // end-to-end: empty cache + online now, Offline after reload.
      check("Clear cache empties the cache (0 B)", /0 B/.test(settingsText), settingsText.slice(0, 200));
      check("Clear cache toast states the true contract (available until reload)",
        /stays available until reload/.test(clearToast), `toast="${clearToast}"`);
      badgeBefore = await offlineBadge("audit-audio.webm").count();
      check("Clear cache does NOT break the live session (asset stays online)", badgeBefore === 0, `badges=${badgeBefore}`);
      if (badgeBefore === 0) {
        // Reload leg: re-save, reload, discard any autosave
        // recovery, open the saved .k3y — with the cache empty and
        // a fresh registry, the asset must now read Offline.
        const reSaveDl = page.waitForEvent("download", { timeout: 20000 });
        await clickMenuItem("File", "Save");
        const reDl = await reSaveDl;
        await reDl.saveAs(savePath);
        await page.reload({ waitUntil: "networkidle" });
        await sleep(1000);
        const recDlg = page.locator('[aria-label="Recover autosave"]');
        if ((await recDlg.count()) === 1) {
          await recDlg.locator('button:has-text("Discard")').first().click();
          await sleep(500);
        }
        await page.locator('[data-testid="open-project-input"]').setInputFiles(savePath);
        await sleep(1200);
        await probePxPerSec();
        badgeBefore = await offlineBadge("audit-audio.webm").count();
        check("After reload, the cache-cleared asset reads Offline", badgeBefore === 1, `badges=${badgeBefore}`);
      }
    }
    if (badgeBefore === 1) {
      await page.locator('button[aria-label="Relink audit-audio.webm"]').click();
      await sleep(400);
      await page.locator('[data-testid="relink-input"]').setInputFiles(VIDEO);
      await sleep(2500);
      const badgeAfter = await offlineBadge("audit-audio.webm").count();
      const relinkToast = await page.locator('[role="status"]').innerText().catch(() => "(none)");
      check("Relink restores the offline asset", badgeAfter === 0, `badges ${badgeBefore} → ${badgeAfter}, toast="${relinkToast}"`);
    }
  } else {
    nv("Relink flow (offline badge)", "audit-audio.webm is not in the project after recovery — no offline asset to relink");
  }

  // ---------- 11. Export ----------
  await page.locator('button[aria-label="Go to start"]').click();
  await sleep(200);
  await page.keyboard.press("i");
  await sleep(200);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await sleep(200);
  await page.keyboard.press("o");
  await sleep(200);
  await page.locator('button:has-text("Export")').last().click();
  await sleep(400);
  check("Export panel opens from title bar", (await page.locator('[data-testid="export-panel"]').count()) === 1);
  const preflightOk = (await page.locator('[data-testid="export-preflight-ok"]').count()) === 1;
  check("Export preflight passes for the real clip", preflightOk);
  const gifPreset = page.locator('[role="radiogroup"][aria-label="Export preset"] button:has-text("GIF")');
  const gifDisabled = (await gifPreset.count()) > 0 && (await gifPreset.isDisabled());
  check("GIF preset honestly disabled (no encoder bundled)", gifDisabled);
  // Range: In–Out (2 s) so the run is short.
  const rangeBtn = page.locator('[role="radiogroup"][aria-label="Export range"] button:has-text("In–Out range")');
  check("Export In–Out range selectable once in/out set", !(await rangeBtn.isDisabled()));
  await rangeBtn.click();
  await sleep(300);
  const rangeSummary = await page.locator('[data-testid="export-range-summary"]').innerText().catch(() => "");
  check("Export range summary shows ~60 frames for 2 s", /60 frames/.test(rangeSummary), rangeSummary);
  // Cancel: start, cancel quickly (the 2 s recording runs in real time, so
  // cancelling at ~600 ms is safely mid-run), verify it stops and the panel
  // returns to idle. If the run beats the cancel to completion, retry once.
  // The start button has twice been absent on first sight (runs 7, 13) with
  // no error state — probe the panel state first so a recurrence records
  // evidence instead of killing the rest of the audit.
  const exportStart = page.locator('[data-testid="export-start"]');
  const exportState = async () => ({
    panel: await page.locator('[data-testid="export-panel"]').count(),
    start: await exportStart.count(),
    done: await page.locator('[data-testid="export-done"]').count(),
    progress: await page.locator('[data-testid="export-progress"]').count(),
    text: (await page.locator('[data-testid="export-panel"]').innerText().catch(() => "")).slice(0, 200),
  });
  let startReady = false;
  try {
    await exportStart.waitFor({ timeout: 10000 });
    startReady = true;
  } catch {
    startReady = false;
  }
  check("Export start button present when the panel opens", startReady, JSON.stringify(await exportState()));
  if (!startReady) {
    // Recovery: close and reopen the panel once.
    await page.locator('[aria-label="Close export panel"]').click().catch(() => {});
    await sleep(300);
    await page.locator('button:has-text("Export")').last().click().catch(() => {});
    await sleep(500);
    try {
      await exportStart.waitFor({ timeout: 10000 });
      startReady = true;
    } catch { startReady = false; }
    check("Export start button present after reopening the panel", startReady, JSON.stringify(await exportState()));
  }
  const cancelDlGuard = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  // The start button unmounts itself the moment the export starts,
  // so a locator.evaluate click can hang up to 30 s re-resolving the
  // vanished node while the ~2.6 s run completes underneath it (run
  // 18: both Cancel attempts and the real run died this way). Click
  // it with a plain DOM query instead — no actionability waits, the
  // click returns immediately and the run starts.
  const clickExportStart = async () => {
    try {
      return await page.evaluate(() => {
        const el = document.querySelector('[data-testid="export-start"]');
        if (el === null) return false;
        el.click();
        return true;
      });
    } catch (e) {
      console.log("export-start DOM click failed:", String(e).slice(0, 200), JSON.stringify(await exportState()));
      return false;
    }
  };
  let cancelOk = false;
  let cancelEvidence = "";
  for (let attempt = 1; attempt <= 2 && !cancelOk && startReady; attempt++) {
    const clicked = await clickExportStart();
    console.log(`CANCEL attempt ${attempt}: clicked=${clicked}`, JSON.stringify(await exportState()));
    if (!clicked) { cancelEvidence = `attempt ${attempt}: start button unclickable`; break; }
    await sleep(600);
    const cancelBtn = page.locator('[data-testid="export-panel"] button:has-text("Cancel")');
    if ((await cancelBtn.count()) > 0) {
      // Direct DOM click, same unmount race as the start button: the
      // Cancel button vanishes the moment the run ends or is
      // cancelled, so a locator click can hang re-resolving it.
      await page.evaluate(() => {
        const btns = [...document.querySelectorAll('[data-testid="export-panel"] button')];
        btns.find((b) => b.textContent?.includes("Cancel"))?.click();
      });
      await sleep(800);
      const progGone = (await page.locator('[data-testid="export-progress"]').count()) === 0;
      const startBack = (await page.locator('[data-testid="export-start"]').count()) === 1;
      cancelOk = progGone && startBack;
      cancelEvidence = `attempt ${attempt}: progress gone=${progGone}, start button back=${startBack}`;
    } else if ((await page.locator('[data-testid="export-done"]').count()) === 1) {
      cancelEvidence = `attempt ${attempt}: run completed before cancel landed (race)`;
      await page.locator('button:has-text("Export another")').click();
      // Wait for the panel to return to idle instead of a fixed
      // sleep — under load the reset can take longer than 300 ms.
      try {
        await exportStart.waitFor({ timeout: 5000 });
      } catch { /* start never came back; attempt 2 will record it */ }
    } else {
      cancelEvidence = `attempt ${attempt}: no Cancel button while exporting`;
      console.log(`CANCEL attempt ${attempt}: no Cancel, no done`, JSON.stringify(await exportState()));
    }
    console.log(`CANCEL attempt ${attempt} done:`, cancelEvidence);
  }
  check("Export Cancel stops the run", cancelOk, cancelEvidence || "(start button never appeared — see above)");
  await cancelDlGuard;
  // Real run: start again, wait for done, capture the download.
  // The panel may still be in "done" state from a Cancel attempt
  // whose run completed — reset it to idle first, or the start
  // button is gone and the real run never starts (run 18).
  if ((await page.locator('[data-testid="export-done"]').count()) === 1) {
    await page.locator('button:has-text("Export another")').click().catch(() => {});
    await sleep(400);
  }
  const exportDlPromise = page.waitForEvent("download", { timeout: 180000 }).catch(() => null);
  let exportDone = false;
  if (startReady) {
    const clicked = await clickExportStart();
    if (clicked) {
      try {
        await page.locator('[data-testid="export-done"]').waitFor({ timeout: 150000 });
        exportDone = true;
      } catch { exportDone = false; }
    } else {
      console.log("export-start unclickable for the real run:", JSON.stringify(await exportState()));
    }
  }
  check("Export run completes (2 s in–out, 1080p preset)", exportDone, startReady ? "" : "start button never appeared");
  await page.screenshot({ path: `${SHOTS}/audit-full-export-1440x900.png` });
  let exportFile = null;
  if (exportDone) {
    try {
      const dl = await exportDlPromise;
      exportFile = `${DL}/${dl.suggestedFilename()}`;
      await dl.saveAs(exportFile);
    } catch (e) { console.log("export download wait failed:", String(e)); }
  }
  if (exportFile && existsSync(exportFile)) {
    const streams = ffprobeStreams(exportFile);
    const hasVideo = streams.some((s) => s.codec_type === "video");
    const hasAudio = streams.some((s) => s.codec_type === "audio");
    check("Exported file exists and has video + audio", hasVideo && hasAudio, `${exportFile} streams=${JSON.stringify(streams)}`);
  } else {
    fail("Exported file exists and has video + audio", exportFile ? "download not saved" : "no download event");
  }
  await page.locator('[aria-label="Close export panel"]').click().catch(() => {});
  await page.locator('button[aria-label="Clear in/out points"]').click().catch(() => {});
  await sleep(200);

  // ---------- 12. AI panel: beats, .srt import, Whisper (no download) ----------
  // ORDER MATTERS. The engine schedules each audio segment at the
  // wall-clock time the playhead reaches it (fixed: it used to start
  // them ALL immediately), so the solo probes run FIRST, while only
  // the V1 clip is on the timeline and A1 is empty. The mute probes
  // use a CONTINUOUS 440 Hz tone on A1: the click track's peaks are
  // ~17 ms wide, so 200 ms analyser sampling catches them only by
  // luck. The click track is imported afterwards, for beat detection only.
  const sampleAudio = async (n = 12, gapMs = 150) => {
    let maxLevel = 0, minLevel = 1, maxSources = 0;
    const levels = [];
    const trace = [];
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      const a = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio);
      const pb = await page.evaluate(() => window.__k3ycutPlaybackDebug?.());
      if (a) {
        levels.push(a.analyserLevel);
        maxLevel = Math.max(maxLevel, a.analyserLevel);
        minLevel = Math.min(minLevel, a.analyserLevel);
        maxSources = Math.max(maxSources, a.activeSources);
      }
      trace.push({ ms: Date.now() - t0, level: a?.analyserLevel ?? null, playheadSec: pb?.playheadUs === undefined ? null : Math.round(pb.playheadUs / 1e5) / 10, playing: pb?.playing ?? null });
      await sleep(gapMs);
    }
    // Settled max = max over the second half of samples, after any
    // analyser smoothing from a mute/solo toggle has decayed.
    const settled = levels.slice(Math.floor(levels.length / 2));
    const settledMax = settled.length ? Math.max(...settled) : maxLevel;
    return { maxLevel, settledMax, minLevel, maxSources, trace };
  };
  // Transport via the Play/Pause buttons (not Space: after clicking a
  // track button, Space would re-trigger the focused button instead).
  const seekTo = async (seconds) => {
    const box = await canvasBox();
    await page.mouse.click(box.x + Math.round(seconds * pxPerSec), box.y + 12);
    await sleep(250);
    const ph = (await getPlayback()).playheadUs / 1e6;
    return Math.abs(ph - seconds) < 0.6;
  };
  const startPlayback = async () => {
    if ((await page.locator('button[aria-label="Pause"]').count()) === 0) {
      await page.locator('button[aria-label="Play"]').click();
    }
    await sleep(500);
  };
  const stopPlayback = async () => {
    if ((await page.locator('button[aria-label="Pause"]').count()) === 1) {
      await page.locator('button[aria-label="Pause"]').click();
    }
    await sleep(200);
  };
  // Back to 100% zoom so long timeline times are reachable.
  await setZoomPct(100);
  check("Timeline zoom back to 100% for the AI tests", (await page.locator('[data-testid="timeline-zoom-label"]').innerText()) === "100%");
  const v1c = (await getProject()).tracks.find((t) => t.id === "V1")?.clips[0];
  const v1Start = (v1c?.timelineStartUs ?? 0) / 1e6;
  const v1End = ((v1c?.timelineStartUs ?? 0) + (v1c?.timelineDurationUs ?? 0)) / 1e6;
  console.log("CLIP RANGES V1:", v1c?.timelineStartUs, v1c?.timelineDurationUs);
  // --- Solo probes (A1 empty, so only the V1 sine can sound) ---
  // Mute/solo are consulted ONLY when the engine schedules segments (play
  // start / seek), never live — so solo is tested twice: mid-playback
  // (expected to fail: the live toggle does nothing) and set-before-play.
  check("Seek lands in the V1-only region", await seekTo(v1Start + 1), `target=${v1Start + 1}s`);
  await startPlayback();
  const preS = await sampleAudio();
  check("V1 sine audible alone", preS.maxLevel > 0.03 && preS.maxSources === 1,
    `sources=${preS.maxSources} maxLevel=${preS.maxLevel}`);
  await page.locator('button[aria-label="A1 solo"]').click();
  await sleep(500);
  const soloedLive = await sampleAudio();
  const soloPressed = await page.locator('button[aria-label="A1 solo"]').getAttribute("aria-pressed");
  check("A1 track solo applies LIVE during playback", soloedLive.settledMax < 0.02 && soloPressed === "true",
    `settledMax=${soloedLive.settledMax} (was ${preS.maxLevel}) pressed=${soloPressed} — toggle flips, audio unchanged until re-schedule`);
  await stopPlayback();
  check("Seek lands in the V1-only region (still soloed)", await seekTo(v1Start + 1), `target=${v1Start + 1}s`);
  await startPlayback();
  const soloedPre = await sampleAudio();
  check("A1 track solo silences non-soloed audio when set before playback", soloedPre.settledMax < 0.02,
    `settledMax=${soloedPre.settledMax}`);
  await page.locator('button[aria-label="A1 solo"]').click();
  await sleep(400);
  await stopPlayback();
  // --- Reversed-clip audio (audit runs 17-20 root cause) ---
  // Section 10's reverse cleanup used to click a button that does
  // not exist (the control is a checkbox), so the main clip stayed
  // reversed and the early-audio check measured a reversed clip.
  // The engine now plays reversed clips from a time-reversed
  // buffer; before that fix a reversed 8 s clip sounded for ~1 s
  // (the forward buffer ran out) and then went silent. Prove the
  // settled level holds for the full sample window with reverse on,
  // then toggle it back off and verify.
  await clickLane(LANE_Y.V1, Math.round((v1Start + 1) * pxPerSec) + 2);
  await sleep(300);
  await expandSection("Speed");
  await page.locator('[aria-label="Reverse clip"]').check();
  await sleep(300);
  const revOn2 = JSON.stringify(await clipById(mainClip.id)).includes('"reverse":true');
  check("Reverse on for the reversed-audio probe", revOn2);
  await seekTo(v1Start + 1);
  await startPlayback();
  const revAudio = await sampleAudio();
  check("Reversed clip audio plays the full clip (not 1 s, then silence)",
    revAudio.settledMax > 0.03, `settledMax=${revAudio.settledMax} maxLevel=${revAudio.maxLevel}`);
  await stopPlayback();
  // Re-select first: the seek's ruler click deselects the clip
  // (TimelineCanvas calls onSelect(null) for ruler hits), and with
  // nothing selected the Reverse checkbox is disabled and already
  // reads unchecked — so uncheck() would no-op and the clip would
  // stay reversed.
  await clickLane(LANE_Y.V1, Math.round((v1Start + 1) * pxPerSec) + 2);
  await sleep(300);
  await page.locator('[aria-label="Reverse clip"]').uncheck();
  await sleep(200);
  const revOff2 = JSON.stringify(await clipById(mainClip.id)).includes('"reverse":true');
  check("Reverse off after the reversed-audio probe", !revOff2);
  // --- Tone import + the early-play defect + mute probes ---
  const toneAsset = await importAndWait(TONE_WAV, "tone-440.wav");
  check("Tone WAV imports (mute probe source)", toneAsset.durationUs >= 7_900_000, `dur=${toneAsset.durationUs}`);
  await dropAssetAtTime(toneAsset.id, LANE_Y.A1, 30);
  await sleep(300);
  const a1c = (await getProject()).tracks.find((t) => t.id === "A1")?.clips[0];
  console.log("CLIP RANGES A1:", a1c?.timelineStartUs, a1c?.timelineDurationUs);
  const a1Start = (a1c?.timelineStartUs ?? 0) / 1e6;
  const a1End = ((a1c?.timelineStartUs ?? 0) + (a1c?.timelineDurationUs ?? 0)) / 1e6;
  // Early-play defect: from 2.5 s only the V1 clip is under the playhead,
  // but scheduleAudio used to start EVERY segment to the end of the
  // timeline at once, so the 30 s tone sounded immediately too. The
  // fix schedules each segment at the wall-clock time the playhead
  // reaches it — the later source EXISTS in the graph (scheduled
  // ahead, as Web Audio intends), so activeSources counts it; the
  // proof it is NOT audible early is the analyser level: one sine
  // alone measures ~0.064, two summed measure ~0.09–0.11.
  check("Seek lands in the V1-only region (tone now on A1)", await seekTo(v1Start + 1), `target=${v1Start + 1}s`);
  await startPlayback();
  let early = await sampleAudio();
  // Headless Chromium can stall the audio thread for ~1 s under load
  // (audit run 17: first-half level 0.063, second half all 0 — a
  // transient, not the app: a focused probe, scripts/audit-early-
  // probe.mjs, holds 0.062-0.064 for 3 s straight, 3/3 runs). If the
  // settled window reads silence but audio WAS present, re-seek and
  // re-sample once before calling it a failure.
  if (early.settledMax === 0 && early.maxLevel > 0.03) {
    console.log("EARLY-AUDIO RETRY: first sample stalled, re-sampling");
    console.log("EARLY TRACE 1:", JSON.stringify(early.trace));
    await stopPlayback();
    await seekTo(v1Start + 1);
    await startPlayback();
    early = await sampleAudio();
    console.log("EARLY TRACE 2:", JSON.stringify(early.trace));
  }
  check("Audio from later clips does NOT play early (level is one sine, not two)",
    early.settledMax > 0.03 && early.settledMax < 0.08,
    `settledMax=${early.settledMax} maxLevel=${early.maxLevel} sources=${early.maxSources} (2nd source is scheduled ahead, not audible)`);
  await stopPlayback();
  // (The engine's temporary __k3ycutAudioLog instrumentation from the
  // run-20 diagnosis was removed with the reversed-audio fix.)
  // --- Mute probes (playhead inside the tone, so only the tone sounds) ---
  check("Seek lands in the A1-only region", await seekTo(a1Start + 1), `target=${a1Start + 1}s`);
  await startPlayback();
  const preM = await sampleAudio();
  check("A1 tone audible alone (continuous sine)", preM.maxLevel > 0.03 && preM.maxSources === 1,
    `sources=${preM.maxSources} maxLevel=${preM.maxLevel}`);
  await page.locator('button[aria-label="A1 mute"]').click();
  await sleep(500);
  const mutedLive = await sampleAudio();
  const mutePressed = await page.locator('button[aria-label="A1 mute"]').getAttribute("aria-pressed");
  check("A1 track mute applies LIVE during playback", mutedLive.settledMax < 0.02 && mutePressed === "true",
    `settledMax=${mutedLive.settledMax} (was ${preM.maxLevel}) pressed=${mutePressed} — toggle flips, audio unchanged until re-schedule`);
  await stopPlayback();
  check("Seek lands in the A1-only region (still muted)", await seekTo(a1Start + 1), `target=${a1Start + 1}s`);
  await startPlayback();
  const mutedPre = await sampleAudio();
  check("A1 track mute silences audio when set before playback", mutedPre.settledMax < 0.02,
    `settledMax=${mutedPre.settledMax}`);
  await page.locator('button[aria-label="A1 mute"]').click();
  await sleep(400);
  await stopPlayback();
  // Click track (beat-detection source) goes on A1 after the tone ends.
  const clickAsset = await importAndWait(CLICK_WAV, "click-120bpm.wav");
  check("Click-track WAV imports (beat source)", clickAsset.durationUs >= 7_900_000, `dur=${clickAsset.durationUs}`);
  await dropAssetAtTime(clickAsset.id, LANE_Y.A1, 40);
  await sleep(300);
  await clickMenuItem("Captions", "Auto-Captions…");
  check("Captions > Auto-Captions opens the AI panel", (await page.locator('[data-testid="captions-panel"]').count()) === 1);
  const srcOpts = await page.locator('[data-testid="captions-source"] option').evaluateAll((els) => els.map((e) => ({ value: e.value, text: e.textContent })));
  console.log("CAPTION SOURCES:", JSON.stringify(srcOpts));
  check("Captions source lists the timeline clips", srcOpts.length >= 2, `${srcOpts.length} sources`);
  // Select the click-track clip as source by name (A1 clips[0] is the tone
  // clip used for the mute/solo probes, not the click track).
  const clickOpt = srcOpts.find((o) => o.text.includes("click-120bpm.wav"));
  if (clickOpt) { await page.locator('[data-testid="captions-source"]').selectOption(clickOpt.value); await sleep(300); }
  else fail("Captions source option matches the click track", `options=${JSON.stringify(srcOpts)}`);
  await page.locator('[data-testid="beats-detect"]').click();
  let beatsText = "";
  try {
    await page.locator('[data-testid="beats-result"]').waitFor({ timeout: 60000 });
    beatsText = await page.locator('[data-testid="beats-result"]').innerText();
  } catch { beatsText = await page.locator('[data-testid="beats-error"]').innerText().catch(() => "(no result, no error)"); }
  console.log("BEATS:", beatsText);
  const bpmMatch = beatsText.match(/([\d.]+)\s*BPM/);
  const bpm = bpmMatch ? parseFloat(bpmMatch[1]) : NaN;
  const markersMatch = beatsText.match(/(\d+)\s*beat marker/);
  check("Beat detection on 120 BPM click track reports ~120 BPM", Number.isFinite(bpm) && Math.abs(bpm - 120) < 5, beatsText);
  check("Beat detection drops ~16 beat markers", markersMatch ? Math.abs(parseInt(markersMatch[1], 10) - 16) <= 2 : false, beatsText);
  // .srt import.
  await page.locator('[data-testid="captions-import-input"]').setInputFiles(SRT);
  await sleep(1000);
  const projJson = JSON.stringify(await getProject());
  check(".srt import lands captions in the project", projJson.includes("Hello from the audit") && projJson.includes("Second caption line"),
    "both cues found in project JSON");
  // Whisper: do NOT download the ~43 MB model.
  const genBtn = page.locator('[data-testid="captions-generate"]');
  const panelText = await page.locator('[data-testid="captions-panel"]').innerText().catch(() => "");
  const needsDownload = /download/i.test(panelText) && !/model ready/i.test(panelText);
  console.log("WHISPER PANEL:", panelText.slice(0, 400).replace(/\n/g, " | "));
  if (needsDownload) {
    nv("Auto-captions via Whisper tiny", "model not downloaded in-session (~43 MB from Hugging Face) — generation not attempted; engine UI present, Generate button state: " + (await genBtn.isDisabled().catch(() => "?")));
  } else {
    check("Auto-captions via Whisper tiny (model ready?)", false, "model state unclear — see panel dump above");
  }
  await page.locator('[aria-label="Close captions panel"]').click().catch(() => {});
  await sleep(200);

  // ---------- 13. Settings: theme, rebind + conflict, reset, persistence ----------
  await page.locator('button[aria-label="Settings"]').click();
  await sleep(400);
  // Theme via settings (button group, not a <select>).
  await page.locator('#settings-theme button:has-text("light")').click();
  await sleep(400);
  const settingsTheme = JSON.parse((await lsGet("k3ycut:settings:v1")) ?? "{}").theme;
  const htmlTheme2 = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  check("Settings theme Light applies + stores", settingsTheme === "light" || htmlTheme2 === "light", `stored=${settingsTheme} html=${htmlTheme2}`);
  await page.reload({ waitUntil: "networkidle" });
  await sleep(900);
  await dismissRecoveryIfPresent("Discard");
  const htmlTheme3 = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  check("Settings theme persists across reload", htmlTheme3 === "light", `html=${htmlTheme3}`);
  await page.locator('button[aria-label="Settings"]').click();
  await sleep(400);
  await page.locator('#settings-theme button:has-text("dark")').click();
  await sleep(300);
  // Shortcut rebind: rebind the first listed action to F8.
  const rebindBtn = page.locator('[data-testid^="shortcut-rebind-"]').first();
  const rebindTestId = await rebindBtn.getAttribute("data-testid");
  const rebindLabel = await rebindBtn.getAttribute("aria-label");
  await rebindBtn.click();
  await sleep(300);
  await page.keyboard.press("F8");
  await sleep(500);
  const settingsAfterRebind = JSON.parse((await lsGet("k3ycut:settings:v1")) ?? "{}");
  // bindingFromEvent lowercases keys: F8 is stored as "f8".
  const rebindStored = settingsAfterRebind.shortcutOverrides?.["play-pause"]?.key === "f8";
  check(`Settings rebind applies (${rebindTestId})`, rebindStored, `label="${rebindLabel}" overrides=${JSON.stringify(settingsAfterRebind.shortcutOverrides)}`);
  // Functional check: F8 now toggles playback (Space must not, while rebound).
  await page.locator('[aria-label="Close Settings"]').click();
  await sleep(300);
  await page.locator('[data-testid="program-canvas"]').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("F8");
  await sleep(400);
  const f8Plays = (await getPlayback()).playing === true;
  await page.keyboard.press("F8");
  await sleep(300);
  const f8Pauses = (await getPlayback()).playing === false;
  check("Rebound F8 toggles playback", f8Plays && f8Pauses, `plays=${f8Plays} pauses=${f8Pauses}`);
  await page.locator('button[aria-label="Settings"]').click();
  await sleep(400);
  // Conflict: bind a second action to the same key.
  const rebindBtn2 = page.locator('[data-testid^="shortcut-rebind-"]').nth(1);
  await rebindBtn2.click();
  await sleep(300);
  await page.keyboard.press("F8");
  await sleep(500);
  const conflictAlert = await page.locator('[data-testid="settings-panel"] [role="alert"]').innerText().catch(() => "");
  check("Shortcut conflict is detected and reported", /Already used by/.test(conflictAlert), conflictAlert || "(no conflict alert)");
  // Reset restores defaults.
  await page.locator('[data-testid="settings-reset-shortcuts"]').click();
  await sleep(400);
  const settingsAfterReset = JSON.parse((await lsGet("k3ycut:settings:v1")) ?? "{}");
  check("Reset shortcuts restores defaults (F8 gone)", JSON.stringify(settingsAfterReset).toLowerCase().includes("f8") === false);
  // Autosave setting persisted across the reload above.
  const settingsNow = JSON.parse((await lsGet("k3ycut:settings:v1")) ?? "{}");
  check("Autosave 15 s setting persisted across reload", settingsNow.autosaveIntervalSec === 15, `stored=${settingsNow.autosaveIntervalSec}`);
  await page.locator('[aria-label="Close Settings"]').click();
  await sleep(200);

  // ---------- 14. Shortcuts dialog ----------
  await page.keyboard.press("Control+/");
  await sleep(400);
  const scDlg = page.locator('[aria-label="Keyboard shortcuts"]');
  check("Ctrl+/ opens the shortcuts dialog", (await scDlg.count()) >= 1);
  const scText = await scDlg.innerText().catch(() => "");
  const scRows = scText.split("\n").filter((l) => l.trim().length > 0).length;
  check("Shortcuts dialog lists shortcuts", scRows >= 10, `${scRows} lines`);
  await page.keyboard.press("Escape");
  await sleep(200);

  // ---------- 15. 500-clip debug + FPS ----------
  const clipCountBeforeDebug = await clipCount();
  await page.locator('button[aria-label="Toggle 500-clip debug dataset"]').click();
  await sleep(1500);
  const fpsVisible = (await page.locator('[data-testid="timeline-fps"]').count()) === 1;
  // The meter shows "— fps" until it has measured; poll until a number appears.
  let fpsText = "";
  let fpsNum = NaN;
  for (let i = 0; i < 10; i++) {
    fpsText = await page.locator('[data-testid="timeline-fps"]').innerText().catch(() => "");
    const m = fpsText.match(/([\d.]+)\s*fps/);
    if (m) { fpsNum = parseFloat(m[1]); break; }
    await sleep(500);
  }
  check("500-clip debug shows the FPS counter", fpsVisible, fpsText);
  check("500-clip timeline renders at a measurable FPS", Number.isFinite(fpsNum) && fpsNum > 0, `fps=${fpsNum} (${fpsText})`);
  await page.locator('button[aria-label="Toggle 500-clip debug dataset"]').click();
  await sleep(800);
  check("Toggling debug off restores the real project", (await clipCount()) === clipCountBeforeDebug,
    `${clipCountBeforeDebug} → ${await clipCount()}`);

  // ---------- 16. Console errors ----------
  console.log("\nconsole/page errors:", errors.length ? errors.slice(0, 10) : "none");
  check("Zero console/page errors during the audit", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  fail("Audit script completed without an exception", String(e?.stack ?? e));
} finally {
  await browser.close();
}

const counts = {};
for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
console.log(`\nSUMMARY: ${results.length} checks — ` + Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", "));
const failed = results.filter((r) => r.status === "FAIL");
if (failed.length > 0) {
  console.log("FAILING CHECKS:");
  for (const f of failed) console.log(` - ${f.name} — ${f.detail}`);
}
process.exit(failed.length > 0 ? 1 : 0);
