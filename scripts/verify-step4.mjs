/* Step 4 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step4.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 */
import { chromium } from "playwright-core";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
// Emulate a dark OS theme so the first-visit default is dark (headless
// Chromium otherwise prefers light, and the app honours that).
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

// --- 1. Dark shell screenshot -------------------------------------------
await page.screenshot({ path: `${SHOTS}/step4-shell-dark-1280x800.png` });

// --- 2. Program monitor: no meter strip, preview height ------------------
const meterStrip = await page.locator('[aria-label="Audio meters (mock levels)"]').count();
check("Program monitor has no meter strip", meterStrip === 0, `found ${meterStrip}`);
const previewBox = await page.locator("text=No clip loaded").locator("..").boundingBox();
check("Program preview frame is tall (meter space reclaimed)", (previewBox?.height ?? 0) > 150, `height=${previewBox?.height}`);

// --- 3. Select a clip, drag it, undo, redo -------------------------------
const canvas = page.locator('[data-testid="timeline-canvas"]');
const box = await canvas.boundingBox();
if (!box) throw new Error("no canvas box");
// V1 row: ruler 24 + T1 36 + V2 48 = y 108..156; Interview A spans
// 1.2s..16.8s at 16px/s -> x 19..269. Click its middle.
const clipX = box.x + 120;
const clipY = box.y + 132;
await page.mouse.click(clipX, clipY);
await page.waitForTimeout(200);
const selectedNote = await page.locator("text=Editing “Interview A”").count();
check("Click selects Interview A (Inspector shows it)", selectedNote === 1);

const getClip = async (id) =>
  page.evaluate((clipId) => {
    const project = window.__k3ycutGetProject();
    for (const t of project.tracks) {
      const c = t.clips.find((x) => x.id === clipId);
      if (c) return { startUs: c.timelineStartUs, durationUs: c.timelineDurationUs };
    }
    return null;
  }, id);

const before = await getClip("clip-v1-1");
await page.mouse.move(clipX, clipY);
await page.mouse.down();
await page.mouse.move(clipX + 96, clipY, { steps: 12 }); // ~6s right at 16px/s
await page.mouse.up();
await page.waitForTimeout(300);
const afterMove = await getClip("clip-v1-1");
const moved = afterMove && before && afterMove.startUs > before.startUs;
check("Drag moves the clip in the store", !!moved, `start ${before?.startUs} -> ${afterMove?.startUs}`);
const histAfterMove = await page.evaluate(() => window.__k3ycutGetHistory());
check("Move creates exactly one history entry + dirty", histAfterMove.past === 1 && histAfterMove.dirty === true, JSON.stringify(histAfterMove));
const titleDirty = await page.locator("text=Untitled Project*").count();
check("Title shows dirty * after move", titleDirty === 1);

await page.keyboard.press("Control+z");
await page.waitForTimeout(200);
const afterUndo = await getClip("clip-v1-1");
check("Ctrl+Z returns the clip", afterUndo?.startUs === before?.startUs, `start=${afterUndo?.startUs} expected ${before?.startUs}`);
const titleClean = await page.locator("text=Untitled Project*").count();
check("Title * cleared after undo-all", titleClean === 0);

await page.keyboard.press("Control+Shift+z");
await page.waitForTimeout(200);
const afterRedo = await getClip("clip-v1-1");
check("Ctrl+Shift+Z moves the clip again", afterRedo?.startUs === afterMove?.startUs, `start=${afterRedo?.startUs} expected ${afterMove?.startUs}`);

// --- 4. Split / delete / duplicate via keyboard --------------------------
await page.keyboard.press("Control+b"); // split at playhead (0) — playhead is at 0, no-op expected
await page.waitForTimeout(150);
// Move the playhead onto the clip (ruler click deselects, so re-select
// the clip afterwards), then Ctrl+B.
await page.mouse.click(box.x + 80, box.y + 10);
await page.waitForTimeout(150);
await page.mouse.click(clipX, clipY);
await page.waitForTimeout(150);
await page.keyboard.press("Control+b");
await page.waitForTimeout(200);
const v1Count = await page.evaluate(() => {
  const project = window.__k3ycutGetProject();
  return project.tracks.find((t) => t.id === "V1").clips.length;
});
check("Ctrl+B splits the selected clip", v1Count === 4, `V1 clips=${v1Count}`);
await page.keyboard.press("Control+z");
await page.waitForTimeout(150);
const v1AfterUndo = await page.evaluate(() => {
  const project = window.__k3ycutGetProject();
  return project.tracks.find((t) => t.id === "V1").clips.length;
});
check("Undo removes the split", v1AfterUndo === 3, `V1 clips=${v1AfterUndo}`);

// --- 5. Light theme -------------------------------------------------------
await page.locator('[aria-label="Switch to light theme"]').click();
await page.waitForTimeout(400);
const theme = await page.evaluate(() => document.documentElement.dataset.theme);
const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check("Theme toggle switches to light", theme === "light", `data-theme=${theme}, body bg=${bodyBg}`);
await page.screenshot({ path: `${SHOTS}/step4-shell-light-1280x800.png` });
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
const themeAfterReload = await page.evaluate(() => document.documentElement.dataset.theme);
check("Light theme persists across reload", themeAfterReload === "light", `data-theme=${themeAfterReload}`);
// Back to dark for the remaining checks.
await page.locator('[aria-label="Switch to dark theme"]').click();
await page.waitForTimeout(300);

// --- 6. 1920x1080 dark screenshot + 500-clip FPS --------------------------
await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${SHOTS}/step4-shell-dark-1920x1080.png` });
await page.locator('[aria-label="Toggle 500-clip debug dataset"]').click();
await page.waitForTimeout(400);
await page.keyboard.press(" ");
await page.waitForTimeout(1500);
const fps = await page.evaluate(() => window.__k3ycutFps);
const drawn = await page.evaluate(() => window.__k3ycutLastDrawnClips);
check("500-clip debug mode still plays at ~60fps", (fps ?? 0) >= 55, `fps=${fps}, drawn=${drawn}/500`);
await page.keyboard.press(" ");
await page.screenshot({ path: `${SHOTS}/step4-500clips-1280x800.png` });
await page.locator('[aria-label="Toggle 500-clip debug dataset"]').click();

check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
