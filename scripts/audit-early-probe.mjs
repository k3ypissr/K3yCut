// Repro probe for the audit run-17/18/19 early-audio death: level
// 0.063 for ~600 ms after Play, then 0 while playing=true and the
// playhead is inside the V1 clip (1.5-9.5 s). Replicates the audit's
// pre-early-check sequence: autosave 15 s, New Project, import video
// + 4K, drop V1, solo dance (on/off while playing), tone import +
// drop A1 30 s, seek 2.5 s, play, trace-sample. Dumps the engine's
// temporary __k3ycutAudioLog after the sample.
import { chromium } from "playwright-core";

const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";
const VIDEO4K = "/tmp/k3ycut-audit/audit-4k.webm";
const TONE = "/tmp/k3ycut-audit/tone-440.wav";
const PREVIEW = "http://localhost:4173/";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", String(e).slice(0, 200)));
await page.goto(PREVIEW);
await page.waitForSelector('[data-testid="timeline-dropzone"]');
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("k3ycut:settings:v1", JSON.stringify({ autosaveIntervalSec: 15 }));
});
await page.reload();
await page.waitForSelector('[data-testid="timeline-dropzone"]');

const getProject = () => page.evaluate(() => window.__k3ycutGetProject?.());
const getPlayback = () => page.evaluate(() => window.__k3ycutPlaybackDebug?.());
const getAudio = () => page.evaluate(() => window.__k3ycutPlaybackDebug?.()?.audio);
const getMediaDebug = () => page.evaluate(() => window.__k3ycutMediaDebug?.());

async function clickMenuItem(menu, item) {
  await page.locator('[role="menubar"] button', { hasText: menu }).first().click();
  await sleep(250);
  await page.locator(`[role="menu"] button[aria-label="${item}"]`).click();
  await sleep(400);
}
async function importAndWait(path, name) {
  await page.locator('[data-testid="import-input"]').setInputFiles(path);
  await sleep(800);
  const start = Date.now();
  while (Date.now() - start < 90000) {
    const dbg = await getMediaDebug().catch(() => null);
    const proj = await getProject();
    const asset = proj?.assets?.find((a) => a.sourcePath === name);
    if (asset !== undefined && !(dbg?.jobs ?? []).some((j) => j.status === "running")) return asset;
    await sleep(250);
  }
  throw new Error(`import timeout: ${name}`);
}
async function dropAssetAtTime(assetId, laneY, seconds) {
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
    { assetId, dropX: Math.round(seconds * 16), dropY: laneY },
  );
  await sleep(500);
}
async function seekTo(seconds) {
  const zone = page.locator('[data-testid="timeline-dropzone"]');
  const box = await zone.boundingBox();
  await page.mouse.click(box.x + seconds * 16, box.y + 12);
  await sleep(300);
  const pb = await getPlayback();
  return Math.abs((pb?.playheadUs ?? -1) / 1e6 - seconds) < 0.6;
}
async function startPlayback() {
  await page.locator('button[aria-label="Play"]').click();
  await sleep(300);
}
async function stopPlayback() {
  await page.locator('button[aria-label="Pause"]').click().catch(() => {});
  await sleep(300);
}
async function sampleAudio(n = 12, gapMs = 150) {
  const trace = [];
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const a = await getAudio();
    const pb = await getPlayback();
    trace.push({ ms: Date.now() - t0, level: a?.analyserLevel ?? null, src: a?.activeSources ?? null, playheadSec: pb?.playheadUs === undefined ? null : Math.round(pb.playheadUs / 1e5) / 10, playing: pb?.playing ?? null, inUs: pb?.inUs ?? null, outUs: pb?.outUs ?? null, loop: pb?.loop ?? null });
    await sleep(gapMs);
  }
  return trace;
}

// Stamp the program canvas so a remount is detectable.
await page.evaluate(() => { window.__probeCanvas = document.querySelector('[data-testid="program-canvas"]'); });

await clickMenuItem("File", "New Project");
const video = await importAndWait(VIDEO, "audit-audio.webm");
await importAndWait(VIDEO4K, "audit-4k.webm");
await dropAssetAtTime(video.id, 132, 1.5);

// Solo dance (audit section 12, pre-tone): V1 audible, solo A1 live,
// stop, seek, play with solo set before playback, un-solo, stop.
console.log("seek:", await seekTo(2.5));
await startPlayback();
console.log("pre-solo:", JSON.stringify(await sampleAudio(6)));
await page.locator('button[aria-label="A1 solo"]').click();
await sleep(400);
console.log("soloed-live:", JSON.stringify(await sampleAudio(6)));
await stopPlayback();
console.log("seek2:", await seekTo(2.5));
await startPlayback();
console.log("soloed-pre:", JSON.stringify(await sampleAudio(6)));
await page.locator('button[aria-label="A1 solo"]').click();
await sleep(400);
await stopPlayback();

const tone = await importAndWait(TONE, "tone-440.wav");
await dropAssetAtTime(tone.id, 180, 30);
console.log("V1:", JSON.stringify((await getProject()).tracks.find((t) => t.id === "V1").clips.map((c) => [c.timelineStartUs, c.timelineDurationUs])));
console.log("A1:", JSON.stringify((await getProject()).tracks.find((t) => t.id === "A1").clips.map((c) => [c.timelineStartUs, c.timelineDurationUs])));
console.log("canvas same as stamped:", await page.evaluate(() => window.__probeCanvas === document.querySelector('[data-testid="program-canvas"]')));

console.log("seek3:", await seekTo(2.5));
await startPlayback();
const trace = await sampleAudio(16);
console.log("EARLY TRACE:", JSON.stringify(trace));
console.log("canvas same after:", await page.evaluate(() => window.__probeCanvas === document.querySelector('[data-testid="program-canvas"]')));
await stopPlayback();
console.log("AUDIO LOG:", JSON.stringify(await page.evaluate(() => window.__k3ycutAudioLog ?? [])));
await browser.close();
