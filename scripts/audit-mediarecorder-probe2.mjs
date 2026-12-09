/* MediaRecorder probe #2: canvas video track + MediaStreamDestination
 * audio track together, under the exact mime types the exporter picks.
 * Run: node scripts/audit-mediarecorder-probe2.mjs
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

async function recordBoth(mimeType, tag) {
  const dlPromise = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  const info = await page.evaluate(async ({ mime, tag }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(30);
    // Same as the exporter: an OfflineAudioContext mix played through
    // a live AudioContext into a MediaStreamDestination.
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
    const rec = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 8_000_000,
      audioBitsPerSecond: 128_000,
    });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise((res) => { rec.onstop = res; });
    rec.start(250);
    if (audioCtx.state !== "running") await audioCtx.resume().catch(() => undefined);
    try { src.start(0); } catch { /* ignore */ }
    const t0 = performance.now();
    let frames = 0;
    while (performance.now() - t0 < 2000) {
      ctx.fillStyle = `hsl(${(frames * 7) % 360} 80% 50%)`;
      ctx.fillRect(0, 0, 640, 360);
      frames += 1;
      await new Promise((r) => setTimeout(r, 33));
    }
    if (rec.state !== "inactive") rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: rec.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mr-probe2-${tag}.mp4`;
    a.click();
    return { frames, blobSize: blob.size, actualMime: rec.mimeType, audioState: audioCtx.state };
  }, { mimeType, tag });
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
  console.log(`mime=${mimeType} frames=${info.frames} blob=${info.blobSize}B actualMime=${info.actualMime} audioCtx=${info.audioState} streams: ${streams}`);
}

await recordBoth("video/mp4", "mp4-audio");
await recordBoth("video/webm;codecs=vp9,opus", "vp9-audio");
await browser.close();
