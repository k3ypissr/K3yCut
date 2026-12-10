# K3yCut

A professional, open-source video editor that runs **entirely in the
browser**. Premiere Pro-style layout, CapCut-style simplicity. No accounts,
no watermarks, no telemetry, no paywalls, no install.

**Step 12 status (release):** this is the finished web release — all 12
steps are done. Settings (the gear button in the title bar) persist in localStorage
(`k3ycut:settings:v1`) and take effect immediately: **Simple/Pro** mode,
**theme**, **media cache size** (256 MB–4 GB — enforced for real: when
the IndexedDB cache grows past the budget the oldest cached assets are
evicted, and their media reads as Offline until relinked), **hardware
acceleration** (Automatic / Prefer WebGPU / CPU only — controls the AI
background-removal device order; the preview compositor is Canvas 2D
and export goes through MediaRecorder, so neither is affected, and the
panel says so), **auto-save interval** (Off / 15 s / 30 s / 1 min /
2 min / 5 min), and a **rebindable shortcut editor** (click a shortcut,
press the new keys; a binding that is already taken is refused with a
warning naming the shortcut that owns it; Reset to defaults clears
every rebind). The app is wrapped in an **error boundary** — a render
error shows "Something went wrong" with Try again / Download diagnostic
log / Reload app instead of a blank screen — and the **diagnostic log**
(local only, last 500 entries, downloadable as a `.log` from Settings →
Diagnostics or from the boundary) records uncaught errors, unhandled
rejections, and React errors with their component stack. Accessibility:
menus are arrow-key navigable, a skip link jumps to the timeline, every
focusable element has a visible accent focus ring, and every text colour
passes WCAG 4.5:1 in both themes (asserted in
`src/settings/contrast.test.ts` — the one exception is dark-theme
*disabled* text at 2.9:1, which WCAG 1.4.3 exempts for inactive
controls). Performance re-measured in headless Chromium:
**500-clip timeline 62 fps max** (same as Step 3, same method; sustained
~42 fps over a 4 s window — headless software rendering on a shared
vCPU, nothing in the frame path changed in Step 12), **playback
38.0 fps over a 20 s looped run** (Step 8 measured 30.2 fps the same
way — no regression, 5 dropped frames in the run). Verified by
`scripts/verify-step12.mjs` (55/55 checks) and 471 Vitest tests. See
CONTRIBUTING.md to work on the code, and WEB_TEST.md §14 for the final
manual checklist.

**Audit fix (2026-12-08, after the Step 12 release):** the user reported
two bugs and asked for every tool to be checked. Both bugs were real
and are fixed in this build:
- **No visible clip delete:** Delete existed only as a keyboard
  shortcut. There are now three visible paths — a Delete button in the
  timeline toolbar (Trash2, disabled with no selection), a right-click
  context menu on canvas clips (Split at playhead / Duplicate / Delete /
  Ripple delete), and Edit → Delete / Ripple Delete (enabled only with
  a selection, otherwise disabled with "Select a clip first"). All three
  dispatch the existing undoable commands; verified in Playwright
  (`scripts/audit-verify.mjs`, 17/17 checks) — each path deletes the
  clip and Ctrl+Z restores it.
- **No sound in playback:** preview audio never played, for two
  reasons found in `src/playback/engine.ts` `scheduleAudio()`. (1) The
  generation counter invalidated itself — `gen` was captured, then
  `stopAudioSources()` bumped `scheduleGen` again, so the scheduling
  loop aborted on the first segment every time. (2) When the
  AudioContext was still suspended on the first Play press (the normal
  path — `resume()` is async), scheduling returned early and nothing
  ever rescheduled once the context reached "running". Both are fixed,
  and the tick now also reschedules when the clock transitions from
  performance to audio. In the same fix: track Mute/Solo and the eye
  toggle moved from local timeline state into a shared store
  (`src/playback/trackFlags.ts`) so they actually gate audio/video in
  the engine; the Inspector's Volume/Pan moved from local state into
  the playback store and now drive the engine's master gain / stereo
  panner live; pressing Play with the playhead past the end of the
  project now rewinds to the range start instead of stopping instantly
  (a seek used to re-base the clock before the rewind check could run);
  loading a New/Open/recovered project resets the transport to 0; and
  the Program monitor shows a plain-text audio status line while
  playing ("Audio playing · N source(s) · level X", or "No audio here —
  sample clips have no sound…" when there is nothing audible — sample
  clips are silent by design, and the app now says so instead of
  playing silently). Proven with a real VP9+Opus video in Playwright:
  AudioContext `running`, 1 source scheduled, analyser level 0.064 on
  a 440 Hz sine, playhead advancing — see
  `docs/screenshots/audit-audio-playing-1280x800.png`. The full
  tool-by-tool audit table is in WEB_TEST.md §15.

  The same audit run found 8 more FAILs, all fixed in this build:
  Clip > Speed… and Effects > Add Effect… / Transitions… were fake
  "Coming soon" items — Speed… now reveals the Inspector's Speed
  section, the Effects items open the Project panel's Effects /
  Transitions tab. The fullscreen button was a stale "Coming soon" —
  it now toggles real fullscreen on the Program monitor. The V1
  (video) track had no mute button — it does now, and the engine
  already gated video-track audio through `isTrackAudible`. New /
  Open / autosave-recovery used to leave imported media Offline — the
  removed-asset cleanup ran on whole-project loads too; it is now
  suppressed for exactly one project transition. Audio from later
  clips played immediately — `scheduleAudio` started every segment
  at once; each segment now starts when the playhead reaches it
  (proven by analyser level: one sine ≈ 0.064, two summed ≈ 0.09–
  0.11). Mute/solo did not apply live during playback — the engine
  now subscribes to the track-flags store and reschedules the moment
  a flag changes. Two audit-copy corrections, not code bugs: clearing
  the media cache only deletes persisted blobs, so media already
  held in memory stays available until reload and reads Offline only
  after it — the toast and Settings copy now say exactly that; and
  the exporter now verifies the recorded file actually has a video
  track (an audio-only file used to pass verification), retries the
  recording once, and fails loudly instead of delivering a broken
  file — the filename/container now follow the recorder's actual
  MIME type, since `video/mp4` is silently substituted with WebM
  in headless Chromium. The audit's own reverse test then exposed
  one more real bug: a reversed clip's audio was scheduled from the
  FORWARD buffer at the reversed (late) source time, so an 8 s
  reversed clip sounded for ~1 s — the buffer simply ran out — and
  then went silent. `audioSegments` now carries a `reverse` flag,
  the engine and the export mix play a cached time-reversed buffer
  for reversed clips (`segmentPlaybackOffsets` in
  `src/playback/plan.ts`), and the audit proves it with a dedicated
  check (settled analyser level 0.064 for the full window with
  reverse on). The audit harness itself had two bugs, also fixed:
  its reverse cleanup clicked a button that does not exist (the
  control is a checkbox), so the clip stayed reversed for the rest
  of the run; and its export Cancel clicks used locator clicks
  that hang re-resolving the button after it unmounts at export
  start — they now use direct DOM clicks, and the real run resets
  the panel from "done" first. The full audit
  (`scripts/audit-full.mjs`) re-run after all fixes: 202 checks,
  200 PASS, 1 MOCK (the Fit dropdown, visual only by design),
  1 NOT VERIFIED (Whisper auto-captions — the 43 MB model was
  deliberately not downloaded), 0 FAIL, zero console/page errors.

**Step 11 status:** local AI — auto-captions, background removal, beat
detection. The timeline toolbar's **Auto-Captions** button (or Captions →
Auto-Captions…) opens the **Captions & AI** panel (`src/ai/`), with a
model manager (lazy download, progress, cancel) for the two models.
**Auto-captions** offers three engines, each labelled honestly:
**Whisper tiny** — real speech recognition in the browser
(transformers.js + ONNX Runtime Web, wasm CPU; `onnx-community/
whisper-tiny`, quantized, ~43 MB downloaded once from the Hugging Face
Hub); **Dictate (microphone)** — the Web Speech API, live only, it
cannot transcribe a file; **Transcript (manual timing)** — words the
user pastes, timed across the clip by word count, never presented as
recognition. Captions land as editable Text clips on T1 (white,
stroked, shadowed, one undo step), and `.srt`/`.vtt` import/export
round-trips (parse + write, tested). **Beat detection** is pure DSP,
no model: Web Audio decode of the source clip, RMS energy envelope →
onset envelope → autocorrelation tempo (60–200 BPM) → phase-aligned
peak picking; the markers draw on the timeline ruler and snap like
clip edges when Snap is on. **Background removal** (experimental)
runs the quantized MODNet image-segmentation pipeline in the browser
(wasm CPU first, WebGPU fallback; ~7 MB), one mask per 500 ms bucket
of source time, cached and applied with `destination-in` in the
compositor. **What runs where:** everything AI runs in the browser —
no audio, video or text is ever uploaded; the only network use is the
one-time library + model download. The libraries are lazy-loaded
from the jsDelivr CDN at runtime, NOT bundled: `npm install
@huggingface/transformers onnxruntime-web` is still pending the
user's approval (see `src/ai/loader.ts`), so the app imports
`@huggingface/transformers@3.7.2/+esm` on first use instead. Model
loads are time-boxed (Whisper 180 s, background removal 120 s) so a
stalled download fails with a clear error and a retry instead of
hanging on "downloading" forever. Verified by
`scripts/verify-step11.mjs` (31/31 checks): Whisper transcribed a
real 7.5 s speech clip into 2 caption clips on T1 ("Hello, this is
K3U.com.matic captions are working. / Welcome to the timeline, this
is a test of the whisper model." — the tiny model misheard "K3yCut.
Automatic", which is honest tiny-model quality); beat detection
found 123.0 BPM with 16 markers on a 120 BPM click track (median gap
0.511 s); `.srt` import placed 2 clips and `.vtt`/`.srt` exports
round-tripped them; the transcript fallback placed 2 timed clips;
the MODNet model loaded on wasm CPU and the compositor computed 6
masks and applied 10 on real frames. Honest limits: background
removal quality on real people is NOT verified in this VM (the test
media has no person in frame) — the panel labels it experimental;
dictation was not verified end-to-end here (headless Chromium
exposes the SpeechRecognition object but there is no mic or speech
service in the VM); and in this VM a second model's downloads stall
behind the sandbox egress proxy (fetches sent, no response — pooled
connections go stale), so the verify script runs the background
phase in its own fresh browser — on a normal machine both models
load in one session. See WEB_TEST.md §13.

**Fix round 3 (2026-12-10, user feedback on the live site):** the
header bar was too tall, and the Effects / Transitions tabs looked
empty.
- **Header slimmed 80px → 64px:** MenuBar 36px → 32px and TitleBar
  44px → 32px (smaller row heights and padding only — nothing moved
  or merged). Every menu, the title/dirty indicator, all five
  workspace tabs, the theme toggle and Export are still there and
  readable at 1280x800.
- **Effects tab — 12 default presets:** Vivid, Faded, Black & White,
  Noir, Sepia, Vintage, Warm, Cool, High Contrast, Soft Focus, Matte
  (all built on the existing `adjust` effect — exposure/contrast/
  saturation plus new `sepia`, `hueRotate` and `blurPx` channels,
  rendered by the compositor through canvas `ctx.filter`) and
  Vignette (a new `vignette` effect — a radial-gradient overlay in
  the compositor). Clicking a tile applies it to the selected clip
  as an undoable command; clicking again takes it off. The tab used
  to show only "Select a clip…" plus "+ Adjustment" with no clip
  selected, which is why it looked empty. Sharpen, Chromatic
  Aberration, Noise/Grain and Glow are deliberately NOT listed —
  Canvas 2D has no primitive for them (documented in
  `src/creative/effects.ts`). Fix round 5: every applied preset is
  tunable — a **Strength** slider in the Inspector Color section
  scales the preset (0% = no effect, 100% = full preset; the tile
  stays active while tuned), and the Color section now also has
  Sepia / Hue / Blur sliders, so all six adjust channels are
  tunable. LUTs get a **LUT strength** slider the same way (the
  compositor blends the LUT pass over the plain frame).
- **Transitions tab — 9 working transitions:** the five Step 10
  types (Dissolve, Wipe, Slide, Flash, Zoom Blur) plus four new
  ones rendered with existing compositor primitives — Push
  (translate both layers), Cross Zoom (scale + alpha), Iris
  (circular clip) and Fade to Black (black-dip overlay, same
  triangle shape as Flash). Each tile shows its name, a description
  and an Add button; Glitch stays listed but disabled with its
  reason. The tab was never actually empty — the five types were
  there, but every Add button was disabled until a clip with a next
  clip was selected, with no hint saying so; there is now a hint
  line at the top of the tab.
- **Animation surfaced:** no new engine — the Effects tab now shows
  the Step 10 text-animation presets (Typewriter / Pop / Slide /
  Bounce) for text clips, and points other clips at the Inspector
  Animation keyframe section.
- Verified by `scripts/verify-fix3.mjs` (21/21 checks): header
  heights measured at 1280x800, Black & White applied to a clip
  changes the preview pixels (mean abs diff 27.12) and toggling it
  off restores the frame exactly, a 1 s Push between B-roll city
  and Drone sunset renders at 31.5 s (mean abs diff 57.33).
  Two verification traps, both documented in WEB_TEST.md §18: a
  ruler click deselects the clip, so the script re-selects after
  every seek; and neither boundary midpoint is usable for a pixel
  check — at 16.8 s the Title card (T1, zIndex 3) and at 31.2 s the
  V2 Overlay (zIndex 2) each draw full-frame and opaque over both
  transition clips, so the transition is invisible there. See
  WEB_TEST.md §18 for the preset lists.

**Step 10 status:** creative tools — keyframes, speed, text,
transitions, adjustments + `.cube` LUTs. The Inspector gains four
sections for the selected clip: **Speed** (rate scrub editing the
time-0 speed point, Reverse / Freeze frame checkboxes, speed-points
list), **Color** (Exposure/Contrast/Saturation scrubs via an `adjust`
effect, `.cube` import with parse errors shown), **Animation**
(property select for transform x/y/scale/rotation + opacity, "Add at
playhead", keyframe rows with value input / curve select / delete /
click-to-seek, CubicBezier editor with SVG curve preview), and
**Text** (only for Text-track clips: text, font size/colour, stroke,
shadow, background pill, animation preset). Keyframes also show as
diamonds on the timeline (selected = white fill) and drag with live
preview, committing one undoable command on pointer-up. Text clips
are added from the Project panel's **Text** tab (5 s on T1 at the
playhead) and render in the compositor with stroke/shadow/pill and
the JSON presets (none / Typewriter / Pop / Slide / Bounce). The
**Transitions** tab lists nine working transitions with a duration
select — Dissolve, Wipe, Slide, Flash, Zoom Blur, Push, Cross Zoom,
Iris and Fade to Black (fix round 3 added the last four);
**Glitch is disabled with its reason** (needs per-slice
displacement the Canvas 2D compositor cannot do faithfully; planned
with the WebGL2 compositor). The **Filters/LUTs** tab imports `.cube`
files (3D LUTs up to 33³; the raw text is stored in the project so it
survives save/open) and applies them per clip, and the **Effects**
tab shows 12 default presets (Vivid, Faded, Black & White, Noir,
Sepia, Vintage, Warm, Cool, High Contrast, Soft Focus, Matte,
Vignette) plus the clip's effect stack and an **Animation** section
with 16 CapCut-style clip-animation presets (Fade In/Out, Slide In
×4, Zoom In/Out, Pop, Bounce, Spin In, Pulse, Float, Shake,
Fly + Zoom, Spin + Fade — fix round 4) and a **Trending** section
with 10 TikTok / Douyin / Reels-style presets (Beat Zoom, Zoom
Punch, Flash Pop, Hard Shake, Spin Pop, Slow Zoom / Ken Burns,
Wobble, Slide + Fade, Spin Out, Swipe Up) plus **Speed Ramp**
(50% → 200% speed curve — fix round 5): each keyframe preset writes
real Position/Scale/Rotation/Opacity keyframes as one undoable
command, with a 0.5/1/2 s duration control for entrances and exits,
and the keyframes then show as editable in the Inspector Animation
section. Changing the duration control re-times the animation
already on the clip (one undoable command), and the Inspector
Animation section shows the applied preset with its own Speed
control and a Remove button. Text clips also keep their entrance
chips (Typewriter / Pop / Slide / Bounce) under "Text entrance". Preview and export use the same
compositor path — verified by `scripts/verify-step10.mjs` (21/21
checks): two opacity keyframes (100 → 20) visibly fade the frame in
the preview, a real 2×2×2 red-inverting `.cube` changes the frame, a
Dissolve renders both clips at its midpoint, and a 1–3 s in/out
export of the LUT'd frozen clip matches the preview frame at mean
abs diff 13.3 (0–255 scale, threshold 25 — the gap is VP9 lossy
encoding). Honest limits: reversed clips' **audio** still plays
forward from the reversed source time (Web Audio buffers cannot play
backwards); LUTs are processed pixel-by-pixel per distinct source
frame and cached (16 frames), so the first frame at 1920×1080 costs
~100–200 ms until the cache warms; LUTs do not apply to text layers;
a transition synthesises the incoming clip early (holds its first
frame) rather than moving the clip. Also fixed in this step: the
Step 8 mock frame's diagonal bars used an absolute 0.25 alpha and
ignored the layer's opacity, so a faded clip's bars stayed bright —
they now scale with the layer opacity
(`src/playback/mockFrame.ts`). See WEB_TEST.md §12.

**Step 9 status:** export now works, in-browser and software-only.
The title-bar Export button (Ctrl+E, File → Export…) opens the
export side panel (`src/export/`): presets (YouTube 1080p, 4K,
9:16, audio-only WAV — GIF is shown disabled with its reason, no
encoder is bundled so none is faked), codec/FPS/quality/audio
options, full-timeline or in/out range, and a cover-frame picker
that renders the frame and downloads it as a separate PNG.
Pre-flight checks block an empty timeline or offline media. The
render loop pipes the same composited frames the preview shows
plus the offline audio mix (OfflineAudioContext) into
`MediaRecorder`, with percent/FPS/ETA, cancel with cleanup, and
read-back verification of the file's duration. **Format actually
delivered in this browser: MP4** — this Chromium's MediaRecorder
offers bare `video/mp4` (VP9 video + Opus audio inside; it does not
offer H.264, so no H.264 is claimed). Verified end to end by
`scripts/verify-step9.mjs` (34/34 checks): a 3-clip, 2-track
project exports a 2.95 s MP4 (1920×1080, ~100 KB) that loads and
plays in a fresh page with audio, 90/90 frames presented, plus
cancel (no partial file) and an audio-only WAV (PCM 16-bit, 48 kHz).
Honest limits, measured here: the software VP9 encoder sustains
only ~12 distinct fps in the file on this VM (36 frames in 2.95 s);
the first seek-driven loop was ~200 ms/frame and stretched a 3 s
recording to ~18 s, so the loop now plays sources continuously at
1× like the preview. WebM from MediaRecorder carries no duration
metadata, which is why MP4 is the default where offered. See
WEB_TEST.md §11.

**Step 8 status:** real playback now works. The Program monitor is
a live canvas compositor (`src/playback/`): a pure frame evaluation
plan from the store (which clip is visible at time T on each track,
resolved transform / opacity / blend), drawn by Canvas 2D with
`globalCompositeOperation` blend modes, fed by `<video>` elements
that play continuously at 1× with drift correction against the
**audio master clock** (Web Audio `AudioContext`; `performance.now()`
fallback is reported, never assumed — audio clips are scheduled as
decoded buffers, video elements stay muted). J/K/L shuttle (−4× to
4×, reverse is video-only), frame/second step, Home/End, I/O in/out
points with loop, on-canvas transform gizmos (drag to move, corner
handles to scale — one undoable `SetClipProperty` per drag), and the
aspect switcher (16:9 / 9:16 / 1:1 / 4:5 / 21:9) with blur or colour
fill for the letterbox bands. Sample clips play as deterministic
generated frames labelled "Sample frame". Verified end to end in
Playwright (32/32 checks): `scripts/verify-step8.mjs` imports a real
generated 1080p test video (ffmpeg testsrc + sine, VP9/WebM,
1920×1080, 30.008 s, 1 keyframe/s) and a real WAV, builds a
multi-track project (V1 video + A1 audio + V2 overlay), and measures
a **60-second run** looped over a 10 s in/out range — honestly
reported as 60 s, NOT the spec's 5 minutes (see WEB_TEST.md §10 for
the numbers). Scrubbing stays responsive. No export yet — that
arrives in Step 9.

**Step 7 (still true):** thumbnails, waveforms, preview proxies and
drag-to-timeline — imports are indexed in the background (96px
filmstrip, 256 waveform peaks, 720p proxy still for 4K/HEVC) and
persist in IndexedDB across reloads; verified by
`scripts/verify-step7.mjs` (29/29 checks, max 74 ms main-thread
block during a 4K import).

## What is mock vs real (Step 6)

| Area | Status |
|---|---|
| Layout, panels, menus, workspaces, Simple/Pro | Real UI, persists in localStorage (`k3ycut:layout:v1`) |
| Workspaces (Edit / Color / Audio / Captions / Effects) | Each workspace does distinct work: it sets its Project tab (Media / Filters/LUTs / Audio / Text / Effects), expands + scrolls to its Inspector section (Video+Audio / Color / Audio / Text / Animation), and highlights its timeline track (Audio → A1, Captions → T1); Color collapses the Video section, Audio shows meters even in Simple mode, Captions opens the AI captions panel. Tooltips name each workspace's purpose. Persists in `k3ycut:layout:v1` |
| Scrollbars | Hidden everywhere EXCEPT the timeline's horizontal scroll (`scrollbar-width: none` + `::-webkit-scrollbar { display: none }` under `#root`) — the timeline's horizontal bar is a CUSTOM pointer-driven 6px thumb (`timeline-scrollbar` / `timeline-scrollbar-thumb`, theme-aware grey, draggable, track-clickable, keyboard-accessible, in sync with wheel scrolling), built from divs because a native thumb cannot be drag-tested in headless Chromium; the timeline's vertical track scroll stays bar-free |
| Project tab row | Scrolls horizontally with the mouse wheel on hover (vertical wheel delta scrolls the row left/right; native horizontal wheel/trackpad passes through), no visible scrollbar; the active tab scrolls into view when selected (e.g. workspace switches to Effects) |
| Panel headers | No "PROJECT" / "PROGRAM" / "INSPECTOR" label text — each header is a slim (32px) button-only strip; collapse, maximise and double-click-to-maximise still work. The collapsed icon rails keep their small vertical label |
| Program monitor | One single 36px control row under the preview (transport, In/Out/loop, timecode, Fit / quality / fill dropdowns, fullscreen) — no wrapping at 1280x800. The "Dropped: … Drift: …" stats text line is deleted (run stats live in the diagnostics log); the audio status survives only as the timecode's tooltip + screen-reader text. Preview grew from 302px to 330px tall at 1280x800 |
| Timeline tracks | Unlimited — every asset dropped on the timeline gets its own new track above the existing tracks of its kind (V3, A2, T2…), one undoable command; "+ Track" button adds an empty Video/Audio/Text track. The 4 seed tracks (T1/V2/V1/A1) are the starting project; the 500-clip debug set still uses the fixed 4 tracks |
| Timeline header | The "TIMELINE" header bar and the "Move / trim / split / delete are undoable" hint strip are gone — the lanes got that space back. The toolbar stays as one slim row (tools, Snap/Ripple/Magnet, 500 clips, + Track, timecode, zoom + Fit); the ruler/timecode is part of the timeline itself |
| Theme (dark + light) | Real; toggle in the title bar, persists in localStorage (`k3ycut:theme`). Light is the first-visit default — the OS `prefers-color-scheme` is ignored when there is no stored choice; a stored choice always wins |
| Timeline canvas (ruler, clips, playhead, zoom, scroll, scrub) | Real Canvas 2D, virtualized — only visible clips are drawn; clips now come from the project store |
| Project model + undo/redo | Real: `src/project/` — typed Project/Track/Clip, all 11 spec §4 commands plus `ReplaceProject` (Open/New/recovery), Zustand store, 200-step history, dirty `*` in the title bar (dirty = live project differs from the last saved snapshot) |
| Save / Open (.k3y) | Real: File → Save (Ctrl+S) / Save As… downloads `.k3y` JSON; File → Open parses + validates `schemaVersion` and §4 invariants, rejects bad files with the reason; File → New Project starts an empty project (asks first when dirty) |
| Autosave + crash recovery | Real: dirty project snapshotted to localStorage (`k3ycut:autosave:v1`) on the Settings interval (default 60 s, Off / 15 s / 30 s / 1 min / 2 min / 5 min) and on unload; on load, an autosave newer than the last save (`k3ycut:last-saved:v1`) offers "Recover autosave / Discard" |
| Media import (Ctrl+I, picker, drag-drop) | Real: probed with HTML media elements (duration, resolution, codec guess, audio channels/sample rate for small audio files); one undoable command per import; unsupported files are skipped with a reason. Imported files **persist in IndexedDB** (`k3ycut-media-cache` — source blobs plus generated thumbnails/peaks/proxies), so a reload restores them with no Offline badge; Relink is only needed when the cache is missing. A saved `.k3y` still keeps metadata only, never the file bytes |
| Project panel media list | Real assets from the store (imported first, then the 6 seed items labelled "Sample"); grid/list toggle, search, duration + resolution badges, Offline badge + Relink, real thumbnails (proxy still for 4K/HEVC) or waveform minis for audio, per-item indexing progress + cancel, Proxy badge |
| Thumbnails / waveforms / drag-to-timeline | Real: 96px filmstrip (1 frame/s, max 64) + 256 waveform peaks generated in the background with progress + cancel, shown progressively on clips and in the panel; 720p preview proxy (a downscaled still, labelled as such) for 4K/HEVC; drag an asset from the panel onto the timeline — it lands on its own brand-new track (V3, A2, …) as one undoable AddClipOnNewTrack command (one Ctrl+Z removes track and clip) |
| Move / trim / split (Ctrl+B, razor click) / delete / ripple delete (Shift+Delete) / duplicate (Ctrl+D) | Real, undoable; drags preview live and commit exactly one command on pointer-up |
| Inspector Transform (Pos/Scale/Rotation/Anchor/Opacity/Blend) | Real: edits the selected clip in the store via undoable commands (scrub drags coalesce to one undo step); disabled with no selection |
| Timeline clips, filmstrip stripes, waveforms | Real for imported clips (generated 96px filmstrip / 256 peaks, shown as they arrive); the 6 sample clips keep the deterministic pseudo filmstrip/waveform from Step 3 — they have no file to capture from |
| 500-clip debug dataset | Stress test only — bypasses the store, labelled as debug, edits are local-only and not undoable |
| Playback (Space), J/K/L shuttle, frame/second step, Home/End, I/O in/out + loop | Real (Step 8): audio master clock, video follows with drift correction; reverse shuttle is video-only |
| Monitor transport, timecode, Fit/Quality/Fill, aspect switcher | Real (Step 8): live composited canvas, dropped/drift stats, blur or colour fill. **Program audio meters: removed in Step 4 at the user's request** — the preview frame takes that space. The timeline's right-edge meters and the Inspector's Audio meter are untouched. |
| Transform gizmos (on-canvas move/scale) | Real (Step 8): drag the selected clip's outline/handles; one undoable command per drag |
| Settings (Step 12) | Real: mode, theme, media-cache budget (enforced by oldest-first eviction), hardware-acceleration preference, autosave interval, and rebindable shortcuts — all in `k3ycut:settings:v1`, all taking effect immediately; see the Step 12 status at the top |
| Error boundary + diagnostic log (Step 12) | Real: render errors show a fallback with Try again / Download diagnostic log / Reload app; the log (last 500 entries, local only) is downloadable from Settings → Diagnostics |
| Accessibility (Step 12) | Real: arrow-key menus, skip link to the timeline, visible focus rings on every focusable element, WCAG 4.5:1 text contrast in both themes (asserted in `src/settings/contrast.test.ts`) |
| Tool select (V/B/H/Z), snap (S), zoom (+/−), Shortcuts dialog (Ctrl+/ or ?) | Working shortcuts — and rebindable in Settings → Keyboard shortcuts since Step 12 |
| Speed / reverse / freeze, Colour adjustments, keyframes, text, transitions, LUTs | Real (Step 10 + fix round 3 + fix round 4 + fix round 5): Inspector Speed / Color / Animation / Text sections + Project panel Text / Effects / Transitions / Filters-LUTs tabs; Dissolve, Wipe, Slide, Flash, Zoom Blur, Push, Cross Zoom, Iris, Fade to Black fully working, Glitch disabled with its reason; 12 default effect presets (Vivid, Faded, Black & White, Noir, Sepia, Vintage, Warm, Cool, High Contrast, Soft Focus, Matte, Vignette); 16 clip-animation presets writing real Position/Scale/Rotation/Opacity keyframes (undoable, 0.5/1/2 s duration, re-timing an applied one); 10 Trending / Reels-style presets + Speed Ramp (50% → 200% speed curve); every applied effect/filter tunable — Strength slider for presets, Sepia/Hue/Blur sliders, LUT strength blending, clip Opacity in the Video section |
| Captions + local AI | Real (Step 11): Whisper auto-captions, DSP beat detection, experimental ONNX background removal, `.srt`/`.vtt` round-trip — see the Step 11 status at the top |
| Everything else (stickers) | Disabled or shows an honest “Available in Step N” note |

## Shortcuts

Implemented now: `Space` play/pause, `J`/`K`/`L` shuttle,
`←`/`→` frame step, `Shift+←`/`→` second step, `Home`/`End`
start/end, `I`/`O` in/out points, `M` add marker,
`\` zoom to fit, `V` Select, `B` Razor, `H` Hand, `Z` Zoom,
`S` toggle snap, `+`/`−` timeline zoom, `Ctrl+/` or `?` Shortcuts
dialog, `Ctrl+Z` undo, `Ctrl+Shift+Z` / `Ctrl+Y` redo, `Ctrl+B`
split at playhead, `Delete` delete, `Shift+Delete` ripple delete,
`Ctrl+D` duplicate, `Ctrl+S` save, `Ctrl+I` import media,
`Ctrl+E` export. Every shortcut is rebindable in Settings → Keyboard
shortcuts (Step 12): click a shortcut, press the new keys; a binding
that is already taken is refused with a warning. All other spec §3
shortcuts are listed in `src/keymap.ts` with the step they arrive in;
pressing one shows a “Available in Step N” toast. See the Shortcuts
dialog in the app (Help menu) for the full list.

> **History note:** K3yCut started as a Tauri v2 + Rust desktop app. On
> 2026-12-06 the user chose web-only after three Windows toolchain
> failures in a row (missing `icon.ico`, a GNU/MinGW Rust toolchain, then
> a missing `link.exe` / VS Build Tools). The desktop shell, Cargo
> workspace, and Rust crates were deleted; there is no Tauri code left in
> this repo.

## Tech stack

| Layer | Choice |
|---|---|
| App | React 18, TypeScript (strict), Vite, Tailwind CSS — web-only |
| State | Zustand + immer, command-pattern undo/redo (200 steps) |
| Timeline | HTML5 Canvas 2D, virtualized |
| Tests | Vitest + fast-check (10,000 fuzz iterations in Step 4) |
| Preview (later) | WebGL2 canvas in the browser |
| Media (later) | WebCodecs + FFmpeg.wasm in the browser (no native FFmpeg) |
| Cache (later) | IndexedDB for waveforms, thumbnails, proxies |
| AI (later) | ONNX Runtime Web (whisper / background removal, in-browser) |

## Repository layout

```
k3ycut/
  src/                     React UI (App.tsx, platform/, test/)
  docs/screenshots/        Playwright verification screenshots
  index.html               Vite entry
  vite.config.ts           dev server on http://localhost:5173
  tailwind.config.js       design tokens (spec §3)
```

## Prerequisites

**Node.js 20+ only** — <https://nodejs.org/> (LTS recommended).

That is the whole list. There is **no Rust, no MSVC Build Tools, no
Visual Studio, no WebView2, and no installer** to set up. If a guide tells
you to install any of those for K3yCut, it is out of date.

## Commands

From the repository root:

```powershell
npm install
npm run dev          # Vite dev server → http://localhost:5173
npm run build        # TypeScript + Vite production build
npm run preview      # Serve the production build locally
npm run typecheck
npm run lint
npm test -- --run    # Vitest, single run
```

## Architecture (Steps 1–2)

- **One platform adapter:** `src/platform/index.ts` returns static web
  app info (`{name: "K3yCut", version: "0.1.0", platform: "web",
  runtime: "browser"}`). There is no native bridge and the UI must never
  pretend one exists.
- **Layout (Step 2):** `src/layout.ts` owns the persisted layout
  (panel sizes, collapsed states, workspace, Simple/Pro, Project tab)
  in localStorage key `k3ycut:layout:v1`. Panels are
  `react-resizable-panels`; double-click a panel header to maximise it,
  use the chevron button to collapse it to an icon rail, and use View →
  Reset Layout (or the status-bar button) to restore defaults.
- **Keymap (Steps 2–3):** `src/keymap.ts` is the single map of all spec §3
  shortcuts with the step each arrives in. Implemented shortcuts act;
  the rest show a “Available in Step N” toast. Space is always mock
  play/pause — buttons are activated with Enter, so a focused toolbar
  button never swallows Space after being clicked.
- **Mock data (Step 2):** `src/mock/data.ts` holds the 6 mock media
  items. Timeline clips live in the timeline model.
- **Timeline (Step 3):** `src/timeline/` owns the canvas timeline.
  `time.ts` — integer-microsecond math (frames↔µs via exact rational
  arithmetic, timecode, px↔µs, zoom clamps, ruler tick intervals).
  `model.ts` — typed tracks/clips, the 6-clip base set, the
  deterministic 500-clip debug set (seeded PRNG, same output every
  run), pure move/trim/snap functions (never negative durations,
  never overlapping neighbours), and `visibleClips()` — the
  virtualization filter: the canvas draws only clips intersecting the
  visible time range (166 drawn per frame in 500-clip mode at
  1280×800, measured). `TimelineCanvas.tsx` draws ruler, lanes,
  real filmstrip/waveforms for imported clips (pseudo fallback for
  the sample clips, which have no file), trim/fade handles, markers,
  and the playhead on one DPR-aware canvas; it redraws on state
  change and runs a rAF loop only while mock-playing or dragging,
  measuring FPS over a rolling 500 ms window
  (`window.__k3ycutLastDrawnClips` / `window.__k3ycutFps` are exposed
  for the Playwright check). The FPS counter also shows in the status
  bar once measured. A favicon (inline SVG data URI) is in
  `index.html` so the browser does not 404 on `/favicon.ico`.
- **Project model + undo/redo (Step 4):** `src/project/` owns the
  model — `types.ts` (Project/Asset/Track/Clip/Transition/Keyframe,
  all times integer microseconds), `seed.ts` (the same 6 mock clips +
  mock assets as Steps 2–3, so first load looks identical),
  `commands.ts` (all 11 spec §4 commands, each with `apply()` +
  `invert()`, pure via immer, move/trim clamp to neighbours, left
  trim cannot pass the clip's source start so it stays exactly
  invertible), `validate.ts` (no overlaps, no negative/sub-frame
  durations, integer times), `store.ts` (Zustand, 200-step history,
  redo cleared on new edit, Inspector scrub drags coalesce into one
  undo step, dirty = live project vs the last saved snapshot),
  `adapter.ts` (project → canvas clips). `src/project/property.test.ts`
  runs 10,000 fast-check iterations (move 3,000 / trim 2,500 / split
  2,000 / delete-ripple-add 1,500 / property-keyframe-effect 1,000)
  asserting apply-then-invert returns the original project and the
  result stays valid. `scripts/verify-step4.mjs` is the Playwright
  check (move → Ctrl+Z → Ctrl+Shift+Z, Ctrl+B split, theme persist,
  500-clip FPS, zero console errors; run it against `npm run preview`).
- **Media import (Step 6):** `src/media/` owns it —
  `metadata.ts` (MIME/extension media-type + codec guess,
  `probeMediaFile` via `<video>`/`<audio>`/`<img>` `loadedmetadata`
  with injectable element factories for tests, `formatDurationLabel` /
  `formatResolution` / `formatAssetMeta`, still images get a 5 s
  duration, `fps` stays null — no HTML element exposes a frame rate),
  `registry.ts` (in-memory `File` + object-URL map,
  `isAssetOffline` derived from whether the file is held;
  `registerImportedBlob` re-wraps a blob restored from IndexedDB),
  `import.ts` (`importMediaFiles` probes + registers, skipping bad
  files with a reason, and persists each file's blob to IndexedDB,
  returning `filesByAssetId` + an optional `cacheError`;
  `relinkMediaFile` returns the patch for
  `updateAssetCommand` and also persists the replacement blob).
  `commands.ts` gains `addAssetsCommand`
  (one undo step per import), `removeAssetsCommand` (inverse restores
  original order), and `updateAssetCommand` (Relink). `types.ts`
  gains optional Step 6 `Asset` fields (`codec`, `fps`,
  `audioChannels`, `sampleRate`, `fileSizeBytes`, `offline`,
  `isSample`); `file.ts` validates them when present and still parses
  Step 5 files without them. `src/components/ProjectPanel.tsx` reads
  assets from the store (imported first, samples labelled), with
  drag-and-drop onto the panel, an Import button, grid/list views,
  duration + resolution badges, and Offline + Relink. `keymap.ts`
  marks Ctrl+I implemented. `scripts/verify-step6.mjs` is the
  Playwright check (27/27: picker import of a real generated
  VP9/WebM test video, drag-drop import, list view, undo/redo of an
  import, Offline + Relink after reload + recovery, unsupported file
  skipped, zero console errors; run it against `npm run preview`).
- **Thumbnails / waveforms / proxies / drag-to-timeline (Step 7):**
  `src/media/` gains `cache.ts` (IndexedDB `k3ycut-media-cache` —
  stores `sources`/`thumbnails`/`peaks`/`proxies`, all keyed by asset
  id — behind a `MediaCacheBackend` interface, with an in-memory
  backend as the test double and the fallback when IndexedDB is
  unavailable), `thumbnails.ts` (`thumbnailTimesUs`, 1 frame/s, cap
  64; `captureThumbnails` — chunked, one frame per chunk with a
  `setTimeout(0)` yield between frames, progress + `AbortSignal`,
  direct `drawImage` downscale to 96px, a forced seek for the first
  frame, and a muted play warm-up so the first frame's decode +
  upload happens on the media threads), `waveform.ts` (`computePeaks`,
  pure max-abs per bucket, 256 peaks; `decodePeaks` — a Web Worker
  running `decodeAudioData` in a plain `AudioContext`, with a
  main-thread fallback when workers cannot do Web Audio), `proxy.ts`
  (4K-or-wider / HEVC candidates, 720p preview = one downscaled
  still, never a re-encode), `jobs.ts` (background-job store with
  progress + cancel, shown in the status bar), `indexer.ts`
  (orchestrates thumbnails → waveform → proxy per asset, each
  best-effort, with in-memory caches + a version counter the panel
  and timeline subscribe to, and `restoreMediaCache` to rebuild the
  caches from IndexedDB after a reload), and `dragdrop.ts` (the
  `application/x-k3ycut-asset` drag payload, `placeClipForDrop` —
  video/image → Video track, audio → Audio track, first free slot,
  locked/wrong-kind tracks skipped). `TimelineCanvas.tsx` draws the
  real filmstrip (each frame over its 1 s source slice, honouring
  `sourceInUs`) and real peaks when the cache has them, pseudo
  fallback only for sample clips; `Timeline.tsx` handles the drop
  (one undoable `addClipCommand`) and `ProjectPanel.tsx` makes items
  draggable, shows real thumbs / waveform minis / Proxy badges and
  per-item progress + cancel. `scripts/verify-step7.mjs` is the
  Playwright check (29/29: real 4K + WAV imports, 6 thumbnails +
  peaks + proxy, real drag-and-drop onto V1/A1, undo/redo of the
  drops, IndexedDB restore after reload, max main-thread block
  74 ms during the 4K import; run it against `npm run preview`).
- **Save / open + autosave (Step 5):** `src/project/file.ts`
  (`.k3y` = the Project JSON, `serializeProject` /
  `parseProjectFile` with full structural + invariant validation,
  `schemaVersion` must be 1, serialisation is byte-stable through a
  round-trip so the store's snapshot dirty check is exact;
  `downloadProjectFile` via Blob URL, `readFileText` via FileReader),
  `src/project/autosave.ts` (60 s + unload snapshots to localStorage
  `k3ycut:autosave:v1`, only while dirty; `k3ycut:last-saved:v1`
  records the last explicit save/open; recovery is offered only when
  the snapshot is newer), `commands.ts` gains `replaceProjectCommand`
  (undoable whole-project replace, used by Open/New/recovery),
  `store.ts` gains `markSaved()` and `loadProject(project,
  { markSaved })`, `src/components/RecoveryDialog.tsx` is the
  crash-recovery prompt. `scripts/verify-step5.mjs` is the Playwright
  check (23/23: edit → Ctrl+S download → reload → open → identical
  project, recovery prompt + recover + discard, bad file rejected,
  zero console errors; run it against `npm run preview`).
- **Theme (Step 4):** `src/theme.ts` + CSS variables in
  `src/index.css`, Tailwind colours read `rgb(var(--color-*) /
  <alpha-value>)` so opacity modifiers work in both themes.
  Dark = exact spec §3 tokens. Light: workspace `#F2F3F5`, panel
  `#FFFFFF`, raised `#E9EBEE`, lane `#EDEFF2`, hairline `#D4D8DE`,
  text `#17191D`/`#5A6070`, accent `#00708F` (5.65:1 on white and
  4.73:1 on raised — `#00D4FF` would be 1.83:1 on white, so it is
  never used for text in light mode), track colours `#2563EB` /
  `#0F766E` / `#B45309` / `#7E22CE`. The canvas reads the same
  variables on every draw. Toggle in the title bar (Sun/Moon),
  stored in `k3ycut:theme`, dark by default, OS `prefers-color-scheme`
  only on first visit; `index.html` + `main.tsx` apply it before
  first paint (no white flash in dark mode).

- **One platform adapter:** `src/platform/index.ts` returns static web
  app info (`{name: "K3yCut", version: "0.1.0", platform: "web",
  runtime: "browser"}`). There is no native bridge and the UI must never
  pretend one exists.
- **Time is integer microseconds** (integer `number` in TS) — never float
  seconds (applies from Step 4).
- **No fake features:** unfinished buttons are disabled with a "Coming
  soon" tooltip; no placeholder code in paths that claim to work; no `any`.
- **Non-destructive:** source files are never modified; a project is a
  JSON `.k3y` file, saved/loaded via file download/upload in the browser
  (from Step 5).
- **Media / export plan (web, later steps):** decoding and preview via
  WebCodecs, export via FFmpeg.wasm — software-only in the browser, no
  hardware encoders (NVENC/QSV/AMF). That is the honest trade-off of
  web-only: zero install, slower export.

## Verification

- `npm run typecheck`, `npm run lint`, `npm test -- --run`, and
  `npm run build` pass (471 Vitest tests, including 10,000 fast-check
  fuzz iterations across 5 properties, `.k3y` round-trip + schema
  validation, autosave snapshot/restore, metadata probing with mocked
  elements, MIME/codec guesses, the IndexedDB cache round-trip
  (mocked backend) and budget enforcement (oldest-first eviction),
  thumbnail interval math, waveform peak computation from a synthetic
  buffer, drag-to-timeline placement, undoable import/relink commands,
  settings persistence + validation, shortcut rebind/conflict,
  diagnostic-log contents, error-boundary fallback, and WCAG contrast
  ratios for both themes).
- `npm run preview` + Playwright (`scripts/verify-step12.mjs`, 55/55
  checks): settings persist across reload and take effect (theme,
  Simple/Pro, autosave 30 s, cache 512 MB, hardware acceleration
  CPU); Play/pause rebound Space → P (Space stops working, P plays,
  the Shortcuts dialog shows P), a conflicting rebind is refused
  with a warning naming the owner, Reset to defaults clears rebinds;
  keyboard-only walkthrough (skip link is the first Tab stop and
  lands on the timeline, menu arrows + Escape, canvas arrows step
  one frame); 500-clip FPS re-measured (see below); a 20 s looped
  playback run at 38.0 fps with the audio clock; a 15 s autosave
  snapshot written while the page is open and offered after reload,
  Autosave Off writing no snapshot; cache usage reported (3.5 MB for
  one import), Clear empties it, and the cleared assets read Offline
  after reload + recovery; the error boundary renders its fallback
  and the downloaded `.log` contains the header, the settings
  summary, and the error; Try again restores the app; zero console
  errors. Screenshots: `docs/screenshots/step12-settings-1280x800.png`,
  `docs/screenshots/step12-settings-1920x1080.png`,
  `docs/screenshots/step12-shell-dark-1920x1080.png`,
  `docs/screenshots/step12-shell-light-1920x1080.png`,
  `docs/screenshots/step12-shell-light-1280x800.png`,
  `docs/screenshots/step12-shell-dark-1280x800.png`,
  `docs/screenshots/step12-error-boundary-1280x800.png`.
- `npm run preview` + Playwright (`scripts/verify-step7.mjs`, 29/29
  checks): picker import of a real generated 4K VP9/WebM test video
  (3840×2160, 5.008 s) shows the item in the Project panel with a
  real testsrc thumbnail, a Proxy badge, and `00:05` + `3840×2160`
  badges; indexing generates 6 thumbnails (1 per second), 256
  waveform peaks, and a 720p preview proxy; a real WAV import gets
  peaks and a waveform mini with no thumbnails or proxy; real
  `dragAndDrop` of the video onto V1 and the audio onto A1 adds one
  undoable clip each (Ctrl+Z removes them, Ctrl+Shift+Z ×2 brings
  them back); after reload + autosave recovery the 4K item still
  shows its thumbnail, peaks, and proxy with no Offline badge —
  everything restored from IndexedDB; **main-thread block during
  the 4K import: max 74 ms per chunk** (longtask; the full verify
  run measured 60 ms), under the 100 ms budget; zero console
  errors. Screenshots: `docs/screenshots/step7-imported-1280x800.png`,
  `docs/screenshots/step7-timeline-1280x800.png`,
  `docs/screenshots/step7-timeline-1920x1080.png`,
  `docs/screenshots/step7-persisted-1920x1080.png`. Step 6's check
  (`scripts/verify-step6.mjs`, 27/27) still covers the import flow:
  picker import of a real generated VP9/WebM test video
  (5.008 s, 1280×720, codec VP9) shows the item in the Project panel
  with `00:05` + `1280×720` badges and the `1280×720 · VP9` list-view
  line; drag-drop imports a second video (3.008 s, 640×360); Ctrl+Z
  removes an import and Ctrl+Shift+Z brings it back; after reload +
  autosave recovery both imports show Offline with Relink, and
  Relink re-picking the file clears the badge; an unsupported `.txt`
  file is skipped with a reason and adds no asset; zero console
  errors. Screenshots: `docs/screenshots/step6-imported-1280x800.png`,
  `docs/screenshots/step6-imported-1920x1080.png`,
  `docs/screenshots/step6-offline-1920x1080.png`. Step 5's check
  (`scripts/verify-step5.mjs`, 23/23) still covers save/open: edit →
  Ctrl+S downloads `Untitled Project.k3y` → reload → open the file → clip count (6) and all clip
  start/duration values identical; recovery prompt appears after a
  reload with unsaved edits, Recover restores the edited positions
  (dirty), Discard returns the seed project; a `schemaVersion: 99`
  file is rejected with an error toast and leaves the project
  untouched; zero console errors. Screenshots:
  `docs/screenshots/step5-file-menu-1280x800.png`,
  `docs/screenshots/step5-recovery-1280x800.png`. Step 4's check
  (`scripts/verify-step4.mjs`, 15/15) still covers the shell: drag a
  clip (store start 1,200,000 → 2,400,000 µs, exactly one history
  entry, title gains `*`), Ctrl+Z returns it (and clears `*`),
  Ctrl+Shift+Z moves it again, Ctrl+B splits the selected clip
  (V1 3 → 4 clips) and undo restores 3, theme toggle switches to
  light and persists across reload.
- **FPS (measured, headless Chromium, 500-clip mode, 1920x1080): 62 fps
  while mock-playing, 267 clips drawn per frame** (the visible slice
  only, out of 500 total — wider viewport than the Step 3 1280x800
  measurement of 166 drawn). Virtualization verified via
  `window.__k3ycutLastDrawnClips`. Re-measured in Step 12 at
  1280x800: max 62 fps over 4 s of sampling (samples 62, 58, 42, 42,
  36, 42, 42, 41 — sustained median of the last four: 42 fps;
  headless software rendering on a shared vCPU, and nothing in the
  frame path changed in Step 12). Playback re-measured in Step 12:
  38.0 fps over a 20 s looped run with the audio clock (Step 8
  measured 30.2 fps the same way), 5 dropped frames in the run.

See `WEB_TEST.md` for the exact commands to run on your own machine.

## License

MIT — see `LICENSE`. Third-party licenses: `THIRD_PARTY_NOTICES.md`.
