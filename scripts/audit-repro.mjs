/* Audit reproduction script (not part of the app bundle).
 * Run: npm run preview -- --port 4173 (in one shell), then node scripts/audit-repro.mjs
 * Bug 1: is there any visible clip-delete control?
 * Bug 2: import a real VP9+Opus video, drag to timeline, play — does the
 *   audio clock engage and is any audio actually scheduled?
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  // NO autoplay flag on purpose: this is the real-browser path — the
  // first Play press is a user gesture, AudioContext.resume() is async,
  // and scheduleAudio() runs before the resume resolves.
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// Count real Web Audio source nodes created/started by the app.
await page.addInitScript(() => {
  window.__audioSources = { created: 0, started: 0 };
  const proto = AudioBufferSourceNode.prototype;
  const origStart = proto.start;
  const Ctor = window.AudioContext;
  const origCreate = Ctor.prototype.createBufferSource;
  Ctor.prototype.createBufferSource = function (...args) {
    window.__audioSources.created += 1;
    return origCreate.apply(this, args);
  };
  proto.start = function (...args) {
    window.__audioSources.started += 1;
    return origStart.apply(this, args);
  };
});
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1000);
const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());

// ---- Bug 1: visible delete controls? ----
const toolbarDelete = await page.locator('button[aria-label*="Delete"], button[title*="Delete selected"]').count();
check("BUG1 toolbar Delete button exists", toolbarDelete > 0, `found ${toolbarDelete}`);
// Select a clip: click on the first V1 clip on the canvas.
const canvas = page.locator('[data-testid="timeline-canvas"]');
const box = await canvas.boundingBox();
if (box === null) throw new Error("no canvas box");
// V1 lane centre-y: ruler 24 + T1 36 + V2 48 + 24 ≈ 132 (canvas coords)
await page.mouse.click(box.x + 250, box.y + 132);
await page.waitForTimeout(300);
const selected = await page.evaluate(() => {
  const p = window.__k3ycutGetProject();
  return p;
});
console.log("selected clip check skipped (store-only state); testing Delete key instead:");
const clipsBefore = (await getProject()).tracks.flatMap((t) => t.clips).length;
await page.keyboard.press("Delete");
await page.waitForTimeout(300);
const clipsAfter = (await getProject()).tracks.flatMap((t) => t.clips).length;
console.log(`clips before Delete key: ${clipsBefore}, after: ${clipsAfter}`);
// Edit menu: open it and list items + disabled state
await page.click('button[role="menuitem"]:has-text("Edit")');
await page.waitForTimeout(300);
const editItems = await page.locator('[role="menu"]').locator("button").allTextContents();
const editDisabled = await page.evaluate(() => {
  const items = [...document.querySelectorAll('[role="menu"] button')];
  return items.map((b) => ({ label: b.textContent?.trim(), disabled: b.disabled, title: b.title }));
});
console.log("Edit menu items:", JSON.stringify(editDisabled, null, 1));
await page.keyboard.press("Escape");
// Right-click on the clip
await page.mouse.click(box.x + 250, box.y + 132, { button: "right" });
await page.waitForTimeout(300);
const ctxMenu = await page.locator('[role="menu"], [data-testid="clip-context-menu"]').count();
const ctxText = ctxMenu > 0 ? await page.locator('[role="menu"], [data-testid="clip-context-menu"]').first().innerText().catch(() => "") : "";
check("BUG1 right-click context menu appears", ctxMenu > 0, ctxText.replace(/\n/g, " | ").slice(0, 200));
await page.keyboard.press("Escape");

// ---- Bug 2: import real audio video, play, measure ----
// Start from an empty project so the only clip is the real one.
// (The earlier Delete-key test made the project dirty, so New Project
// shows a confirm dialog — accept it.)
page.on("dialog", (d) => void d.accept());
await page.click('button[role="menuitem"]:has-text("File")');
await page.waitForTimeout(300);
await page.click('[role="menu"] button:has-text("New Project")');
await page.waitForTimeout(500);
await page.setInputFiles('[data-testid="import-input"]', VIDEO);
await page.waitForTimeout(1000);
// Wait for indexing to finish
for (let i = 0; i < 40; i++) {
  const dbg = await page.evaluate(() => window.__k3ycutMediaDebug());
  const running = dbg?.jobs?.some((j) => j.status === "running");
  if (!running) break;
  await page.waitForTimeout(250);
}
const proj = await getProject();
const asset = proj.assets.find((a) => a.sourcePath === "audit-audio.webm");
console.log("imported asset:", asset ? `${asset.id} dur=${asset.durationUs} type=${asset.mediaType}` : "NOT FOUND");
if (asset) {
  // Drag asset to timeline via synthetic drop (same payload as verify-step8)
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const zbox = await zone.boundingBox();
  await page.evaluate(
    ({ assetId, dropX, dropY }) => {
      const el = document.querySelector('[data-testid="timeline-dropzone"]');
      const rect = el.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.setData("application/x-k3ycut-asset", assetId);
      dt.setData("text/plain", assetId);
      const opts = { bubbles: true, cancelable: true, clientX: rect.left + dropX, clientY: rect.top + dropY, dataTransfer: dt };
      el.dispatchEvent(new DragEvent("dragover", opts));
      el.dispatchEvent(new DragEvent("drop", opts));
    },
    { assetId: asset.id, dropX: Math.round((zbox?.width ?? 900) * 0.02), dropY: 132 },
  );
  await page.waitForTimeout(500);
  const proj2 = await getProject();
  const v1 = proj2.tracks.find((t) => t.id === "V1");
  console.log("V1 clips after drop:", JSON.stringify(v1?.clips?.map((c) => ({ id: c.id, start: c.timelineStartUs, dur: c.timelineDurationUs, asset: c.assetId }))));
  const newClip = proj2.tracks.flatMap((t) => t.clips).find((c) => c.assetId === asset.id);
  console.log("new clip on timeline:", newClip ? JSON.stringify({ track: proj2.tracks.find((t) => t.clips.some((c) => c.id === newClip.id))?.id, start: newClip.timelineStartUs, dur: newClip.timelineDurationUs }) : "NONE — drop failed");
  // Press Play (real user gesture via click on Play button)
  await page.click('button[aria-label="Play"]');
  await page.waitForTimeout(3000);
  const pb = await getPlayback();
  const audioSrc = await page.evaluate(() => window.__audioSources);
  const ctxState = await page.evaluate(() => {
    // The engine's context is private; infer via a fresh context state is NOT the engine's — report only counters + clock.
    return null;
  });
  console.log("playback after 3s play:", JSON.stringify({ playing: pb.playing, playheadUs: pb.playheadUs, clockKind: pb.stats.clockKind, engineClock: pb.engine?.clockKind, audioSkipped: pb.stats.audioSkipped, frames: pb.stats.framesPresented, audioSourcesCreated: audioSrc.created, audioSourcesStarted: audioSrc.started }, null, 1));
  check("BUG2 audio clock engaged (clockKind=audio)", pb.stats.clockKind === "audio", `clockKind=${pb.stats.clockKind} engine=${pb.engine?.clockKind}`);
  check("BUG2 audio sources actually scheduled (started>0 while an audible clip is under the playhead)", audioSrc.started > 0, `started=${audioSrc.started} created=${audioSrc.created}`);
  check("BUG2 playhead advanced", pb.playheadUs > 1_000_000, `playheadUs=${pb.playheadUs}`);
  await page.click('button[aria-label="Pause"]');
  await page.waitForTimeout(300);
}

console.log("\nconsole/page errors:", errors.length ? errors : "none");
await browser.close();
const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
process.exit(fails > 0 ? 1 : 0);
