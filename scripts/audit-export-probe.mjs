/* K3yCut EXPORT PROBE — focused diagnosis of the audit's export FAILs.
 * Run:  npm run build && npm run preview -- --port 4173
 *       node scripts/audit-export-probe.mjs
 * Samples the export panel state every 200 ms through a Cancel attempt
 * and a full run, captures the download, and ffprobes the result.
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
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const state = async () => ({
  start: await page.locator('[data-testid="export-start"]').count(),
  startDisabled: await page.locator('[data-testid="export-start"]').isDisabled().catch(() => null),
  progress: await page.locator('[data-testid="export-progress"]').count(),
  cancel: await page.locator('[data-testid="export-panel"] button:has-text("Cancel")').count(),
  done: await page.locator('[data-testid="export-done"]').count(),
});

await page.goto(BASE, { waitUntil: "networkidle" });
await sleep(1500);
await page.locator('[data-testid="import-input"]').setInputFiles(VIDEO);
await sleep(1500);
const asset = await page.evaluate(() => {
  const p = window.__k3ycutGetProject();
  return p.assets.find((a) => a.sourcePath === "audit-audio.webm");
});
console.log("asset:", asset?.id ?? "NONE");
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
// In/out: press I, shift+right x2, O (same as audit-full).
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
console.log("panel open:", JSON.stringify(await state()));
const rangeBtn = page.locator('[role="radiogroup"][aria-label="Export range"] button:has-text("In–Out range")');
console.log("range disabled?", await rangeBtn.isDisabled());
await rangeBtn.click();
await sleep(300);
console.log("range summary:", await page.locator('[data-testid="export-range-summary"]').innerText().catch(() => "?"));

// --- Cancel attempt: click start, watch the panel every 200 ms. ---
const t0 = Date.now();
await page.locator('[data-testid="export-start"]').evaluate((el) => el.click());
for (let i = 0; i < 15; i++) {
  await sleep(200);
  console.log(`t+${Date.now() - t0}ms`, JSON.stringify(await state()));
  if ((await page.locator('[data-testid="export-done"]').count()) === 1) break;
}
const cancelBtn = page.locator('[data-testid="export-panel"] button:has-text("Cancel")');
if ((await cancelBtn.count()) > 0) {
  console.log("Cancel present — clicking it now");
  await cancelBtn.click();
  await sleep(800);
  console.log("after Cancel:", JSON.stringify(await state()));
} else {
  console.log("Cancel NOT present — done already?", JSON.stringify(await state()));
  const another = page.locator('button:has-text("Export another")');
  if ((await another.count()) > 0) {
    console.log("Clicking 'Export another'");
    await another.click();
    await sleep(500);
    console.log("after Export another:", JSON.stringify(await state()));
  }
}

// --- Full run with download capture. ---
const dlPromise = page.waitForEvent("download", { timeout: 120000 }).catch(() => null);
const start2 = page.locator('[data-testid="export-start"]');
console.log("start button before full run:", await start2.count());
if ((await start2.count()) === 1) {
  await start2.evaluate((el) => el.click());
  try {
    await page.locator('[data-testid="export-done"]').waitFor({ timeout: 120000 });
    console.log("FULL RUN DONE:", JSON.stringify(await state()));
    console.log("done text:", (await page.locator('[data-testid="export-done"]').innerText()).slice(0, 400));
  } catch {
    console.log("FULL RUN did not reach done:", JSON.stringify(await state()));
  }
  const dl = await dlPromise;
  if (dl) {
    const file = `${DL}/${dl.suggestedFilename()}`;
    await dl.saveAs(file);
    console.log("downloaded:", file, "exists:", existsSync(file));
    try {
      const out = execFileSync("ffprobe", ["-v", "quiet", "-show_streams", "-of", "json", file], { encoding: "utf8" });
      const streams = JSON.parse(out).streams.map((s) => `${s.codec_type}:${s.codec_name}`);
      console.log("streams:", streams.join(", "));
    } catch (e) { console.log("ffprobe failed:", String(e).slice(0, 200)); }
  } else {
    console.log("NO download event for the full run");
  }
} else {
  console.log("SKIP full run: no start button");
}
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
