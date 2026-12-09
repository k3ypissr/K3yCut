/* Diagnose: why does playback stop after Play with a real clip? */
import { chromium } from "playwright-core";
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR", String(e)));
page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE-ERROR", m.text()); });
page.on("dialog", (d) => void d.accept());
await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await page.waitForTimeout(800);
await page.click('button[role="menuitem"]:has-text("File")');
await page.waitForTimeout(300);
await page.click('[role="menu"] button:has-text("New Project")');
await page.waitForTimeout(500);
await page.setInputFiles('[data-testid="import-input"]', "/tmp/k3ycut-audit/audit-audio.webm");
await page.waitForTimeout(1500);
for (let i = 0; i < 40; i++) {
  const dbg = await page.evaluate(() => window.__k3ycutMediaDebug());
  if (!dbg?.jobs?.some((j) => j.status === "running")) break;
  await page.waitForTimeout(250);
}
const asset = (await page.evaluate(() => window.__k3ycutGetProject())).assets.find((a) => a.sourcePath === "audit-audio.webm");
console.log("asset:", asset?.id);
const zone = page.locator('[data-testid="timeline-dropzone"]');
const zbox = await zone.boundingBox();
await page.evaluate(
  ({ assetId, dropX, dropY }) => {
    const el = document.querySelector('[data-testid="timeline-dropzone"]');
    const rect = el.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.setData("application/x-k3ycut-asset", assetId);
    const opts = { bubbles: true, cancelable: true, clientX: rect.left + dropX, clientY: rect.top + dropY, dataTransfer: dt };
    el.dispatchEvent(new DragEvent("dragover", opts));
    el.dispatchEvent(new DragEvent("drop", opts));
  },
  { assetId: asset.id, dropX: Math.round((zbox?.width ?? 900) * 0.02), dropY: 132 },
);
await page.waitForTimeout(500);
console.log("clips:", JSON.stringify((await page.evaluate(() => window.__k3ycutGetProject())).tracks.flatMap((t) => t.clips).map((c) => ({ start: c.timelineStartUs, dur: c.timelineDurationUs }))));
await page.click('button[aria-label="Play"]');
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(500);
  const pb = await page.evaluate(() => window.__k3ycutPlaybackDebug());
  console.log(`t+${(i + 1) * 0.5}s playing=${pb.playing} playhead=${pb.playheadUs} rate=${pb.rate} clock=${pb.stats.clockKind} audio=${JSON.stringify(pb.audio)} skipped=${JSON.stringify(pb.stats.audioSkipped)}`);
}
await browser.close();
