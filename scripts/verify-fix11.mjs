/* Fix round 11 verification: export renders the EDITED timeline.
 * Run:  npm run build && npm run preview -- --port 4173  (one shell)
 *       node scripts/verify-fix11.mjs
 * Uses playwright-core with the cached Chromium from ms-playwright.
 *
 * User report: "it exports only the raw main file...not the edited
 * video file." Reproduced with a REAL imported file (not seed/mock
 * clips): an 8 s testsrc2 + tone WebM, razor-split to keep only the
 * middle ~2-5 s (ripple-deleting head and tail), Black & White
 * effect, and a Title text overlay trimmed to 3 s. Before the fix
 * both encoder paths exported the dark "src-real.webm — loading…"
 * placeholder (mean luma ~21, no picture, no text) because export
 * source elements were only awaited to metadata, a seek to the
 * current time never loaded frame data, the mid-range appearance
 * gate required readyState >= 2 before seeking/playing, and an
 * 80 ms drift-correction seek then held readyState at 1 for
 * seconds. Text also drew under the imported V3 track (zIndex tie
 * with T1). After the fix the exported frames must be the edited
 * picture: ~3.25 s, B&W (colorfulness ~0 vs raw ~137), bright
 * (luma > 80, not the placeholder), closer to a B&W render of the
 * source than to the raw source, with audio — on BOTH the
 * WebCodecs (Auto) and MediaRecorder (Software) paths. */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1187/chrome-linux/chrome`;
const BASE = "http://127.0.0.1:4173/";
const DIR = "/tmp/k3ycut-fix11";
const SRC = `${DIR}/src-real.webm`;
const SHOTS = "/home/hatch/workspace/k3ycut/docs/screenshots";
mkdirSync(`${DIR}/downloads`, { recursive: true });
if (!existsSync(SRC)) {
  execFileSync("ffmpeg", ["-y","-v","error","-f","lavfi","-i","testsrc2=size=640x360:rate=30:duration=8","-f","lavfi","-i","sine=frequency=440:duration=8","-c:v","libvpx-vp9","-b:v","800k","-pix_fmt","yuv420p","-c:a","libopus","-shortest",SRC]);
}
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function ffprobe(file) {
  return JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-show_format","-of","json",file], {encoding:"utf8"}));
}
/** 96x54 rgb24 frame at t seconds -> {colorfulness, meanLuma, whiteFrac} */
function frameStats(file, t) {
  const buf = execFileSync("ffmpeg", ["-v","error","-ss",String(t),"-i",file,"-frames:v","1","-vf","scale=96:54","-f","rawvideo","-pix_fmt","rgb24","-"], {maxBuffer: 1<<20});
  let color=0, luma=0, white=0; const n = buf.length/3;
  for (let i=0;i<buf.length;i+=3){ const r=buf[i],g=buf[i+1],b=buf[i+2];
    color += (Math.abs(r-g)+Math.abs(g-b)+Math.abs(r-b))/3;
    const l=(r+g+b)/3; luma+=l; if(l>200) white++; }
  return { bytes: buf.length, colorfulness: +(color/n).toFixed(2), meanLuma: +(luma/n).toFixed(1), whiteFrac: +(white/n).toFixed(3) };
}
function frameMad(fileA, tA, fileB, tB, filterB = "") {
  const get=(f,t,extra="")=>execFileSync("ffmpeg",["-v","error","-ss",String(t),"-i",f,"-frames:v","1","-vf","scale=96:54"+extra,"-f","rawvideo","-pix_fmt","rgb24","-"],{maxBuffer:1<<20});
  const a=get(fileA,tA), b=get(fileB,tB,filterB); const n=Math.min(a.length,b.length);
  let s=0; for(let i=0;i<n;i++) s+=Math.abs(a[i]-b[i]);
  return +(s/n).toFixed(2);
}

const browser = await chromium.launch({ executablePath: CHROME, args:["--no-sandbox","--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport:{width:1280,height:800}, acceptDownloads:true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", e=>errors.push(String(e)));
page.on("console", m=>{ if(m.type()==="error") errors.push(m.text()); });
const getProject = () => page.evaluate(()=>window.__k3ycutGetProject());
const clips = async () => { const p=await getProject(); return p.tracks.flatMap(t=>t.clips.map(c=>({track:t.id,...c}))); };

await page.goto(BASE, {waitUntil:"networkidle"});
await page.waitForTimeout(700);
await page.locator('button:has-text("File")').first().click();
await page.locator("text=New Project").first().click();
await page.waitForTimeout(400);
await page.locator('[data-testid="import-input"]').setInputFiles(SRC);
await page.waitForTimeout(2500);
let project = await getProject();
console.log("assets:", project.assets.map(a=>`${a.sourcePath} ${a.mediaType} dur=${a.durationUs} sample=${a.isSample}`));
const asset = project.assets.find(a=>a.sourcePath==="src-real.webm");

// drop onto timeline at far left
const zone = page.locator('[data-testid="timeline-dropzone"]');
const zbox = await zone.boundingBox();
await page.evaluate(({assetId})=>{
  const el=document.querySelector('[data-testid="timeline-dropzone"]');
  const rect=el.getBoundingClientRect();
  const dt=new DataTransfer(); dt.setData("application/x-k3ycut-asset", assetId);
  el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,clientX:rect.left+4,clientY:rect.top+132,dataTransfer:dt}));
},{assetId:asset.id});
await page.waitForTimeout(600);
console.log("after drop:", JSON.stringify((await clips()).map(c=>({t:c.track,start:c.timelineStartUs,dur:c.timelineDurationUs,srcIn:c.sourceInUs}))));

const canvas = page.locator("canvas[data-testid='timeline-canvas']");
const cbox = await canvas.boundingBox();
console.log("canvas box", cbox);
const PX = 16;
async function scrub(sec){ await page.mouse.click(cbox.x+sec*PX, cbox.y+12); await page.waitForTimeout(300);
  console.log("playhead", await page.evaluate(()=>window.__k3ycutPlaybackDebug().playheadUs)); }
async function clickClip(sec, laneY){ await page.mouse.click(cbox.x+sec*PX, cbox.y+laneY); await page.waitForTimeout(300); }

// select clip (new video track = 2nd lane: ruler24 + T1 36 + 24)
const LANE = 84, T1LANE = 42;
await clickClip(1, LANE);
await page.keyboard.press("b"); await page.waitForTimeout(200); await clickClip(2.25, LANE); await page.waitForTimeout(400);
await clickClip(5.25, LANE); await page.waitForTimeout(400); await page.keyboard.press("v"); await page.waitForTimeout(200);
console.log("after splits:", JSON.stringify((await clips()).map(c=>({t:c.track,start:c.timelineStartUs,dur:c.timelineDurationUs,srcIn:c.sourceInUs}))));
// ripple-delete head (0.25-2.25) then tail
await clickClip(1, LANE); await page.keyboard.press("Shift+Delete"); await page.waitForTimeout(400);
console.log("after ripple head:", JSON.stringify((await clips()).map(c=>({start:c.timelineStartUs,dur:c.timelineDurationUs,srcIn:c.sourceInUs}))));
await clickClip(4.5, LANE); await page.keyboard.press("Shift+Delete"); await page.waitForTimeout(400);
console.log("after ripple tail:", JSON.stringify((await clips()).map(c=>({start:c.timelineStartUs,dur:c.timelineDurationUs,srcIn:c.sourceInUs}))));
// B&W effect on remaining middle clip
await clickClip(1.5, LANE);
await page.locator('[data-testid="project-tab-row"] button', {hasText:"Effects"}).first().click();
await page.waitForTimeout(400);
await page.locator('[data-testid="effect-preset-bw"]').click();
await page.waitForTimeout(400);
console.log("effects:", JSON.stringify((await clips()).map(c=>c.effects)));
// text overlay
await scrub(0);
await page.locator('[data-testid="project-tab-row"] button', {hasText:"Text"}).first().click();
await page.waitForTimeout(300);
await page.getByRole("button",{name:"+ Add title clip"}).click();
await page.waitForTimeout(400);
console.log("after text:", JSON.stringify((await clips()).map(c=>({t:c.track,start:c.timelineStartUs,dur:c.timelineDurationUs,text:c.text?.text}))));
// trim title to 3s: select it, split at 3, delete tail
await page.keyboard.press("b"); await page.waitForTimeout(200); await clickClip(3, T1LANE); await page.waitForTimeout(400); await page.keyboard.press("v"); await page.waitForTimeout(200);
await clickClip(4, T1LANE); await page.keyboard.press("Delete"); await page.waitForTimeout(400);
console.log("final clips:", JSON.stringify((await clips()).map(c=>({t:c.track,start:c.timelineStartUs,dur:c.timelineDurationUs,srcIn:c.sourceInUs,fx:c.effects?.length,text:c.text?.text}))));
await scrub(1.5);
await page.waitForTimeout(800);
await page.screenshot({path:`${SHOTS}/fix11-export-edited-1280x800.png`});

async function doExport(engineName, outName){
  await page.getByRole("button",{name:"Export",exact:true}).click();
  await page.waitForTimeout(700);
  await page.locator('[aria-label="Export preset"] [role="radio"]',{hasText:/^Draft 720p/}).click();
  if(engineName) await page.getByRole("radio",{name:engineName}).click();
  await page.waitForTimeout(300);
  const dlP = page.waitForEvent("download",{timeout:180000});
  await page.locator('[data-testid="export-start"]').click();
  const dl = await dlP;
  const out = `${DIR}/downloads/${outName}`;
  await dl.saveAs(out);
  await page.waitForTimeout(600);
  const dbg = await page.evaluate(()=>window.__k3ycutExportDebug());
  console.log(outName, "suggested:", dl.suggestedFilename(), "result:", JSON.stringify(dbg.lastResult));
  const probe = ffprobe(out);
  console.log(outName, "probe dur:", probe.format.duration, "streams:", probe.streams.map(s=>s.codec_type+"/"+s.codec_name+(s.width?` ${s.width}x${s.height}`:"")));
  console.log(outName, "frame@1.5:", frameStats(out,1.5), "frame@0.5:", frameStats(out,0.5), "frame@2.5:", frameStats(out,2.5));
  const madRaw = frameMad(out,1.5,SRC,3.5);
  const madBw = frameMad(out,1.5,SRC,3.5,",hue=s=0");
  console.log(outName, "MAD vs raw src@3.5:", madRaw, "MAD vs B&W src@3.5:", madBw);
  const dur = Number(probe.format.duration);
  check(`${outName}: duration is the edited ~3.25 s, not the raw 8 s`, dur > 3.0 && dur < 3.5, `dur=${dur}`);
  check(`${outName}: has video + audio streams`, probe.streams.some(x=>x.codec_type==="video") && probe.streams.some(x=>x.codec_type==="audio"));
  for (const t of [0.5, 1.5, 2.5]) {
    const st = frameStats(out, t);
    check(`${outName}: frame@${t} is the edited B&W picture, not raw/placeholder`, st.colorfulness < 2 && st.meanLuma > 80, JSON.stringify(st));
  }
  check(`${outName}: frame closer to B&W source than raw source`, madBw < madRaw && madRaw > 60, `madBw=${madBw} madRaw=${madRaw}`);
  await page.locator('[aria-label="Close export panel"]').click();
  await page.waitForTimeout(400);
  return out;
}
await doExport(null, "export-auto.webm");
await doExport(/Software \(compatibility\)/, "export-software.webm");
await browser.close();
console.log("src frame@3.5 (raw reference)", frameStats(SRC,3.5));
check("zero console/page errors", errors.length === 0, errors.join(" | "));
const passed = results.filter(r=>r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
