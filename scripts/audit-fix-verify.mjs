/* K3yCut AUDIT-FIX VERIFY — positive checks for the 8 audit FAILs.
 * Run:  npm run build && npm run preview -- --port 4173
 *       node scripts/audit-fix-verify.mjs
 * Prints one PASS/FAIL line per check + summary. Same harness as
 * scripts/audit-full.mjs (headless Chromium 1187, NO autoplay flag —
 * the real user-gesture path) and the same test media.
 * Checks audit-full does NOT cover positively:
 *  1. Clip > Speed… actually reveals the Inspector Speed section.
 *  2. Effects > Add Effect… / Transitions… actually switch tabs.
 *  3. Fullscreen button really enters fullscreen (and exits).
 *  4. V1 mute applies LIVE while its video's audio is playing.
 *  5. Clip > Speed… is disabled with an honest reason, no selection.
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";

const results = [];
function record(status, name, detail = "") {
  results.push({ status, name, detail });
  console.log(`${status.padEnd(12)} ${name}${detail ? ` — ${detail}` : ""}`);
}
const pass = (n, d = "") => record("PASS", n, d);
const fail = (n, d = "") => record("FAIL", n, d);
function check(name, ok, detail = "") {
  if (ok) pass(name, detail); else fail(name, detail);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox"],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("dialog", (d) => void d.accept());

const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const sleep = (ms) => page.waitForTimeout(ms);
let pxPerSec = 16;

async function openMenu(label) {
  await page.locator('[role="menubar"] button', { hasText: label }).first().click();
  await sleep(250);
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
  await sleep(400);
}
async function importAndWait(file, sourceName, timeoutMs = 90000) {
  await page.locator('[data-testid="import-input"]').setInputFiles(file);
  await sleep(800);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const dbg = await page.evaluate(() => window.__k3ycutMediaDebug?.()).catch(() => null);
    const proj = await getProject();
    const asset = proj.assets.find((a) => a.sourcePath === sourceName);
    if (asset !== undefined && !(dbg?.jobs ?? []).some((j) => j.status === "running")) {
      return asset;
    }
    await sleep(250);
  }
  throw new Error(`timed out importing ${sourceName}`);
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
  await sleep(500);
}
async function clickLane(laneY, x = 250) {
  const box = await page.locator('[data-testid="timeline-canvas"]').boundingBox();
  if (box === null) throw new Error("timeline canvas has no box");
  await page.mouse.click(box.x + x, box.y + laneY);
  await sleep(300);
}
async function seekTo(seconds) {
  const box = await page.locator('[data-testid="timeline-canvas"]').boundingBox();
  if (box === null) throw new Error("timeline canvas has no box");
  await page.mouse.click(box.x + Math.round(seconds * pxPerSec), box.y + 12);
  await sleep(250);
  const ph = (await getPlayback()).playheadUs / 1e6;
  return Math.abs(ph - seconds) < 0.6;
}
// Settled max = max over the second half of samples, after any
// analyser smoothing from a mute/solo toggle has decayed.
async function sampleAudio(n = 12, gapMs = 150) {
  const levels = [];
  let maxSources = 0;
  for (let i = 0; i < n; i++) {
    const a = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio);
    if (a) {
      levels.push(a.analyserLevel);
      maxSources = Math.max(maxSources, a.activeSources);
    }
    await sleep(gapMs);
  }
  const settled = levels.slice(Math.floor(levels.length / 2));
  return {
    maxLevel: levels.length ? Math.max(...levels) : 0,
    settledMax: settled.length ? Math.max(...settled) : 0,
    maxSources,
  };
}
async function startPlayback() {
  if ((await page.locator('button[aria-label="Pause"]').count()) === 0) {
    await page.locator('button[aria-label="Play"]').click();
  }
  await sleep(500);
}
async function stopPlayback() {
  if ((await page.locator('button[aria-label="Pause"]').count()) === 1) {
    await page.locator('button[aria-label="Pause"]').click();
  }
  await sleep(200);
}

await page.goto(BASE, { waitUntil: "networkidle" });
await sleep(1500);

// --- 5. Clip > Speed… disabled with honest reason (fresh load: no selection).
await openMenu("Clip");
const clipNoSel = await readMenuItems();
await page.keyboard.press("Escape");
const speedNoSel = clipNoSel.find((i) => i.label.startsWith("Speed"));
check("Clip > Speed… disabled with honest reason (no selection)",
  !!speedNoSel && speedNoSel.disabled && speedNoSel.title === "Select a clip first",
  `disabled=${speedNoSel?.disabled} title="${speedNoSel?.title}"`);

// --- Import the real audio-bearing video, drop it on V1.
// New Project first (like audit-full): the seed project's V1 is
// busy until 44.4 s, so a drop there would land the clip at 44.4 s
// instead of 1.5 s.
await clickMenuItem("File", "New Project");
await sleep(500);
const asset = await importAndWait(VIDEO, "audit-audio.webm");
check("Import audio-bearing video", asset !== undefined, `assetId=${asset?.id}`);
await dropAssetAtTime(asset.id, 132, 1.5);
const vclip = (await getProject()).tracks
  .find((t) => t.id === "V1")
  ?.clips.find((c) => c.assetId === asset.id);
check("Video clip on V1", vclip !== undefined, `clip start=${vclip?.timelineStartUs}`);
const clipStartSec = (vclip?.timelineStartUs ?? 1500000) / 1e6;

// --- 1. Clip > Speed… reveals the Inspector Speed section.
await clickLane(132, 42); // inside the 1.5–9.5 s clip at 100% zoom
await clickMenuItem("Clip", "Speed…");
await sleep(600);
const speedVisible = await page.evaluate(() => {
  const section = document.getElementById("inspector-speed");
  if (section === null) return { found: false };
  const btn = section.querySelector("button[aria-expanded]");
  const rate = [...section.querySelectorAll("label, span")].some((el) =>
    /Rate/.test(el.textContent ?? ""),
  );
  const rect = section.getBoundingClientRect();
  return {
    found: true,
    expanded: btn?.getAttribute("aria-expanded") === "true",
    rateVisible: rate,
    inViewport: rect.top >= 0 && rect.top < window.innerHeight,
  };
});
check("Clip > Speed… reveals the Inspector Speed section",
  speedVisible.found === true && speedVisible.expanded === true && speedVisible.rateVisible === true,
  JSON.stringify(speedVisible));

// --- 2. Effects menu switches tabs.
await clickMenuItem("Effects", "Add Effect…");
const effectsTab = await page.evaluate(() => {
  const btn = document.querySelector('[aria-label="Effects tab"]');
  return btn?.getAttribute("aria-selected") ?? btn?.getAttribute("aria-pressed") ?? "unknown";
});
check("Effects > Add Effect… opens the Effects tab",
  effectsTab === "true", `aria-selected=${effectsTab}`);
await clickMenuItem("Effects", "Transitions…");
const transTab = await page.evaluate(() => {
  const btn = document.querySelector('[aria-label="Transitions tab"]');
  return btn?.getAttribute("aria-selected") ?? btn?.getAttribute("aria-pressed") ?? "unknown";
});
check("Effects > Transitions… opens the Transitions tab",
  transTab === "true", `aria-selected=${transTab}`);

// --- 3. Fullscreen really engages.
const fsBefore = await page.evaluate(() => document.fullscreenElement === null);
await page.locator('button[aria-label="Fullscreen"]').click();
await sleep(600);
const fsDuring = await page.evaluate(() => document.fullscreenElement !== null);
check("Fullscreen button enters fullscreen",
  fsBefore === true && fsDuring === true, `before null=${fsBefore}, during element=${fsDuring}`);
await page.keyboard.press("Escape");
await sleep(600);
const fsAfter = await page.evaluate(() => document.fullscreenElement === null);
// Note: headless Chromium does not always exit fullscreen on Esc
// (that is browser-UI behaviour, not app code), so if Esc did not
// exit, toggle out with the button itself and require THAT to work.
if (fsAfter === true) {
  check("Escape exits fullscreen", true, "after null=true");
} else {
  await page.locator('button[aria-label="Exit fullscreen"]').click();
  await sleep(600);
  const fsToggled = await page.evaluate(() => document.fullscreenElement === null);
  check("Fullscreen button toggles back out (Esc is browser-UI in headless)", fsToggled === true, `after toggle null=${fsToggled}`);
}

// --- 4. V1 mute applies LIVE.
const seekOk = await seekTo(clipStartSec + 1);
check("Seek lands inside the V1 clip", seekOk, `target=${clipStartSec + 1}s`);
await startPlayback();
const pre = await sampleAudio();
check("V1 sine audible while playing", pre.settledMax > 0.03,
  `settledMax=${pre.settledMax} sources=${pre.maxSources}`);
await page.locator('button[aria-label="V1 mute"]').click();
await sleep(300);
const muted = await sampleAudio();
const mutePressed = await page.locator('button[aria-label="V1 mute"]').getAttribute("aria-pressed");
check("V1 mute silences audio LIVE (no pause/seek)",
  muted.settledMax === 0, `settledMax=${muted.settledMax} (was ${pre.settledMax}) pressed=${mutePressed}`);
await page.locator('button[aria-label="V1 mute"]').click();
await sleep(300);
// Re-seek inside the clip first: the two sampleAudio() calls above
// take ~5 s of wall time, so the playhead is near the clip's 9.5 s
// end by now — without a re-seek the un-mute sample would measure
// silence past the clip end, not the un-mute.
await seekTo(clipStartSec + 1);
const unmuted = await sampleAudio();
check("V1 un-mute restores audio LIVE", unmuted.settledMax > 0.03,
  `settledMax=${unmuted.settledMax}`);
await stopPlayback();

const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\nFIX-VERIFY: ${results.length - failed}/${results.length} passed, ${failed} failed.`);
if (errors.length > 0) console.log(`CONSOLE/PAGE ERRORS (${errors.length}):\n${errors.join("\n")}`);
else console.log("No console/page errors.");
await browser.close();
process.exit(failed === 0 ? 0 : 1);
