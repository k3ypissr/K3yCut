/* K3yCut EXPORT RECORDER INSTRUMENTATION — wraps MediaRecorder and
 * captureStream via addInitScript, runs ONE export in the app, and
 * dumps a timestamped event log showing when chunks stop flowing.
 * Run: node scripts/audit-export-instrument.mjs
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.addInitScript(() => {
  window.__mrLog = [];
  const t0 = performance.now();
  const log = (...args) => window.__mrLog.push(`${Math.round(performance.now() - t0)}ms ${args.join(" ")}`);
  window.__mrLogFn = log;
  const OrigMR = window.MediaRecorder;
  window.MediaRecorder = class extends OrigMR {
    constructor(stream, options) {
      super(stream, options);
      log(`MR ctor mime=${this.mimeType} tracks=[${stream.getTracks().map((t) => `${t.kind}:${t.readyState}`).join(",")}]`);
      for (const t of stream.getTracks()) {
        t.addEventListener("ended", () => log(`TRACK ENDED kind=${t.kind}`));
        t.addEventListener("mute", () => log(`TRACK MUTE kind=${t.kind}`));
        t.addEventListener("unmute", () => log(`TRACK UNMUTE kind=${t.kind}`));
      }
      this.addEventListener("dataavailable", (e) => log(`DATA size=${e.data.size} state=${this.state}`));
      this.addEventListener("stop", () => log(`MR STOP state=${this.state}`));
      this.addEventListener("error", (e) => log(`MR ERROR ${e.error?.name ?? e.message}`));
      this.addEventListener("start", () => log(`MR START state=${this.state}`));
    }
    start(...a) { log(`MR.start(${a.join(",")})`); return super.start(...a); }
    stop(...a) { log(`MR.stop() called state=${this.state}`); return super.stop(...a); }
  };
  const origCapture = HTMLCanvasElement.prototype.captureStream;
  HTMLCanvasElement.prototype.captureStream = function (...a) {
    const s = origCapture.apply(this, a);
    log(`captureStream(${a.join(",")}) canvas=${this.width}x${this.height} inDOM=${document.contains(this)} tracks=[${s.getTracks().map((t) => `${t.kind}:${t.readyState}`).join(",")}]`);
    return s;
  };
  // Count 2D draws on the (1920x1080) export canvas, bucketed by 500 ms,
  // to see whether the canvas is actually being drawn while recording.
  let drawCount = 0;
  let drawBucket = 0;
  const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (...a) {
    if (this.canvas.width === 1920 && this.canvas.height === 1080) {
      drawCount += 1;
      const bucket = Math.floor((performance.now() - t0) / 500);
      if (bucket !== drawBucket) { drawBucket = bucket; log(`EXPORT CANVAS draws so far=${drawCount}`); }
    }
    return origDrawImage.apply(this, a);
  };
  window.__mrDrawCount = () => drawCount;
  const OrigAC = window.AudioContext;
  window.AudioContext = class extends OrigAC {
    constructor(...a) {
      super(...a);
      log(`AudioContext ctor state=${this.state}`);
      this.addEventListener("statechange", () => log(`AudioContext statechange -> ${this.state}`));
    }
  };
});
const page = await context.newPage();
page.on("dialog", (d) => void d.accept());

await page.goto(BASE, { waitUntil: "networkidle" });
await sleep(1500);
await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO);
await sleep(1500);
const asset = await page.evaluate(() => window.__k3ycutGetProject().assets.find((a) => a.sourcePath === "audit-audio.webm"));
await page.evaluate(
  ({ assetId }) => {
    const el = document.querySelector('[data-testid="timeline-dropzone"]');
    const rect = el.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.setData("application/x-k3ycut-asset", assetId);
    dt.setData("text/plain", assetId);
    const opts = { bubbles: true, cancelable: true, clientX: rect.left + rect.width * 0.08, clientY: rect.top + 132, dataTransfer: dt };
    el.dispatchEvent(new DragEvent("dragover", opts));
    el.dispatchEvent(new DragEvent("drop", opts));
  },
  { assetId: asset.id },
);
await sleep(500);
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
await page.locator('[role="radiogroup"][aria-label="Export range"] button:has-text("In–Out range")').click();
await sleep(300);
await page.locator('[data-testid="export-start"]').evaluate((el) => el.click());
try {
  await page.locator('[data-testid="export-done"]').waitFor({ timeout: 120000 });
} catch { console.log("export did not finish"); }
await sleep(500);
const log = await page.evaluate(() => window.__mrLog);
console.log(log.join("\n"));
console.log("export canvas drawImage calls:", await page.evaluate(() => window.__mrDrawCount?.() ?? "?"));
const debug = await page.evaluate(() => window.__k3ycutExportDebug?.()?.lastResult ?? null);
console.log("lastResult:", JSON.stringify(debug));
await browser.close();
