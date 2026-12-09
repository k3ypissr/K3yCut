/* Audit FIX verification (not part of the app bundle).
 * Run: npm run build && npm run preview -- --port 4173, then node scripts/audit-verify.mjs
 * Proves: (a) toolbar Delete, context-menu Delete and Edit-menu Delete all
 * work and undo; (b) audio is scheduled/playing for a real imported clip
 * (AudioContext state, scheduled sources, analyser level from the engine).
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  // No autoplay flag: the real-browser path (first Play = user gesture,
  // AudioContext.resume() is async).
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("dialog", (d) => void d.accept());
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(800);

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug());
const getHistory = () => page.evaluate(() => window.__k3ycutGetHistory());
const clipCount = async () => (await getProject()).tracks.flatMap((t) => t.clips).length;
const clickFirstV1Clip = async () => {
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("no canvas box");
  // V1 lane centre-y in canvas coords: ruler 24 + T1 36 + V2 48 + 24
  await page.mouse.click(box.x + 250, box.y + 132);
  await page.waitForTimeout(300);
};

// ---------- Bug 1: toolbar Delete ----------
await clickFirstV1Clip();
const toolbarDelete = page.locator('button[aria-label="Delete selected clip"]');
check("Delete toolbar button exists", (await toolbarDelete.count()) === 1);
check("Delete toolbar button enabled with a selection", await toolbarDelete.isEnabled());
const before1 = await clipCount();
await toolbarDelete.click();
await page.waitForTimeout(300);
const after1 = await clipCount();
check("Toolbar Delete removes the clip", after1 === before1 - 1, `${before1} → ${after1}`);
await page.keyboard.press("Control+z");
await page.waitForTimeout(300);
check("Toolbar Delete undoes (Ctrl+Z restores)", (await clipCount()) === before1);
await page.screenshot({ path: `${SHOTS}/audit-delete-toolbar-1280x800.png` });

// ---------- Bug 1: context menu Delete ----------
await clickFirstV1Clip();
const canvas = page.locator('[data-testid="timeline-canvas"]');
const cbox = await canvas.boundingBox();
await page.mouse.click((cbox?.x ?? 0) + 250, (cbox?.y ?? 0) + 132, { button: "right" });
await page.waitForTimeout(400);
const ctxMenu = page.locator('[data-testid="clip-context-menu"]');
check("Context menu appears on right-click", (await ctxMenu.count()) === 1);
await page.screenshot({ path: `${SHOTS}/audit-context-menu-1280x800.png` });
const ctxText = await ctxMenu.innerText().catch(() => "");
console.log("context menu items:", ctxText.replace(/\n/g, " | "));
const before2 = await clipCount();
await page.click('[data-testid="clip-context-menu"] button[aria-label="Delete clip"]');
await page.waitForTimeout(300);
check("Context-menu Delete removes the clip", (await clipCount()) === before2 - 1, `${before2} → ${await clipCount()}`);
await page.keyboard.press("Control+z");
await page.waitForTimeout(300);
check("Context-menu Delete undoes", (await clipCount()) === before2);

// ---------- Bug 1: Edit menu Delete ----------
await clickFirstV1Clip();
await page.click('button[role="menuitem"]:has-text("Edit")');
await page.waitForTimeout(300);
const editDelete = page.locator('[role="menu"] button:has-text("Delete")').first();
check("Edit menu Delete enabled with a selection", await editDelete.isEnabled());
const before3 = await clipCount();
await editDelete.click();
await page.waitForTimeout(300);
check("Edit-menu Delete removes the clip", (await clipCount()) === before3 - 1, `${before3} → ${await clipCount()}`);
await page.keyboard.press("Control+z");
await page.waitForTimeout(300);
check("Edit-menu Delete undoes", (await clipCount()) === before3);
// No selection: Edit Delete must be disabled with an honest reason.
// Click the ruler (canvas y≈10) — ruler clicks deselect.
await page.mouse.click((cbox?.x ?? 0) + 700, (cbox?.y ?? 0) + 10); // ruler: deselect
await page.waitForTimeout(200);
await page.click('button[role="menuitem"]:has-text("Edit")');
await page.waitForTimeout(300);
const editDeleteNoSel = page.locator('[role="menu"] button:has-text("Delete")').first();
check(
  "Edit menu Delete disabled with no selection",
  (await editDeleteNoSel.isDisabled()) && (await editDeleteNoSel.getAttribute("title")) === "Select a clip first",
  `title=${await editDeleteNoSel.getAttribute("title")}`,
);
await page.keyboard.press("Escape");

// ---------- Bug 2: audio with a real clip ----------
// Empty project, import the VP9+Opus video, drop it at the start, play.
await page.click('button[role="menuitem"]:has-text("File")');
await page.waitForTimeout(300);
await page.click('[role="menu"] button:has-text("New Project")');
await page.waitForTimeout(500);
await page.setInputFiles('[data-testid="import-input"]', VIDEO);
await page.waitForTimeout(1500); // let the import handler register its job first
for (let i = 0; i < 40; i++) {
  const dbg = await page.evaluate(() => window.__k3ycutMediaDebug());
  if (!dbg?.jobs?.some((j) => j.status === "running")) break;
  await page.waitForTimeout(250);
}
const proj = await getProject();
console.log("DEBUG after import: clips=", proj.tracks.flatMap((t) => t.clips).length, "assets=", JSON.stringify(proj.assets.map((a) => a.sourcePath)));
const asset = proj.assets.find((a) => a.sourcePath === "audit-audio.webm");
check("Real audio video imported", asset !== undefined, asset ? `dur=${asset.durationUs}` : "");
if (asset) {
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
  const newClip = proj2.tracks.flatMap((t) => t.clips).find((c) => c.assetId === asset.id);
  check("Real clip on timeline", newClip !== undefined, newClip ? `start=${newClip.timelineStartUs}` : "");
  // Play from 0 (clip starts ~1.3s in) and sample diagnostics over 4s.
  await page.click('button[aria-label="Play"]');
  let maxSources = 0;
  let maxLevel = 0;
  let ctxState = "";
  let clockKind = "";
  let lastPlaying = false;
  let lastPlayhead = 0;
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(500);
    const pb = await getPlayback();
    const audio = pb.audio;
    lastPlaying = pb.playing;
    lastPlayhead = pb.playheadUs;
    if (audio) {
      maxSources = Math.max(maxSources, audio.activeSources);
      maxLevel = Math.max(maxLevel, audio.analyserLevel);
      ctxState = audio.ctxState;
      clockKind = audio.clockKind;
    }
    clockKind = pb.stats.clockKind;
  }
  const audioStatus = await page.locator('[data-testid="audio-status"]').innerText().catch(() => "(no audio-status element)");
  console.log("audio diagnostics over 4s of play:", JSON.stringify({ ctxState, clockKind, maxSources, maxLevel, audioStatus, lastPlaying, lastPlayhead }));
  await page.screenshot({ path: `${SHOTS}/audit-audio-playing-1280x800.png` });
  check("AudioContext running while playing", ctxState === "running", `ctxState=${ctxState}`);
  check("Audio sources scheduled (activeSources > 0)", maxSources > 0, `maxSources=${maxSources}`);
  check("Analyser level > 0 (real signal, 440 Hz sine)", maxLevel > 0, `maxLevel=${maxLevel}`);
  check("Audio status line shows playing", audioStatus.includes("Audio playing"), audioStatus);
  await page.click('button[aria-label="Pause"]');
  await page.waitForTimeout(300);
  // Mute the A1/V1 track and confirm silence is scheduled (sources drop to 0 on next play).
  // Volume 0 must also silence: set Inspector Volume to 0 and check master gain.
  const gain0 = await page.evaluate(() => window.__k3ycutPlaybackDebug()?.audio?.masterGainValue);
  console.log("master gain before volume change:", gain0);
}

console.log("\nconsole/page errors:", errors.length ? errors : "none");
await browser.close();
const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
process.exit(fails > 0 ? 1 : 0);
