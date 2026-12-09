/* MediaRecorder probe #3: does a SPARSELY drawn canvas (15 frames in
 * 2 s, like the broken export runs) still produce video?
 * Run: node scripts/audit-mediarecorder-probe3.mjs
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const DL = "/tmp/k3ycut-audit/downloads";
mkdirSync(DL, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 800, height: 600 }, acceptDownloads: true })).newPage();
await page.goto(BASE, { waitUntil: "domcontentloaded" });

async function recordSparse(drawIntervalMs, tag) {
  const dlPromise = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  const info = await page.evaluate(async ({ intervalMs, tag }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(30);
    const audioCtx = new AudioContext();
    const offline = new OfflineAudioContext(1, 44100 * 2, 44100);
    const osc = offline.createOscillator();
    osc.frequency.value = 440;
    osc.connect(offline.destination);
    osc.start(0);
    const mixBuffer = await offline.startRendering();
    const destination = audioCtx.createMediaStreamDestination();
    const src = audioCtx.createBufferSource();
    src.buffer = mixBuffer;
    src.connect(destination);
    for (const t of destination.stream.getAudioTracks()) stream.addTrack(t);
    const rec = new MediaRecorder(stream, { mimeType: "video/mp4", videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise((res) => { rec.onstop = res; });
    // Frame 0 before start (like the exporter).
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 1920, 1080);
    rec.start(250);
    if (audioCtx.state !== "running") await audioCtx.resume().catch(() => undefined);
    try { src.start(0); } catch { /* ignore */ }
    const t0 = performance.now();
    let frames = 1;
    while (performance.now() - t0 < 2000) {
      await new Promise((r) => setTimeout(r, intervalMs));
      ctx.fillStyle = `hsl(${(frames * 25) % 360} 80% 50%)`;
      ctx.fillRect(0, 0, 1920, 1080);
      frames += 1;
    }
    if (rec.state !== "inactive") rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: rec.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mr-probe3-${tag}.mp4`;
    a.click();
    return { frames, blobSize: blob.size, actualMime: rec.mimeType };
  }, { intervalMs: drawIntervalMs, tag });
  const dl = await dlPromise;
  let streams = "no download";
  if (dl) {
    const file = `${DL}/${dl.suggestedFilename()}`;
    await dl.saveAs(file);
    try {
      const out = execFileSync("ffprobe", ["-v", "quiet", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
      const j = JSON.parse(out);
      streams = j.streams.map((s) => `${s.codec_type}:${s.codec_name}`).join(", ") + ` dur=${j.format.duration} size=${j.format.size}`;
    } catch (e) { streams = `ffprobe failed: ${String(e).slice(0, 150)}`; }
  }
  console.log(`draw every ${drawIntervalMs}ms: frames=${info.frames} blob=${info.blobSize}B actualMime=${info.actualMime} streams: ${streams}`);
}

await recordSparse(133, "sparse15"); // ~15 frames in 2 s
await recordSparse(33, "dense60"); // ~60 frames in 2 s
await browser.close();
