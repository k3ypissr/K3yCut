/* Step 5 Playwright verification (not part of the app bundle).
 * Run:  npm run build && npm run preview -- --port 4173  (in one shell)
 *       node scripts/verify-step5.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks the Step 5 "Done when": edit, save, close, reopen gives an
 * identical project — plus the crash-recovery prompt.
 */
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
const SAVE_PATH = "/tmp/k3ycut-step5-save.k3y";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

// --- 1. Shell screenshot + File menu --------------------------------------
await page.screenshot({ path: `${SHOTS}/step5-shell-1280x800.png` });
await page.getByRole("menuitem", { name: "File", exact: true }).click();
await page.waitForTimeout(200);
const saveEnabled = await page.getByRole("menuitem", { name: "Save", exact: true }).isEnabled();
const openEnabled = await page.getByRole("menuitem", { name: "Open Project…", exact: true }).isEnabled();
const saveAsEnabled = await page.getByRole("menuitem", { name: "Save As…", exact: true }).isEnabled();
check("File menu: Save / Open / Save As enabled", saveEnabled && openEnabled && saveAsEnabled);
await page.screenshot({ path: `${SHOTS}/step5-file-menu-1280x800.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(150);

// --- 2. Edit: drag Interview A right --------------------------------------
const canvas = page.locator('[data-testid="timeline-canvas"]');
const box = await canvas.boundingBox();
if (!box) throw new Error("no canvas box");
// V1 row y 108..156; Interview A spans 1.2s..16.8s at 16px/s -> x 19..269.
const clipX = box.x + 120;
const clipY = box.y + 132;

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const clipPos = (project, id) => {
  for (const t of project.tracks) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return { track: t.id, startUs: c.timelineStartUs, durationUs: c.timelineDurationUs };
  }
  return null;
};
const clipCount = (project) =>
  project.tracks.reduce((n, t) => n + t.clips.length, 0);

const before = await getProject();
await page.mouse.click(clipX, clipY);
await page.waitForTimeout(200);
await page.mouse.move(clipX, clipY);
await page.mouse.down();
await page.mouse.move(clipX + 96, clipY, { steps: 12 }); // ~6s right at 16px/s
await page.mouse.up();
await page.waitForTimeout(300);
const afterMove = await getProject();
const moved = clipPos(afterMove, "clip-v1-1");
const movedOk = moved && moved.startUs > clipPos(before, "clip-v1-1").startUs;
check("Drag moves Interview A in the store", !!movedOk, `start=${moved?.startUs}`);
check("Title shows dirty * after edit", (await page.locator("text=Untitled Project*").count()) === 1);

// --- 3. Ctrl+S downloads a .k3y --------------------------------------------
const downloadPromise = page.waitForEvent("download", { timeout: 10000 });
await page.keyboard.press("Control+s");
const download = await downloadPromise;
await download.saveAs(SAVE_PATH);
await page.waitForTimeout(300);
const savedText = readFileSync(SAVE_PATH, "utf-8");
const saved = JSON.parse(savedText);
check("Downloaded .k3y is valid JSON with schemaVersion 1", saved.schemaVersion === 1);
check(
  "Saved file matches the live project (clip positions)",
  clipPos(saved, "clip-v1-1")?.startUs === moved?.startUs &&
    clipCount(saved) === clipCount(afterMove),
  `saved start=${clipPos(saved, "clip-v1-1")?.startUs} live=${moved?.startUs}`,
);
check("Title * cleared after save", (await page.locator("text=Untitled Project*").count()) === 0);
const toast = await page.locator('[role="status"]').textContent();
check("Save toast names the file", (toast ?? "").includes("Saved Untitled Project.k3y"), toast ?? "");

// --- 4. Reload (no recovery prompt: project was saved) --------------------
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
check(
  "No recovery prompt after a clean save + reload",
  (await page.locator('[role="dialog"][aria-label="Recover autosave"]').count()) === 0,
);

// --- 5. Open the saved file: identical project ----------------------------
await page.locator('[data-testid="open-project-input"]').setInputFiles(SAVE_PATH);
await page.waitForTimeout(500);
const openedToast = await page.locator('[role="status"]').textContent();
check("Open toast names the file", (openedToast ?? "").includes("Opened k3ycut-step5-save.k3y"), openedToast ?? "");
const reopened = await getProject();
const identity =
  clipCount(reopened) === clipCount(saved) &&
  ["clip-v1-1", "clip-v1-2", "clip-v1-3", "clip-v2-1", "clip-t1-1", "clip-a1-1"].every(
    (id) =>
      clipPos(reopened, id)?.startUs === clipPos(saved, id)?.startUs &&
      clipPos(reopened, id)?.durationUs === clipPos(saved, id)?.durationUs,
  );
check("Save/reopen identity: clip count + positions identical", identity,
  `clips=${clipCount(reopened)} vs ${clipCount(saved)}`);
check("Reopened project is clean (no *)", (await page.locator("text=Untitled Project*").count()) === 0);

// --- 6. Edit again, reload: crash-recovery prompt --------------------------
const beforeCrash = await getProject();
const droneX = box.x + 614; // Drone sunset middle (32.4s..44.4s at 16px/s)
await page.mouse.click(droneX, clipY);
await page.waitForTimeout(150);
await page.mouse.move(droneX, clipY);
await page.mouse.down();
await page.mouse.move(droneX - 48, clipY, { steps: 8 }); // ~3s left
await page.mouse.up();
await page.waitForTimeout(300);
const afterCrashEdit = await getProject();
const droneMoved = clipPos(afterCrashEdit, "clip-v1-3");
check("Second edit moves Drone sunset", (droneMoved?.startUs ?? 0) < (clipPos(beforeCrash, "clip-v1-3")?.startUs ?? 0),
  `start=${droneMoved?.startUs} was ${clipPos(beforeCrash, "clip-v1-3")?.startUs}`);

await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
const dialog = page.locator('[role="dialog"][aria-label="Recover autosave"]');
check("Recovery prompt appears after reload with unsaved edits", (await dialog.count()) === 1);
await page.screenshot({ path: `${SHOTS}/step5-recovery-1280x800.png` });

// --- 7. Recover: the autosaved project loads, dirty ------------------------
await page.locator('button:has-text("Recover autosave")').click();
await page.waitForTimeout(400);
check("Recovery dialog closes", (await dialog.count()) === 0);
const recovered = await getProject();
check("Recovered project has the edited clip position",
  clipPos(recovered, "clip-v1-3")?.startUs === droneMoved?.startUs,
  `start=${clipPos(recovered, "clip-v1-3")?.startUs} expected ${droneMoved?.startUs}`);
check("Recovered project is dirty (not saved yet)",
  (await page.locator("text=Untitled Project*").count()) === 1);

// --- 8. Discard path: edit, reload, discard -> seed project ---------------
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
check("Recovery prompt appears again (still unsaved)", (await dialog.count()) === 1);
await page.locator('button:has-text("Discard autosave")').click();
await page.waitForTimeout(400);
check("Discard closes the dialog", (await dialog.count()) === 0);
const afterDiscard = await getProject();
check("Discard keeps the seed project (Drone sunset back at 32.4s)",
  clipPos(afterDiscard, "clip-v1-3")?.startUs === 32_400_000,
  `start=${clipPos(afterDiscard, "clip-v1-3")?.startUs}`);
check("No * after discard (seed is the saved baseline)",
  (await page.locator("text=Untitled Project*").count()) === 0);

// --- 9. Bad file is rejected ------------------------------------------------
const badPath = "/tmp/k3ycut-step5-bad.k3y";
writeFileSync(badPath, JSON.stringify({ schemaVersion: 99 }));
await page.locator('[data-testid="open-project-input"]').setInputFiles(badPath);
await page.waitForTimeout(500);
const badToast = await page.locator('[role="status"]').textContent();
check("Bad .k3y rejected with an error toast",
  (badToast ?? "").includes("Could not open") && (badToast ?? "").includes("schema"),
  badToast ?? "");
const stillSeed = await getProject();
check("Bad file leaves the project untouched",
  clipPos(stillSeed, "clip-v1-3")?.startUs === 32_400_000);

check("Zero console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
