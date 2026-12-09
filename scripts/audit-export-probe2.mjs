/* K3yCut EXPORT PROBE v2 — capture BOTH runs' downloads + export debug.
 * Run: node scripts/audit-export-probe2.mjs
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const VIDEO = "/tmp/k3ycut-audit/audit-audio.webm";
const DL = "/tmp/k3ycut-audit/downloads";
mkdirSync(DL, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
page.on("dialog", (d) => void d.accept());
const downloads = [];
context.on("download", (dl) => downloads.push(dl));
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const state = async () => page.evaluate(() => ({
  start: document.querySelector('[data-testid="export-start"]') !== null,
  progress: document.querySelector('[data-testid="export-progress"]') !== null,
  cancel: [...document.querySelectorAll('[data-testid="export-panel"] button')].some((b) => b.textContent === "Cancel"),
  done: document.querySelector('[data-testid="export-done"]') !== null,
  debug: window.__k3ycutExportDebug?.() ?? null,
}));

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

// Run 1: start, cancel at ~600 ms like the audit, fast state sampling.
await page.locator('[data-testid="export-start"]').evaluate((el) => el.click());
await sleep(600);
const s600 = await state();
console.log("t+600ms:", JSON.stringify(s600));
if (s600.cancel) {
  await page.locator('[data-testid="export-panel"] button:has-text("Cancel")').click();
  await sleep(800);
  const afterCancel = await state();
  console.log("after Cancel:", JSON.stringify(afterCancel));
  console.log("CANCEL RESULT:", !afterCancel.progress && afterCancel.start ? "STOPPED OK" : "DID NOT STOP");
} else {
  console.log("no Cancel at 600ms; done?", s600.done);
}
await sleep(1500);
console.log("settled:", JSON.stringify(await state()));
console.log("downloads so far:", downloads.length);

// Run 2: full run via Export another (or start if present).
if ((await page.locator('button:has-text("Export another")').count()) > 0) {
  await page.locator('button:has-text("Export another")').click();
  await sleep(500);
}
console.log("before run 2:", JSON.stringify(await state()));
await page.locator('[data-testid="export-start"]').evaluate((el) => el.click());
try {
  await page.locator('[data-testid="export-done"]').waitFor({ timeout: 120000 });
  console.log("run 2 done:", JSON.stringify(await state()));
} catch {
  console.log("run 2 did NOT finish:", JSON.stringify(await state()));
}
await sleep(1000);
console.log("total downloads:", downloads.length);
for (let i = 0; i < downloads.length; i++) {
  const dl = downloads[i];
  const file = `${DL}/probe2-run${i + 1}-${dl.suggestedFilename()}`;
  await dl.saveAs(file);
  let streams = "?";
  try {
    const out = execFileSync("ffprobe", ["-v", "quiet", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
    const j = JSON.parse(out);
    streams = j.streams.map((s) => `${s.codec_type}:${s.codec_name}`).join(", ") + ` dur=${j.format.duration} size=${j.format.size}`;
  } catch (e) { streams = `ffprobe failed: ${String(e).slice(0, 150)}`; }
  console.log(`run ${i + 1} file: ${file} — ${streams}`);
}
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
