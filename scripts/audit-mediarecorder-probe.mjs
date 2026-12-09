/* Minimal MediaRecorder isolation probe: does THIS headless Chromium
 * record video from a detached canvas, and which mime types does it
 * claim to support? Run: node scripts/audit-mediarecorder-probe.mjs
 * (assumes the preview server is up on 4173; any page will do).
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

const support = await page.evaluate(() => {
  const candidates = [
    'video/mp4;codecs="avc1.640028,mp4a.40.2"',
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return Object.fromEntries(candidates.map((c) => [c, MediaRecorder.isTypeSupported(c)]));
});
console.log("isTypeSupported:", JSON.stringify(support, null, 2));

async function recordMime(mimeType, tag) {
  const dlPromise = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  const info = await page.evaluate(async ({ mime, tag }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(30);
    const tracks = stream.getTracks().map((t) => `${t.kind}:${t.readyState}`);
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise((res) => { rec.onstop = res; });
    rec.start(100);
    const t0 = performance.now();
    let frames = 0;
    while (performance.now() - t0 < 1500) {
      ctx.fillStyle = `hsl(${(frames * 7) % 360} 80% 50%)`;
      ctx.fillRect(0, 0, 640, 360);
      frames += 1;
      await new Promise((r) => setTimeout(r, 33));
    }
    rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: rec.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mr-probe-${tag}.${mime && mime.includes("mp4") ? "mp4" : "webm"}`;
    a.click();
    return { frames, blobSize: blob.size, actualMime: rec.mimeType, tracks };
  }, { mimeType, tag });
  const dl = await dlPromise;
  let streams = "no download";
  if (dl) {
    const file = `${DL}/${dl.suggestedFilename()}`;
    await dl.saveAs(file);
    try {
      const out = execFileSync("ffprobe", ["-v", "quiet", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
      const j = JSON.parse(out);
      streams = j.streams.map((s) => `${s.codec_type}:${s.codec_name}`).join(", ") + ` dur=${j.format.duration}`;
    } catch (e) { streams = `ffprobe failed: ${String(e).slice(0, 150)}`; }
  }
  console.log(`mime=${mimeType ?? "(default)"} frames=${info.frames} blob=${info.blobSize}B actualMime=${info.actualMime} tracks=[${info.tracks}] streams: ${streams}`);
}

await recordMime("video/mp4", "mp4");
await recordMime("video/webm;codecs=vp9,opus", "vp9");
await recordMime("", "default");
await browser.close();
