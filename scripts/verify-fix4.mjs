/* Fix-round-4 Playwright verification (not part of the app bundle).
 * Run:  npm run build && node scripts/verify-fix4.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * Part A — helper text bars removed: the per-tab description line
 * under the Project panel tab row is gone for every tab, the Media
 * bottom paragraph is gone (the dropzone grows into the freed
 * space), the Filters bottom paragraph is gone, and the Inspector
 * workspace notes are gone. Tab row, sections and short empty
 * states stay; tabs still switch; selecting a clip still shows its
 * Inspector sections.
 * Part B — clip animation presets: 16 CapCut-style presets in the
 * Effects tab Animation section, each writing real keyframes via
 * one undoable command. Applying Zoom In changes the preview
 * pixels mid-animation, the keyframes show as editable in the
 * Inspector Animation section, toggling off removes them, and the
 * presets also work on a text clip (Fade In writes opacity
 * keyframes on the Title card).
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
/** Pre-fix heights measured by scripts/fix4-probe-before.mjs. */
let BEFORE = {
  mediaBottomParagraph: 179,
  mediaDropzone: 369,
  transitionsIntro: 97,
  effectsIntro: 44,
  filtersBottom: 78,
  inspectorEffectsNote: 71,
  inspectorCaptionsNote: 71,
};
try {
  BEFORE = JSON.parse(readFileSync("/tmp/fix4-before.json", "utf8"));
} catch {
  // Fall back to the recorded numbers.
}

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
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  colorScheme: "light",
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

function meanAbsDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return n === 0 ? 0 : sum / n;
}

async function programPixels() {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="program-canvas"]');
    if (canvas === null) return null;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return null;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const out = [];
    for (let i = 0; i < data.length; i += 8 * 4) {
      out.push(data[i], data[i + 1], data[i + 2]);
    }
    return out;
  });
}

async function seekToSeconds(seconds) {
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  const box = await canvas.boundingBox();
  if (box === null) return false;
  await page.mouse.click(box.x + seconds * 16, box.y + 12);
  await page.waitForTimeout(400);
  return true;
}

async function selectTimelineClip(xSeconds, laneCenterY) {
  const canvas = page.locator('[data-testid="timeline-canvas"]');
  const box = await canvas.boundingBox();
  if (box === null) return false;
  await page.mouse.click(box.x + xSeconds * 16, box.y + laneCenterY);
  await page.waitForTimeout(400);
  return true;
}

/** True when no element in the page contains the given text. */
async function textAbsent(needle) {
  return page.evaluate((n) => {
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length === 0 && el.textContent.includes(n)) return false;
    }
    return true;
  }, needle);
}

try {
  await waitForPreview(4173);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("canvas[data-testid='timeline-canvas']").waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // --- A1. Media tab: bottom paragraph gone, grid grew --------------
  // The dropzone is flex-1, so its height is set by the panel
  // layout (369px before and after); the space the paragraph took
  // goes to the media grid inside it. Before, the grid was
  // 369 - 16 (p-2) - 12 (mt-3) - 179 (paragraph) = ~162px tall.
  const mediaSizes = await page.evaluate(() => {
    const dz = document.querySelector("[data-testid='media-dropzone']");
    const list = document.querySelector("[data-testid='media-list']");
    return {
      dropzone: dz === null ? -1 : Math.round(dz.getBoundingClientRect().height),
      mediaList: list === null ? -1 : Math.round(list.getBoundingClientRect().height),
    };
  });
  const beforeGridH = BEFORE.mediaDropzone - 16 - 12 - BEFORE.mediaBottomParagraph;
  check(
    `Media grid grew into the removed paragraph's space (~${beforeGridH}px -> ${mediaSizes.mediaList}px)`,
    mediaSizes.mediaList >= beforeGridH + 150,
    `gained ${mediaSizes.mediaList - beforeGridH}px (paragraph was ${BEFORE.mediaBottomParagraph}px)`,
  );
  check(
    "Media bottom helper paragraph is gone",
    await textAbsent("6 sample items below"),
    "no '6 sample items' text in the DOM",
  );
  check(
    "Media dropzone keeps the import hint as a tooltip (zero vertical space)",
    (await page.evaluate(() => {
      const el = document.querySelector("[data-testid='media-dropzone']");
      return el === null ? "" : (el.getAttribute("title") ?? "");
    })).includes("Ctrl+I"),
  );
  await page.screenshot({ path: `${SHOTS}/fix4-no-helper-bars-1280x800.png` });

  // --- A2. No per-tab description lines anywhere --------------------
  for (const tab of ["Transitions", "Effects", "Filters/LUTs", "Audio", "Text", "Stickers"]) {
    await page.getByRole("tab", { name: `${tab} tab` }).click();
    await page.waitForTimeout(300);
    check(
      `${tab} tab is selectable (tab row navigation still works)`,
      (await page.getByRole("tab", { name: `${tab} tab` }).getAttribute("aria-selected")) === "true",
    );
  }
  check("Transitions intro paragraph is gone", await textAbsent("A transition blends the end of one clip"));
  check("Effects intro paragraph is gone", await textAbsent("Pick a clip on the timeline, then tap an effect"));
  check("Filters bottom paragraph is gone", await textAbsent("LUTs are stored in the project file"));
  check(
    "tab buttons still carry the explanations as hover tooltips",
    (await page.getByRole("tab", { name: "Transitions tab" }).getAttribute("title"))?.includes("A transition blends") === true,
  );

  // --- A3. Inspector workspace notes gone, sections stay ------------
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  check("Inspector Effects workspace note is gone", await textAbsent("Effects workspace — the Animation section"));
  check(
    "Inspector Animation section still exists (its button is present)",
    (await page.getByRole("button", { name: "Animation" }).count()) >= 1,
  );
  await page.getByRole("tab", { name: "Captions workspace" }).click();
  await page.waitForTimeout(400);
  check("Inspector Captions workspace note is gone", await textAbsent("Captions workspace — auto-captions live"));
  check(
    "Inspector Captions section still exists",
    (await page.getByRole("button", { name: "Captions" }).count()) >= 1,
  );
  // Switching to the Captions workspace opens the Captions & AI side
  // panel by design (Step 11); close it so later screenshots show
  // the Inspector instead of the panel.
  await page.getByLabel("Close captions panel").click();
  await page.waitForTimeout(300);
  check(
    "Captions & AI panel closes again",
    (await page.getByLabel("Close captions panel").count()) === 0,
  );
  await page.getByRole("tab", { name: "Edit workspace" }).click();
  await page.waitForTimeout(300);

  // --- B1. Animation preset list ------------------------------------
  // The Animation section only renders with a clip selected, so
  // select "Interview A" first (V1, clip 1.2–16.8 s).
  await selectTimelineClip(6, 132);
  await page.getByRole("tab", { name: "Effects tab" }).click();
  await page.waitForTimeout(300);
  const presetCount = await page.locator('[data-testid^="animation-preset-"]').count();
  check("Effects tab Animation section lists 16 presets", presetCount === 16, `${presetCount} tiles`);
  const durationOptions = await page.getByLabel("Animation duration").locator("option").allTextContents();
  check(
    "Motion duration control offers 0.5 / 1 / 2 s",
    durationOptions.join("|") === "0.5 s|1 s|2 s",
    durationOptions.join(", "),
  );
  await page.screenshot({ path: `${SHOTS}/fix4-animation-presets-1280x800.png` });
  // Scroll the Motion row into view so the Animation heading and
  // the duration control are visible in the preset screenshot,
  // then retake it.
  await page.getByLabel("Animation duration").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/fix4-animation-presets-1280x800.png` });

  // --- B2. Zoom In on Interview A: pixels change mid-animation -------
  // Seek to 1.6 s — inside the 1 s entrance (clip-local 0.4 s,
  // scale ~86%).
  check(
    "clicking a timeline clip selects it (Zoom In tile enabled)",
    await page.getByTestId("animation-preset-zoom-in").isEnabled(),
  );
  await seekToSeconds(1.6);
  await selectTimelineClip(1.6, 132);
  const beforeAnim = await programPixels();
  const beforeAnimAgain = await programPixels();
  check(
    "preview is deterministic at a fixed playhead (baseline stable)",
    beforeAnim !== null && beforeAnimAgain !== null && meanAbsDiff(beforeAnim, beforeAnimAgain) < 0.5,
    beforeAnim === null ? "no canvas" : `MAD=${meanAbsDiff(beforeAnim, beforeAnimAgain).toFixed(3)}`,
  );
  await page.getByTestId("animation-preset-zoom-in").click();
  await page.waitForTimeout(600);
  check(
    "Zoom In tile is active after clicking it",
    (await page.getByTestId("animation-preset-zoom-in").getAttribute("aria-pressed")) === "true",
  );
  const afterAnim = await programPixels();
  const animMad =
    beforeAnim !== null && afterAnim !== null ? meanAbsDiff(beforeAnim, afterAnim) : -1;
  check(
    "applying Zoom In visibly changes the preview pixels mid-animation",
    animMad > 2,
    `MAD=${animMad.toFixed(2)}`,
  );
  await page.screenshot({ path: `${SHOTS}/fix4-animation-applied-1280x800.png` });

  // --- B3. Keyframes show as editable in the Inspector ---------------
  await page.getByRole("tab", { name: "Effects workspace" }).click();
  await page.waitForTimeout(400);
  const animationSection = page.getByRole("button", { name: "Animation" });
  // The section may start collapsed in this workspace — expand it.
  const expanded = await page.evaluate(() => {
    const section = document.getElementById("inspector-animation");
    return section !== null && section.querySelector("select") !== null;
  });
  if (!expanded) {
    await animationSection.first().click();
    await page.waitForTimeout(300);
  }
  await page.getByLabel("Animated property").selectOption("transform.scale");
  await page.waitForTimeout(300);
  check(
    "Zoom In wrote 2 editable Scale keyframes (Inspector Animation section)",
    (await page.getByText("2 keyframes.", { exact: true }).count()) >= 1,
  );
  const scaleRows = await page.evaluate(() => {
    const section = document.getElementById("inspector-animation");
    if (section === null) return [];
    return [...section.querySelectorAll("button[title^='Seek to this keyframe']")].map((b) =>
      b.textContent.trim(),
    );
  });
  check(
    "Scale keyframes sit at 0.00s and 1.00s (the 1 s duration)",
    scaleRows.includes("0.00s") && scaleRows.includes("1.00s"),
    scaleRows.join(", "),
  );

  // --- B4. Toggle off removes the preset ------------------------------
  await page.getByTestId("animation-preset-zoom-in").click();
  await page.waitForTimeout(600);
  check(
    "clicking the active Zoom In tile again removes it",
    (await page.getByTestId("animation-preset-zoom-in").getAttribute("aria-pressed")) === "false",
  );
  const afterToggleOff = await programPixels();
  const offMad =
    beforeAnim !== null && afterToggleOff !== null
      ? meanAbsDiff(beforeAnim, afterToggleOff)
      : -1;
  check(
    "preview returns to the un-animated frame after toggle-off",
    offMad < 0.5,
    `MAD=${offMad.toFixed(3)}`,
  );

  // --- B5. Duration control: 2 s slide on the same clip ---------------
  await page.getByLabel("Animation duration").selectOption("2");
  await page.waitForTimeout(200);
  await page.getByTestId("animation-preset-slide-left").click();
  await page.waitForTimeout(600);
  check(
    "Slide In Left is active at 2 s",
    (await page.getByTestId("animation-preset-slide-left").getAttribute("aria-pressed")) === "true",
  );
  await page.getByLabel("Animated property").selectOption("transform.x");
  await page.waitForTimeout(300);
  const xRows = await page.evaluate(() => {
    const section = document.getElementById("inspector-animation");
    if (section === null) return [];
    return [...section.querySelectorAll("button[title^='Seek to this keyframe']")].map((b) =>
      b.textContent.trim(),
    );
  });
  check(
    "2 s slide wrote Position X keyframes at 0.00s and 2.00s",
    xRows.includes("0.00s") && xRows.includes("2.00s"),
    xRows.join(", "),
  );
  // Clean up: toggle the slide off again.
  await page.getByTestId("animation-preset-slide-left").click();
  await page.waitForTimeout(400);

  // --- B6. Text clip: Fade In writes opacity keyframes -----------------
  // Title card on T1 (10.8–24 s; T1 lane centre y = 24 + 18 = 42).
  await selectTimelineClip(12, 42);
  await page.waitForTimeout(400);
  await page.getByTestId("animation-preset-fade-in").click();
  await page.waitForTimeout(600);
  check(
    "Fade In applies to the Title card text clip",
    (await page.getByTestId("animation-preset-fade-in").getAttribute("aria-pressed")) === "true",
  );
  await page.getByLabel("Animated property").selectOption("opacity");
  await page.waitForTimeout(300);
  check(
    "Fade In wrote 2 editable Opacity keyframes on the text clip",
    (await page.getByText("2 keyframes.", { exact: true }).count()) >= 1,
  );

  await page.screenshot({ path: `${SHOTS}/fix4-project-panel-1280x800.png` });

  // --- Errors -----------------------------------------------------------
  check("no page errors or console errors during the run", errors.length === 0, errors.join(" | ").slice(0, 300));
} catch (error) {
  console.error("VERIFY ERROR", error);
  results.push({ name: "script completed", ok: false, detail: String(error) });
} finally {
  await browser.close();
  try {
    process.kill(-preview.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
}
