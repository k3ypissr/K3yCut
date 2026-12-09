/* Step 6 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step6.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 6 "Done when": importing a real generated test
 * video (ffmpeg testsrc + sine, VP9/WebM — this headless Chromium
 * build cannot decode H.264, so MP4 is verified on desktop browsers
 * instead; see the note in WEB_TEST.md) shows correct metadata — plus the
 * picker import, drag-and-drop import, grid/list views, undo/redo of
 * an import, and the offline badge + Relink after a reload (imported
 * files are session-only; a saved .k3y keeps metadata, not bytes).
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const TEST_VIDEO = "/tmp/k3ycut-step6/k3ycut-step6-test.webm"; // 5 s, 1280x720, VP9
const DRAG_VIDEO = "/tmp/k3ycut-step6/k3ycut-step6-drag.webm"; // 3 s, 640x360, VP9

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// Tiny CORS-enabled static server so the page can fetch the drag-drop
// file and build a real File for a native drop event.
const fileServer = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  try {
    const data = await readFile(req.url === "/drag.webm" ? DRAG_VIDEO : TEST_VIDEO);
    res.setHeader("Content-Type", "video/webm");
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((resolve) => fileServer.listen(8899, "127.0.0.1", resolve));

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const assetByName = (project, name) => project.assets.find((a) => a.sourcePath === name);

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  // --- 1. Seed state: 6 samples, no Offline ------------------------------
  check("6 sample items labelled Sample", (await page.locator('[data-testid="media-list"] >> text=Sample').count()) === 6);
  check("No Offline badge on first load", (await page.locator('[data-testid="media-list"] >> text=Offline').count()) === 0);

  // --- 2. File menu: Import Media… enabled -------------------------------
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.waitForTimeout(200);
  const importEnabled = await page.getByRole("menuitem", { name: "Import Media…", exact: true }).isEnabled();
  check("File menu: Import Media… enabled", importEnabled);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  // --- 3. Picker import of the real test video ----------------------------
  await page.locator('[data-testid="import-input"]').setInputFiles(TEST_VIDEO);
  await page.waitForTimeout(1500);
  const toast = await page.locator('[role="status"]').textContent();
  check("Import toast names the file", (toast ?? "").includes("Imported k3ycut-step6-test.webm"), toast ?? "");

  const project = await getProject();
  const asset = assetByName(project, "k3ycut-step6-test.webm");
  check("Imported asset exists in the store", asset !== undefined);
  check(
    "Duration is 5 s (integer µs)",
    asset !== undefined && asset.durationUs >= 4_900_000 && asset.durationUs <= 5_100_000,
    `durationUs=${asset?.durationUs}`,
  );
  check(
    "Resolution is 1280×720",
    asset?.width === 1280 && asset?.height === 720,
    `${asset?.width}×${asset?.height}`,
  );
  check("Media type is video, codec guess VP9, not a sample",
    asset?.mediaType === "video" && asset?.codec === "VP9" && asset?.isSample === false,
    `type=${asset?.mediaType} codec=${asset?.codec}`);
  check("Imported asset is online in-session (file held)",
    asset !== undefined && asset.offline === false);

  // --- 4. Project panel shows it with duration + resolution --------------
  const item = page.locator('[data-testid="media-item"][data-asset-name="k3ycut-step6-test.webm"]');
  check("Project panel shows the imported item", (await item.count()) === 1);
  const itemText = (await item.first().textContent()) ?? "";
  check("Grid thumb shows 00:05 duration badge", itemText.includes("00:05"), itemText);
  check("Grid thumb shows 1280×720 resolution badge", itemText.includes("1280×720"), itemText);
  check("Imported item has no Offline badge", (await page.locator('li:has([data-asset-name="k3ycut-step6-test.webm"]) >> text=Offline').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/step6-imported-1280x800.png` });

  // --- 5. List view shows the metadata line ------------------------------
  await page.getByLabel("List view").click();
  await page.waitForTimeout(300);
  const listText = (await page.locator('[data-testid="media-list"]').textContent()) ?? "";
  check("List view shows 1280×720 · VP9", listText.includes("1280×720 · VP9"), listText.slice(0, 200));
  await page.getByLabel("Grid view").click();
  await page.waitForTimeout(200);

  // --- 6. Drag-and-drop import (second video, via a native drop) ---------
  await page.evaluate(async () => {
    const blob = await (await fetch("http://127.0.0.1:8899/drag.webm")).blob();
    const file = new File([blob], "k3ycut-step6-drag.webm", { type: "video/webm" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const zone = document.querySelector('[data-testid="media-dropzone"]');
    zone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForTimeout(1500);
  const dragToast = await page.locator('[role="status"]').textContent();
  check("Drag-drop toast names the file", (dragToast ?? "").includes("Imported k3ycut-step6-drag.webm"), dragToast ?? "");
  const afterDrop = await getProject();
  const dragAsset = assetByName(afterDrop, "k3ycut-step6-drag.webm");
  check(
    "Drag-dropped asset: 3 s, 640×360",
    dragAsset !== undefined &&
      dragAsset.durationUs >= 2_900_000 && dragAsset.durationUs <= 3_100_000 &&
      dragAsset.width === 640 && dragAsset.height === 360,
    `durationUs=${dragAsset?.durationUs} ${dragAsset?.width}×${dragAsset?.height}`,
  );

  // --- 7. Undo / redo of an import -----------------------------------------
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(300);
  const afterUndo = await getProject();
  check("Ctrl+Z removes the drag-dropped import",
    assetByName(afterUndo, "k3ycut-step6-drag.webm") === undefined &&
    assetByName(afterUndo, "k3ycut-step6-test.webm") !== undefined);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(300);
  const afterRedo = await getProject();
  check("Ctrl+Shift+Z brings the import back",
    assetByName(afterRedo, "k3ycut-step6-drag.webm") !== undefined);

  // --- 8. 1920x1080 screenshot --------------------------------------------
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/step6-imported-1920x1080.png` });

  // --- 9. Reload: imports go Offline (session-only), Relink restores -----
  // The import left the project dirty, so the Step 5 autosave offers
  // recovery on reload — recover it, then check the offline state.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const recoveryDialog = page.locator('[role="dialog"][aria-label="Recover autosave"]');
  check("Recovery prompt appears after reload with unsaved import",
    (await recoveryDialog.count()) === 1);
  await page.locator('button:has-text("Recover autosave")').click();
  await page.waitForTimeout(400);
  const reloaded = await getProject();
  const reloadedAsset = assetByName(reloaded, "k3ycut-step6-test.webm");
  check("Imported asset metadata survives reload (store/autosave)",
    reloadedAsset !== undefined && reloadedAsset.durationUs === asset?.durationUs,
    `durationUs=${reloadedAsset?.durationUs}`);
  check("Imported item shows Offline after reload",
    (await page.locator('li:has([data-asset-name="k3ycut-step6-test.webm"]) >> text=Offline').count()) === 1);
  check("Relink button is offered",
    (await page.getByLabel("Relink k3ycut-step6-test.webm").count()) === 1);
  await page.screenshot({ path: `${SHOTS}/step6-offline-1920x1080.png` });

  await page.getByLabel("Relink k3ycut-step6-test.webm").click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="relink-input"]').setInputFiles(TEST_VIDEO);
  await page.waitForTimeout(1500);
  const relinkToast = await page.locator('[role="status"]').textContent();
  check("Relink toast names the file", (relinkToast ?? "").includes("Relinked k3ycut-step6-test.webm"), relinkToast ?? "");
  check("Offline badge clears after relink",
    (await page.locator('li:has([data-asset-name="k3ycut-step6-test.webm"]) >> text=Offline').count()) === 0);

  // --- 10. Unsupported file is skipped, not fatal --------------------------
  await page.locator('[data-testid="import-input"]').setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.waitForTimeout(1200);
  const skipToast = await page.locator('[role="status"]').textContent();
  check("Unsupported file is skipped with a reason",
    (skipToast ?? "").includes("Skipped notes.txt"), skipToast ?? "");
  const finalProject = await getProject();
  check("Skipped file adds no asset", assetByName(finalProject, "notes.txt") === undefined);

  check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  fileServer.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
