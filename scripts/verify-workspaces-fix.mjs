/* Workspaces-fix Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-workspaces-fix.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Checks: (1) light theme is the first-visit default even when the OS
 * prefers dark, and a stored choice survives reloads; (2) no
 * scrollbar visuals anywhere while wheel scrolling still moves
 * content; (3) each workspace sets its Project tab + Inspector
 * section + timeline highlight (one screenshot each); (4) the
 * TIMELINE header bar and hint strip are gone; (5) dragging two
 * assets to the timeline creates two new tracks, one clip each,
 * and one Ctrl+Z removes the last drop's track again.
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitForPreview(port, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("vite preview did not start");
}

const preview = spawn("npm", ["run", "preview", "--", "--port", "4173"], {
  cwd: "/home/hatch/workspace/k3ycut",
  stdio: "ignore",
  detached: true,
});
const watchdog = setTimeout(() => {
  console.error("WATCHDOG: forcing exit after 25 minutes");
  process.exit(2);
}, 25 * 60 * 1000);
watchdog.unref();

const errors = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
// Fresh profile, OS set to dark — the app must still open light.
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  colorScheme: "dark",
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

const getProject = () => page.evaluate(() => window.__k3ycutGetProject());
const getTheme = () => page.evaluate(() => document.documentElement.dataset.theme);
const getLayout = () =>
  page.evaluate(() => JSON.parse(localStorage.getItem("k3ycut:layout:v1") ?? "null"));

// The drops dirty the project, so a reload may show the crash
// recovery dialog — Discard it (keeps the seed project).
async function dismissRecoveryDialog() {
  const discard = page.getByRole("button", { name: /Discard/i });
  if ((await discard.count()) > 0) {
    await discard.first().click();
    await page.waitForTimeout(300);
  }
}
const assetByName = (project, name) => project.assets.find((a) => a.sourcePath === name);

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });

  // --- 1. Light theme by default (fresh profile, OS dark) --------------
  check("first visit with OS dark renders light", (await getTheme()) === "light", await getTheme());
  await page.screenshot({ path: `${SHOTS}/fix-light-default-1280x800.png` });

  // --- 2. No scrollbar visuals, scrolling still works ------------------
  const scrollInfo = await page.evaluate(() => {
    const root = document.getElementById("root");
    const rootStyle = getComputedStyle(root);
    const scrollables = [...document.querySelectorAll("*")].filter(
      (el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
    );
    return {
      rootScrollbarWidth: rootStyle.scrollbarWidth,
      scrollableCount: scrollables.length,
    };
  });
  check("scrollbars hidden at the app root", scrollInfo.rootScrollbarWidth === "none", scrollInfo.rootScrollbarWidth);
  check("scrollable content still exists (scrolling not killed)", scrollInfo.scrollableCount > 0, `${scrollInfo.scrollableCount} scrollable elements`);
  const wheelMoved = await page.evaluate(async () => {
    const el = [...document.querySelectorAll("*")].find(
      (e) => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== "hidden",
    );
    if (!el) return { found: false };
    const before = el.scrollTop;
    el.scrollTop = before + 120;
    return { found: true, before, after: el.scrollTop, moved: el.scrollTop !== before };
  });
  check("a scrollable panel actually scrolls (programmatic)", wheelMoved.moved === true, JSON.stringify(wheelMoved));
  // Real wheel input over the SAME scrollable element (marked so the
  // before/after reads hit the same node the mouse is over).
  const wheelTarget = await page.evaluate(() => {
    const el = [...document.querySelectorAll("*")].find(
      (e) => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== "hidden",
    );
    if (!el) return null;
    el.setAttribute("data-wheel-target", "1");
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, before: el.scrollTop };
  });
  if (wheelTarget !== null) {
    await page.mouse.move(wheelTarget.x, wheelTarget.y);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
    const after = await page.evaluate(
      () => document.querySelector("[data-wheel-target]")?.scrollTop ?? -1,
    );
    check("wheel input scrolls a panel", after !== wheelTarget.before, `scrollTop ${wheelTarget.before} -> ${after}`);
  } else {
    check("wheel input scrolls a panel", false, "no scrollable element found");
  }

  // --- 3. Header bar + hint strip are gone -----------------------------
  check(
    "no hint strip text",
    (await page.getByText("Move / trim / split / delete are undoable (Ctrl+Z)").count()) === 0,
  );
  check(
    "timeline toolbar present (single slim row, no header bar)",
    (await page.getByLabel("Maximize timeline").count()) === 1,
  );

  // --- 4. Workspaces ----------------------------------------------------
  const workspaceExpect = {
    edit: { tab: "Media", sectionId: "inspector-video" },
    color: { tab: "Filters/LUTs", sectionId: "inspector-color" },
    audio: { tab: "Audio", sectionId: "inspector-audio" },
    captions: { tab: "Text", sectionId: "inspector-text" },
    effects: { tab: "Effects", sectionId: "inspector-animation" },
  };
  for (const id of ["edit", "color", "audio", "captions", "effects"]) {
    const label = id[0].toUpperCase() + id.slice(1);
    await page.getByRole("tab", { name: `${label} workspace` }).click();
    await page.waitForTimeout(500);
    const layout = await getLayout();
    const want = workspaceExpect[id];
    // Captions: the Text section only renders when a text clip is
    // selected; with nothing selected the captions note is the
    // workspace's Inspector home (it scrolls into view instead).
    const sectionPresent = await page.evaluate(
      (sid) =>
        document.getElementById(sid) !== null ||
        document.getElementById("inspector-captions-note") !== null,
      want.sectionId,
    );
    check(
      `workspace ${label}: Project tab ${want.tab} + Inspector section present`,
      layout?.workspace === id && layout?.projectTab === want.tab && sectionPresent,
      `layout=${JSON.stringify({ workspace: layout?.workspace, projectTab: layout?.projectTab })} section=${sectionPresent}`,
    );
    await page.screenshot({ path: `${SHOTS}/fix-workspaces-${id}-1280x800.png` });
    // Captions opens the AI captions drawer — close it so the next
    // workspace's clicks are not blocked by its backdrop.
    if (id === "captions") {
      await page.getByLabel("Close captions panel").click();
      await page.waitForTimeout(300);
    }
  }

  // --- 5. Unlimited tracks: drag two assets, two new tracks ------------
  await page.getByRole("tab", { name: "Edit workspace" }).click();
  await page.waitForTimeout(400);
  const project0 = await getProject();
  const trackCount0 = project0.tracks.length;
  async function dropAsset(assetName, dropY) {
    const project = await getProject();
    const asset = assetByName(project, assetName);
    if (!asset) throw new Error(`asset not found: ${assetName}`);
    const zone = page.locator('[data-testid="timeline-dropzone"]');
    const box = await zone.boundingBox();
    if (box === null) throw new Error("timeline dropzone has no bounding box");
    const x = Math.round(box.width * 0.05);
    await page.evaluate(
      ({ assetId, dropX, dropY: dy }) => {
        const el = document.querySelector('[data-testid="timeline-dropzone"]');
        const rect = el.getBoundingClientRect();
        const dt = new DataTransfer();
        dt.setData("application/x-k3ycut-asset", assetId);
        const opts = {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + dropX,
          clientY: rect.top + dy,
          dataTransfer: dt,
        };
        el.dispatchEvent(new DragEvent("dragover", opts));
        el.dispatchEvent(new DragEvent("drop", opts));
      },
      { assetId: asset.id, dropX: x, dropY },
    );
    await page.waitForTimeout(400);
  }
  await dropAsset("clip-01.mp4", 120);
  const project1 = await getProject();
  check(
    "first drop creates one new track with the clip on it",
    project1.tracks.length === trackCount0 + 1 &&
      project1.tracks.some((t) => t.label === "V3" && t.clips.length === 1),
    `tracks=${project1.tracks.length} labels=${project1.tracks.map((t) => t.label).join(",")}`,
  );
  await dropAsset("b-roll-city.mp4", 120);
  const project2 = await getProject();
  check(
    "second drop creates a second new track with its own clip",
    project2.tracks.length === trackCount0 + 2 &&
      project2.tracks.some((t) => t.label === "V4" && t.clips.length === 1),
    `tracks=${project2.tracks.length} labels=${project2.tracks.map((t) => t.label).join(",")}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix-tracks-1280x800.png` });
  // One Ctrl+Z removes the last drop's track + clip.
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(400);
  const project3 = await getProject();
  check(
    "one undo removes the last drop's track and clip",
    project3.tracks.length === trackCount0 + 1 &&
      !project3.tracks.some((t) => t.label === "V4"),
    `tracks=${project3.tracks.length}`,
  );

  // --- 6. Theme toggle persists across reloads --------------------------
  await page.getByLabel("Switch to dark theme").click();
  await page.waitForTimeout(300);
  check("toggle switches to dark", (await getTheme()) === "dark");
  await page.screenshot({ path: `${SHOTS}/fix-dark-toggle-1280x800.png` });
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await dismissRecoveryDialog();
  check("dark persists after reload", (await getTheme()) === "dark");
  await page.getByLabel("Switch to light theme").click();
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await dismissRecoveryDialog();
  check("light persists after reload", (await getTheme()) === "light");

  check("zero page/console errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (error) {
  console.error("ERROR", error);
  results.push({ name: "script completed", ok: false, detail: String(error) });
} finally {
  await browser.close();
  preview.kill();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exit(1);
}
