# K3yCut — Web Test (Step 12)

K3yCut is web-only. The only prerequisite is **Node.js 20+**
(<https://nodejs.org/>). No Rust, no MSVC Build Tools, no installer.

Run these commands from the `k3ycut` project folder (PowerShell on
Windows, or any terminal on macOS/Linux — the commands are the same).

## 1. Install dependencies

```powershell
npm install
```

Expected: installs without errors. (A `node_modules` folder appears.)

## 2. Typecheck, lint, tests, build

```powershell
npm run typecheck
npm run lint
npm test -- --run
npm run build
```

Expected: all four pass with no errors (471 Vitest tests, including
10,000 fast-check fuzz iterations, `.k3y` round-trip + schema
validation, autosave snapshot/restore, media probing with mocked
elements, MIME/codec guesses, the IndexedDB cache round-trip and
budget enforcement (oldest-first eviction), thumbnail interval math,
waveform peak computation from a synthetic buffer, drag-to-timeline
placement, undoable import/relink commands, settings persistence +
validation, shortcut rebind/conflict, diagnostic-log contents,
error-boundary fallback, WCAG contrast ratios for both themes, and
the Step 8 playback plan / transport / dropped-frame / aspect /
compositor unit tests, and the Step 9 export preset / pre-flight /
frame-sequencing / filename / WAV unit tests).

## 3. Run the web app

```powershell
npm run dev
```

Expected: Vite prints `Local: http://127.0.0.1:5173/` (or
`http://localhost:5173/`). Open that URL in any modern browser
(Chrome / Edge / Firefox).

You should see a dark professional editor shell (`#0B0C10`) — or a
light one (`#F2F3F5`) if your OS prefers light on first visit (the
theme toggle in the title bar switches it; your choice is remembered
in localStorage under `k3ycut:theme`):

- **Menu bar:** File Edit Clip Sequence Effects Captions View Help.
  Clicking a menu opens a dropdown; later-step items are greyed out
  with a "Coming soon — Step N" tooltip. File → New Project, Open
  Project…, Save (Ctrl+S), Save As… now work (Step 5). File → Import
  Media… (Ctrl+I) works too (Step 6): it opens a file picker for
  video/audio/image files. Edit → Undo/Redo/Duplicate/Delete and
  Clip → Split at Playhead work.
- **Title bar:** K3yCut wordmark, "Untitled Project" (a `*` appears
  after your first edit, and disappears again if you undo everything),
  Undo/Redo buttons (greyed out until there is something to undo),
  workspace tabs Edit | Color | Audio | Captions | Effects,
  aspect dropdown, Simple/Pro toggle, Sun/Moon theme toggle,
  cyan Export button (enabled — opens the export side panel,
  Step 9).
- **Project panel (left):** 7 tabs (Media | Audio | Text | Stickers |
  Effects | Transitions | Filters/LUTs). Media shows the 6 seed items
  labelled "Sample" plus anything you import (imported items first,
  with duration + resolution badges on the thumb, and a
  resolution/codec/size line in list view), a search box, an Import
  button, and a grid/list toggle. Drop video/audio/image files onto
  the panel to import them. Other tabs show honest empty states; the
  Audio tab notes that audio files import via the Media tab.
- **Program monitor (centre):** a live composited canvas (Step 8).
  With no clip under the playhead it reads "No clip at playhead";
  scrub onto a clip and the frame appears — real video for imported
  media, a generated "Sample frame" for the 6 seed items. Transport
  buttons, timecode, Fit/Quality/Fill dropdowns, In/Out/Loop buttons,
  and a stats line (Dropped / Presented / Drift / clock). Space
  plays and pauses for real; J/K/L shuttle; arrows step frames;
  I/O set in/out points. **There is no audio meter strip under the
  transport any more** — it was removed in Step 4 at the user's
  request, and the preview frame is taller for it. (The timeline's
  right-edge L/R meters are still there — they are part of the
  timeline, not the Program monitor.)
- **Inspector (right):** collapsible Video / Audio / Speed / Color /
  Animation sections. With no clip selected, the Transform fields
  show defaults, disabled, with "Select a clip on the timeline to
  edit its transform." Click a clip on the timeline and the fields
  show that clip's values — every change is undoable (Ctrl+Z).
  Transform fields still support drag-scrub on the label, typing,
  and double-click reset.
- **Timeline (bottom):** no "TIMELINE" header bar and no hint strip —
  the lanes got that space back. One slim toolbar row: tool buttons
  (Select V, Razor B, Hand H, Zoom Z), Snap/Ripple/Magnet toggles,
  Markers button, "500 clips" debug button, kind picker + "Track"
  button (adds an empty track), playhead timecode, zoom slider + Fit,
  maximise button. Track headers (starting T1/V2/V1/A1, unlimited —
  every drop adds its own new track) with eye/lock/mute/solo buttons —
  and a real canvas timeline: ruler with timecode ticks, coloured
  clips (filmstrip stripes on video, waveform on audio), a playhead
  with a triangle cap. Click a clip to select it (accent outline);
  drag the ruler to scrub. No scrollbar visuals anywhere in the app —
  wheel/touch/keyboard scrolling still works.
- **Status bar:** "Idle", "Ready", `1920×1080 · 30 fps`,
  "Web · browser", Reset layout button, `v0.1.0`.
- No console errors: press `F12` and check the Console tab is clean.

To stop the dev server, press `Ctrl+C` in the terminal.

## 4. Step 2 manual checklist

1. **Resize:** drag the dividers between Project / Program /
   Inspector, and the divider above the timeline. Panels resize.
2. **Collapse:** click the chevron in the Project or Inspector
   header — the panel collapses to a narrow icon rail; click the icon
   to expand it again.
3. **Maximise:** double-click any panel header (or its maximise
   button) — that panel takes the full area; double-click again (or
   the restore button) to bring the layout back.
4. **Persist:** resize a panel, then reload the page — the layout
   stays exactly as you left it (stored in localStorage under
   `k3ycut:layout:v1`). Switch workspace (e.g. Color) and reload —
   the workspace is remembered too.
5. **Simple/Pro:** click "Simple" in the title bar — the Color and
   Animation inspector sections and the audio meters disappear. Click
   "Pro" — they come back.
6. **Shortcuts:** press `B` — the Razor tool highlights. Press `V` —
   Select highlights. Press `S` — snapping toggles. Press `Ctrl+/`
   (or `?`) — the Shortcuts dialog opens, listing every shortcut with
   the step it arrives in. Press `J` — a toast says
   "Shuttle (reverse / stop / forward) — available in Step 8".
7. **Reset layout:** click "Reset layout" in the status bar — panels,
   workspace, and mode return to defaults.

## 5. Step 3 manual checklist (canvas timeline)

1. **Scrub:** drag across the ruler — the playhead follows your
   mouse and the timecode in the timeline toolbar updates.
2. **Select:** click a clip (e.g. "Interview A") — it gets an accent
   outline; click empty lane space to deselect.
3. **Move:** drag a clip left/right along its track — it slides and
   stops at its neighbours (clips never overlap). With Snap on, the
   clip edge snaps to the playhead and to other clip edges.
4. **Trim:** hover a clip edge until the cursor turns into ↔, then
   drag — the clip shortens/lengthens; it never goes below one frame
   or past its neighbour. Press `Ctrl+Z` — the trim undoes. Press
   `Ctrl+Shift+Z` (or `Ctrl+Y`) — it comes back. The title bar shows
   `Untitled Project*` while an edit is un-undone.
5. **Zoom:** `Ctrl+Wheel` over the timeline zooms in/out around the
   cursor; `+`/`-` and the zoom slider do the same; `\` or the Fit
   button zooms the whole timeline into view.
6. **Scroll:** wheel scrolls the tracks vertically; `Shift+Wheel`
   (or a horizontal scroll) moves through time.
7. **Mock play:** press `Space` — the playhead advances in real time
   and a "Mock play — Step 8" chip appears; press `Space` again to
   pause. `←`/`→` step one frame, `Shift+←`/`→` step one second,
   `Home`/`End` jump to start/end. No sound or video plays — that is
   Step 8.
8. **Markers:** press `M` — a yellow marker flag appears on the
   ruler at the playhead.
9. **500 clips:** click the "500 clips" button in the timeline
   toolbar — the lanes fill with 500 small clips and an FPS counter
   appears top-right of the timeline (and in the status bar). A
   "Debug dataset" chip appears in the Timeline header: this dataset
   is a stress test, not a project — it bypasses the store, so split/
   delete/duplicate show an honest toast instead of editing it.
   Press `Space` to mock-play or drag the ruler to scrub: the counter
   should stay at 60 fps (measured 62 fps in headless Chromium on
   the dev machine). Click "500 clips" again to go back to the 6
   base clips.

## 6. Step 4 manual checklist (project model + undo/redo + theme)

1. **Undo/redo:** drag any clip, then press `Ctrl+Z` — it returns
   exactly. Press `Ctrl+Shift+Z` — it moves again. The Undo/Redo
   buttons in the title bar do the same, and grey out when there is
   nothing to undo/redo. Edit → Undo/Redo in the menu bar work too.
2. **Split:** click a clip to select it, drag the ruler so the
   playhead sits inside the clip, press `Ctrl+B` — the clip splits
   into two at the playhead. `Ctrl+Z` joins it back. Clicking a clip
   with the Razor tool (B) splits it at the clicked point.
3. **Delete / duplicate:** select a clip, press `Delete` — it is
   gone; `Ctrl+Z` brings it back. `Shift+Delete` ripple-deletes
   (later clips on the same track close the gap). `Ctrl+D` duplicates
   the selected clip right after the original.
4. **Inspector:** select a clip, change Pos X or Opacity in the
   Inspector — the change applies to that clip and `Ctrl+Z` reverts
   it. Drag-scrub a field quickly: the whole drag is one undo step.
   With nothing selected the Transform fields are disabled.
5. **Dirty flag:** the title starts as `Untitled Project` (no `*` —
   nothing edited yet). After any edit it reads `Untitled Project*`.
   Undo every edit and the `*` disappears. Press `Ctrl+S` (Step 5) —
   a `.k3y` file downloads and the `*` disappears. Edit again — the
   `*` comes back. Undo back to the saved state and the `*` clears
   again; undo one step further (past the save point) and the `*`
   returns, because the project no longer matches the saved file.
6. **Light theme:** click the Sun icon in the title bar — the whole
   shell turns light (white panels, dark text, dark-cyan accent).
   Check: every label is readable, panel borders are visible, the
   timeline clips and playhead are clearly visible on the light
   lanes. Reload the page — the light theme stays. Click the Moon
   icon to go back to dark. On a first visit with no saved choice,
   the theme follows your OS setting; after that, your choice wins.
7. **Program monitor:** confirm there is no audio meter strip under
   the transport buttons any more, and the black preview frame is
   taller than it was in Step 3. The timeline's right-edge L/R
   meters are still there (they belong to the timeline).

## 7. Step 5 manual checklist (save / open / autosave / recovery)

1. **Save:** drag any clip, then press `Ctrl+S` — your browser
   downloads `Untitled Project.k3y` and the `*` disappears from the
   title. (If your browser asks where to save, pick any folder.)
2. **Save As:** drag another clip, then File → Save As… — a `.k3y`
   downloads again and the `*` clears. File → Save now re-downloads
   under the same name without asking again (in the browser the file
   always downloads; there is no native "Save" dialog on the web).
3. **Reopen (the identity check):** reload the page, then File →
   Open Project… and pick the `.k3y` you just saved. Every clip is
   back exactly where you left it — same clips, same positions,
   same durations — and the title has no `*`. Open the file in a
   text editor if you like: it is plain JSON with `"schemaVersion": 1`.
4. **Bad file:** make a copy of the `.k3y`, change
   `"schemaVersion": 1` to `99`, and open that copy — a toast says
   "Could not open … Unsupported schema version 99" and your project
   is untouched. A file that is not valid JSON is rejected the same way.
5. **New Project:** File → New Project with unsaved edits asks
   "Start a new project? Any unsaved changes will be lost." — Cancel
   keeps your edits; OK gives you an empty project (4 empty tracks,
   no clips) with a clean title.
6. **Autosave + recovery:** drag a clip (title shows `*`), then
   close the tab *without* saving and reopen the app. A "Recover
   autosave?" dialog appears, naming the project and the time of the
   autosave. Click **Recover autosave** — the dragged clip is back
   where you left it, and the title shows `*` (recovered, not saved
   yet). Press `Ctrl+S` to keep it. Repeat the close-without-saving
   test, but click **Discard autosave** this time — the dialog closes
   and you get the fresh seed project.
7. **No false prompt:** save with `Ctrl+S`, then reload — no recovery
   dialog appears, because the save already captured the state.
8. **Undo of an open:** open a `.k3y` file, then press `Ctrl+Z` —
   the project you had before the open comes back (opening is an
   undoable command) and the title shows `*`; `Ctrl+Shift+Z` brings
   the opened file back and the `*` clears.

## 8. Step 6 manual checklist (media import)

1. **Import with Ctrl+I:** press `Ctrl+I` — a file picker opens.
   Pick any video (MP4/WebM/MOV), audio (MP3/WAV/FLAC), or image
   (PNG/JPG/WebP) file. It appears at the top of the Media tab with
   a duration badge (`MM:SS`) and, for video/images, a resolution
   badge (`1920×1080`). The title gains a `*` (the import is an edit).
2. **Metadata is real:** click the list-view button — the item shows
   a line like `1280×720 · H.264 · 18.1 MB` (video) or
   `MP3 · 2 ch · 44.1 kHz · 3.0 MB` (audio). The codec is a *guess*
   from the file type, and fps is not shown — the browser does not
   expose a frame rate, so it is left blank rather than faked.
3. **Drag-and-drop:** drag a media file from your file manager and
   drop it onto the Project panel — the panel highlights while you
   drag, and the file imports the same way. A toast confirms the
   import; a file that is not media (e.g. a `.txt`) is skipped with
   a toast saying why, and nothing breaks.
4. **Grid/list + search:** the grid/list toggle switches the layout
   for imported items as well as samples; typing in the search box
   filters by file name. The 6 seed items stay labelled "Sample".
5. **Undo an import:** press `Ctrl+Z` right after importing — the
   item disappears. Press `Ctrl+Shift+Z` — it comes back.
6. **Reload keeps the media (IndexedDB cache, Step 7):** import a
   file, then reload the page (and Recover the autosave if asked).
   The imported item is still listed with its real thumbnail (or
   waveform mini for audio) and NO Offline badge — the file bytes
   and the generated thumbnails/peaks/proxy live in IndexedDB now,
   so a reload restores them. (If you clear the browser's site data
   first, the item shows Offline with a Relink button instead —
   Relink re-picks the file and re-indexes it. Saving a `.k3y` still
   keeps the metadata only, never the file bytes.)
7. **Save keeps the metadata:** import a file, press `Ctrl+S`, open
   the `.k3y` in a text editor — the asset is there with its
   duration, resolution, and codec. Reopen that `.k3y` in the same
   browser and the item is restored from the IndexedDB cache (no
   Relink needed); in a fresh browser/profile it shows Offline until
   you Relink it.

> **Note for the VM / headless-Chromium check:** the Playwright
> verification uses VP9/WebM test videos because the headless
> Chromium in this VM cannot decode H.264 (`DEMUXER_ERROR_NO_SUPPORTED_STREAMS`),
> so an MP4 import fails there. On a real desktop browser
> (Chrome/Edge/Firefox on Windows) MP4/H.264 imports normally — the
> probe uses the browser's own `<video>` element, so whatever your
> browser can play, K3yCut can import. Generate a WebM test video
> with:
> `ffmpeg -f lavfi -i testsrc=duration=5:size=1280x720:rate=30 -f lavfi -i sine=frequency=440:duration=5 -c:v libvpx-vp9 -pix_fmt yuv420p -b:v 0 -crf 30 -c:a libopus -shortest test.webm`

## 9. Step 7 manual checklist (thumbnails / waveforms / proxies / drag-to-timeline)

1. **Import a video and watch it index:** import a video (Ctrl+I).
   A progress bar appears on the item in the Project panel while it
   indexes (thumbnails → waveform → proxy), and the status bar shows
   the running job with a %. The panel tile fills in with a real
   thumbnail as frames are captured — a timeline clip of the same
   asset shows the filmstrip too. Press the × on the item (or the
   job in the status bar) to cancel indexing: the job stops and the
   item keeps whatever was generated so far.
2. **Waveform for audio:** import an audio file (WAV/MP3). It gets a
   waveform mini in the panel tile and, once dragged to the timeline,
   a real waveform on the A1 clip. It never gets thumbnails or a
   proxy — audio has no picture.
3. **Proxy badge (4K/HEVC only):** import a 4K video (or an HEVC
   one). The item shows a "Proxy" badge — hover it: the tooltip says
   the proxy is a downscaled still, not a re-encoded video. A 1080p
   H.264 video gets no Proxy badge. The panel tile for a 4K item
   shows the 720p proxy still instead of the 96px thumb.
4. **Drag to the timeline:** drag an imported video from the Project
   panel onto the V1 lane — a clip appears there with the real
   filmstrip. Drag an audio file onto A1 — a clip appears with the
   real waveform. Dragging onto the wrong kind of track (video onto
   A1) does nothing. Press Ctrl+Z — the dropped clip disappears;
   Ctrl+Shift+Z brings it back.
5. **Reload restores everything:** with imported media indexed,
   reload the page (Recover the autosave if asked). The items still
   show their thumbnails/waveform minis/Proxy badges and the timeline
   clips still show the real filmstrip/waveform — no Offline badge,
   no Relink needed. (See step 6 of §8 for the cleared-storage case.)
6. **No freeze on a 4K import:** import a 4K clip and keep using the
   app while it indexes — scrub the timeline, switch panels. The UI
   stays responsive; indexing runs in the background. (In this VM's
   headless Chromium a 5 s 4K clip takes a few seconds to index —
   software VP9 decoding — but the longest single main-thread block
   measured is ~74 ms.)

> **Notes for the VM / headless-Chromium check:** the waveform
> **Web Worker does not run there** — this headless Chromium exposes
> no Web Audio API in workers at all, so the main-thread
> `decodeAudioData` fallback decodes instead. The worker path is
> implemented and unit-tested; on desktop Chrome 110+ it runs in the
> worker — check `usedWorker` in `window.__k3ycutMediaDebug()`.
> The 4K thumbnail seeks are also slow in software decoding (a 5 s
> clip takes a few seconds to index); on a desktop with hardware
> decoding they are fast. Generate a 4K WebM test video with:
> `ffmpeg -f lavfi -i testsrc=duration=5:size=3840x2160:rate=30 -f lavfi -i sine=frequency=660:duration=5 -c:v libvpx-vp9 -pix_fmt yuv420p -b:v 0 -crf 30 -c:a libopus -shortest test-4k.webm`

## 10. Step 8 manual checklist (playback)

1. **Play a real clip:** import a video (Ctrl+I), drag it onto V1,
   click the ruler inside the clip to move the playhead there. The
   Program monitor shows the video frame. Press Space — it plays
   with sound (the audio comes from the file, mixed through Web
   Audio; the video follows the audio clock). Press Space again to
   pause. The timecode, the timeline playhead and the monitor stay
   in step, and the stats line under the transport shows Dropped /
   Presented / Drift / "Audio clock".
2. **Sample clips play as generated frames:** press Home, then Space
   with the seed project (no imports). The monitor shows the
   deterministic "Sample frame" for each seed clip — coloured bars
   drifting with time, the clip name and a frame counter — and the
   V2 overlay draws over V1. These are generated frames, not video:
   the canvas says "Sample frame" on them.
3. **J/K/L shuttle:** while playing, press L — the badge reads 2×,
   then 4× on the next L. Press K — playback stops. Press J — it
   plays backwards (−1×, then −2×, −4× on repeated J). Reverse is
   video-only (no sound backwards — audio buffers cannot play in
   reverse). Press Space to return to 1×.
4. **Frame step / Home / End:** pause, press → — the playhead lands
   on the next frame boundary (00:00:00:01, :02 …). Shift+→ steps a
   whole second. Home goes to 00:00:00:00, End to the end of the
   project.
5. **In/out + loop:** scrub somewhere mid-clip, press I (the In
   button lights up; the timeline shades everything before it).
   Scrub ~10 s further, press O (the range after it is shaded too).
   Turn Loop on (Repeat button) and press Space — playback loops
   inside the range and never leaves it. Clear removes the points.
6. **Aspect switcher:** use the aspect dropdown in the title bar
   (16:9 / 9:16 / 1:1 / 4:5 / 21:9). The monitor canvas re-frames:
   9:16 is a tall canvas with the 16:9 frame letterboxed inside it.
   The Fill dropdown under the monitor switches the letterbox bands
   between a blurred copy of the frame (default) and a solid colour.
7. **Transform gizmos:** click a clip on the timeline to select it —
   a cyan outline with corner handles appears on the monitor.
   Drag inside the outline: the clip moves (watch Pos X/Y in the
   Inspector). Drag a corner handle: the clip scales. Press Ctrl+Z:
   the drag undoes in one step.
8. **Scrubbing stays responsive:** while a clip plays, drag the
   timeline ruler back and forth — the monitor follows within a
   frame or two, and the playhead never sticks.

> **Measured run (honest scope):** the spec's "5 minutes in sync"
> was verified as a **60-second measured run**, not 5 minutes — see
> `scripts/verify-step8.mjs` (looped over a 10 s in/out range, real
> 30 s 1080p VP9 + WAV, multi-track V1/A1/V2). In this VM's headless
> Chromium it presented 1,863 frames at 30.2 fps with 117 gap-drops
> and 47 stale frames (software rendering; a desktop GPU browser
> should do the same or better), max steady-state video drift
> 79.5 ms (the engine corrects drift above 80 ms), audio clock as
> master. If you run it on your PC, expect the same or better —
> paste the `MEASURED RUN` line the script prints.

## 11. Step 9 manual checklist (export)

1. **Open the panel:** click the cyan **Export** button in the title
   bar (or File → Export…, or Ctrl+E). The export side panel slides
   in on the right: presets (YouTube 1080p / 4K / Vertical 9:16 /
   GIF / Audio only), codec/container, frame rate, quality, range,
   cover-frame picker, pre-flight, and the Export button.
2. **GIF is honestly disabled:** the GIF card is greyed out and says
   "GIF export needs a dedicated encoder — coming later." It cannot
   be selected — there is no GIF encoder bundled, and none is faked.
3. **Pre-flight:** with the seed project (6 sample clips) the panel
   says "Ready". Start a new project (File → New Project) with an
   empty timeline and open the panel — it reports "Timeline is empty"
   and the Export button is disabled. Import a file, then undo the
   import (Ctrl+Z) so the asset goes offline, and open the panel —
   it names the offline file and blocks the export.
4. **Export a real project:** import a video and an audio file
   (Ctrl+I), drag the video onto V1 and the audio onto A1, scrub
   into the video clip, press I, step ~3 s further (Shift+→ ×3),
   press O. Open the export panel, pick **In–Out range** (the
   summary reads "90 frames · ~3.0 s to render"), keep YouTube
   1080p, and press **Export YouTube 1080p**. A progress bar shows
   percent, fps, ETA and frames rendered; the file downloads when it
   finishes (~3–4 s for a 3 s range).
5. **Verify the file:** the done panel names what was actually
   delivered — in Chrome/Edge this is **MP4 (browser codecs)**:
   an MP4 container holding VP9 video + Opus audio (this browser's
   MediaRecorder offers bare `video/mp4`; it does not offer H.264,
   so no H.264 is claimed). Play the downloaded file in any player:
   it is 1920×1080, ~3 s long, and has sound. The done panel also
   shows the duration read back from the file, the size, frames
   rendered, and time taken.
6. **Cover frame:** move the cover slider (or press "Use playhead")
   — the preview thumbnail re-renders from the timeline at that
   time. After the export, "Download cover PNG" saves the frame as a
   separate PNG.
7. **Cancel:** start a full-timeline export, then press **Cancel
   export** — the panel returns to idle and no file is downloaded;
   no partial file is left behind.
8. **Audio-only:** pick the **Audio only** preset and export — a
   `.wav` downloads (48 kHz 16-bit stereo PCM, the timeline mix, no
   video). It renders offline, so it finishes faster than real time.
9. **Codec choice:** the codec dropdown lists only what this
   browser's MediaRecorder actually accepts. Picking "WebM (VP9 +
   Opus)" exports a `.webm` instead — note that WebM files from
   MediaRecorder carry no duration metadata (players show no total
   time), which is why MP4 is the default where the browser offers
   it.

> **Measured export (honest scope):** `scripts/verify-step9.mjs`
> (3-clip, 2-track project, real 30 s 1080p VP9 + WAV, 3 s in/out
> range) exports an MP4 (VP9 1920×1080 + Opus, 2.95 s read back,
> ~100 KB) that loads and plays in a fresh page, with 90/90 frames
> presented at ~9 ms per composited draw. The software VP9 encoder
> in this VM sustains only ~12 distinct frames per second in the
> file (36 frames in 2.95 s) — the duration and audio are exact,
> but motion is choppy here; a desktop browser with hardware
> encoding should hold 30 fps. The first seek-driven render loop
> was measured at ~200 ms/frame and stretched a 3 s recording to
> ~18 s, so the loop now plays sources continuously at 1× (like the
> preview) and draws the plan for the clock time — see
> `src/export/exporter.ts`.

## 12. Step 10 manual checklist (creative tools)

1. **Keyframes:** select a clip on V1. In the Inspector, expand
   **Animation**, pick a property (Opacity), and press
   **◆ Add at playhead**. A keyframe row appears (time + value +
   curve). Scrub the playhead forward, press "Add at playhead"
   again, and set the second value lower (e.g. 20). The preview
   fades as you scrub between the two times. The keyframes also
   show as diamonds on the clip's bottom edge in the timeline —
   click one to select it (white fill), drag it to move it (the
   value previews live, one undo step on release).
2. **Curve editor:** in a keyframe row, change the curve dropdown to
   **CubicBezier** — four number fields (x1/y1/x2/y2) and an SVG
   curve preview appear. Change the values; the animation between
   that keyframe and the next follows the curve. Linear / EaseIn /
   EaseOut are in the same dropdown.
3. **Speed / reverse / freeze:** with a clip selected, expand
   **Speed**. Drag **Rate** to 200 — the clip plays at 2× (the
   speed point is listed under "Speed points"). Tick **Reverse
   clip** — the clip's picture plays backwards (note: its audio
   still plays forward from the reversed source time — Web Audio
   buffers cannot play backwards). Tick **Freeze frame** — the
   picture holds its first frame while the clip plays.
4. **Text:** open the Project panel's **Text** tab and press
   **+ Add title clip** — a 5 s title lands on T1 at the playhead
   and is selected. In the Inspector's **Text** section, type a
   title, set the font size and colour, add a stroke and a
   background pill, and pick an animation preset (Typewriter / Pop
   / Slide / Bounce). The title renders in the Program monitor with
   the preset animating from the clip start.
5. **Transitions:** open the **Transitions** tab, pick a duration
   (0.5/1/2 s), select the left clip of a pair on the same track,
   and press **Add** next to **Dissolve** (or Wipe / Slide / Flash /
   Zoom Blur). Scrub to the boundary between the two clips — the
   outgoing clip blends into the incoming one. **Glitch** is greyed
   out with its reason: it needs per-slice displacement the Canvas
   2D compositor cannot do faithfully.
6. **Adjustments:** select a clip, expand **Color** in the
   Inspector, and drag **Exposure** up — the frame brightens.
   Contrast and Saturation work the same way. The adjustments are
   an effect on the clip, so Ctrl+Z removes them.
7. **.cube LUT:** open the **Filters/LUTs** tab, press
   **Import .cube LUT…**, and pick a `.cube` file — the LUT is
   listed under "LUTs in this project" and applied to the selected
   clip ("…applied to …"). The frame changes colour immediately.
   Save the project (Ctrl+S) and reopen it — the LUT is still
   there, because the raw `.cube` text is stored in the `.k3y`
   file. A broken `.cube` (wrong value count, 1D LUT, size over 33)
   is rejected with the parse reason.
8. **Preview = export:** set an in/out range over a LUT'd or
   transitioned section and export it — the downloaded file shows
   the same effect as the preview (same compositor path). Verified
   automatically by `scripts/verify-step10.mjs` (21/21): keyframed
   fade, LUT change, Dissolve midpoint, and a preview-vs-export
   frame match (mean abs diff 13.3 on a 0–255 scale).

## 13. Step 11 manual checklist (local AI)

Needs internet on first use: the AI library and the two models
download once from jsDelivr / the Hugging Face Hub and are then
cached by the browser. Nothing is uploaded — audio, video and text
stay on the machine.

1. **Captions panel:** press the timeline toolbar's **Auto-Captions**
   button (or Captions → Auto-Captions…). The **Captions & AI**
   panel opens on the right with five sections: Auto-Captions,
   Subtitles (.srt / .vtt), Beat Detection, Background Removal —
   experimental, and Models. With no clip on the timeline, Generate
   is disabled and the panel says no clip has a file yet.
2. **Whisper auto-captions:** import a video or audio file with
   speech, drop it on V1/A1, open the panel, pick the clip in
   **Source clip**, leave **Whisper tiny** selected and press
   **Generate captions**. The first run downloads ~43 MB (progress
   bar + file name, Cancel works) and then transcribes — expect
   roughly real-time-or-slower on a laptop CPU. The result line
   names the engine ("from Whisper tiny (transformers.js)") and
   caption clips appear on T1 at the clip's time, white text with
   stroke/shadow. Select one: in the Inspector's Text section you
   can edit its words, size and style. One run is one undo step
   (Ctrl+Z removes all its clips). Tiny-model quality: it mishears
   uncommon words (in testing, "K3yCut. Automatic" came back as
   "K3U.com.matic") — that is the model, not a bug.
3. **Dictate:** pick **Dictate (microphone)** — this is the Web
   Speech API, live only: speak while it listens and each finished
   phrase becomes a caption at the playhead. It cannot transcribe a
   file. It needs a microphone and a browser speech service; where
   either is missing the option is disabled or starting it shows
   the service error.
4. **Transcript fallback:** pick **Transcript (manual timing)**,
   paste a few sentences and press Generate. The words are timed
   across the clip by word count and placed as caption clips — the
   panel labels this "manual timing", never recognition.
5. **Subtitles round-trip:** press **Import .srt / .vtt** and pick
   an `.srt` file — its cues land on T1 at their times. Press
   **Export .vtt** (or **Export .srt**): the downloaded file
   contains only the caption clips (titles you added by hand are
   left out) with the cue text and timestamps.
6. **Beat detection:** select an audio clip with a clear beat,
   press **Detect beats**. The panel reports the BPM, marker count
   and confidence (e.g. "123.0 BPM · 16 beat marker(s)"). The
   markers draw as small ticks on the timeline ruler with faint
   dotted lines. With **Snap** on, dragging a clip edge or a clip
   snaps to the nearest beat marker like it snaps to clip edges.
7. **Background removal (experimental):** select a video clip with
   a person in frame, open the panel and press **Download** next to
   the background model if it is not downloaded yet (first run
   downloads ~7 MB; the device it loaded on — wasm CPU or WebGPU —
   is shown). Press **Apply to selected clip** — the clip gains a
   `bg-remove` effect. Play the clip: masks compute in the
   background (one per half-second of source time) and the person
   stays while the background drops out. **Remove** takes the
   effect off. Quality on real people was not verified in the
   cloud VM (its test media has no person in frame) — judge it on
   real footage. If a model download stalls past 120 s (background
   removal) or 180 s (Whisper), the panel reports a timeout error
   instead of hanging — press Download again to retry.
8. **Models:** the Models section lists both models with status,
   progress, Download and Cancel. Cancel stops waiting; a download
   already in flight may finish in the background and the next
   attempt reuses it. Verified automatically by
   `scripts/verify-step11.mjs` (31/31): Whisper captions from a
   real speech clip, 120 BPM beat detection, `.srt`/`.vtt`
   round-trip, transcript fallback, and MODNet masks computed and
   applied on real frames (wasm CPU).

## 14. Step 12 manual checklist (release — final)

This is the release checklist: settings, error boundary, diagnostics,
accessibility, and the performance re-measure. The automated run
(`node scripts/verify-step12.mjs`, 55/55 checks) covers the same
ground end to end — do this list when you want to see it yourself.

1. **Settings persist and take effect.** Click the gear in the title
   bar. Change the theme to Light — the whole shell turns light at
   once. Change Mode to Simple — the advanced Inspector sections and
   the audio meters hide. Set Auto-save to 30 seconds and Media cache
   size to 512 MB. Reload the page: all four choices are still there
   (theme, mode, interval, cache size). Change them back if you like
   — the title-bar theme and Simple/Pro toggles write to the same
   settings.
2. **Autosave interval.** With the interval at 15 seconds, make an
   edit (import a clip, or move one), wait 17 seconds, reload: the
   "Recover autosave?" dialog appears. Recover, then press Ctrl+S
   (the project is clean and the snapshot is cleared). Set the
   interval to Off, make another edit, reload: no recovery dialog
   appears — Off really means no snapshots. Set it back to 60 s.
3. **Shortcut rebind.** In Settings → Keyboard shortcuts, click the
   Play / pause shortcut, press `P`: the row now shows `P`. Press
   Space — nothing plays. Press `P` — playback starts. Open the
   Shortcuts dialog (Ctrl+/) — Play / pause shows `P`. Now click the
   Add marker shortcut and press `P` again: a warning appears —
   "Already used by "Play / pause" — not changed" — and the marker
   shortcut is untouched. Press Reset to defaults, then Space plays
   again.
4. **Cache budget.** Import a video, wait for indexing to finish,
   open Settings: the Media cache size section reports real usage
   ("Using ~3.5 MB across 1 asset(s)"). Press Clear media cache —
   usage drops to 0 B. Reload, recover the autosave: the imported
   asset now shows an Offline badge with Relink. (The cache budget
   itself evicts the same way automatically when the cache grows
   past the size you set — oldest cached assets first.)
5. **Diagnostic log.** In Settings → Diagnostics, press Download
   diagnostic log: a `k3ycut-diagnostics-*.log` file downloads. Open
   it — the header names the app version, browser, and your settings
   summary, followed by the recorded entries. Nothing in it leaves
   your machine unless you attach it to a bug report.
6. **Error boundary (automatic check only).** There is no button that
   breaks the app on purpose: the boundary is proven by the
   automated script, which triggers a render error through the
   debug handle and checks the "Something went wrong" fallback, the
   downloadable log containing the error, and Try again restoring
   the app. If a real render error ever happens, that fallback is
   what you will see.
7. **Keyboard-only walkthrough.** Reload, press Tab once: the first
   stop is the "Skip to timeline" link — press Enter and focus lands
   on the timeline. Tab to the menu bar (or click File first, then
   use the keyboard): ArrowRight moves between menus, ArrowDown
   opens a menu on its first item, ArrowUp/ArrowDown move inside it,
   Escape closes it and returns focus to the menu button. Tab to the
   timeline canvas (it has a visible accent focus ring) and press
   ArrowRight: the playhead steps one frame.
8. **Performance re-measure.** Press the "500 clips" debug button in
   the timeline toolbar, press Space, and watch the fps counter in
   the status bar: it reads 62 fps at first (the Step 3 number) and
   settles around 40–42 fps in headless Chromium over a few seconds
   — software rendering on a shared vCPU; the frame path was not
   changed in Step 12. For playback: import a clip, drop it on V1,
   set a 5 s in/out loop around it, enable Loop, press Space for
   20 s — the status bar's "Presented" counter should climb at
   roughly 30–38 fps with only a handful of dropped frames (the
   automated run measured 38.0 fps, 5 dropped).
9. **Final shell, both themes.** Switch to the light theme and look
   at the whole shell at 1280×800 and 1920×1080, then back to dark:
   panels, text, and controls stay readable in both; nothing
   overlaps, no text sits on a face or a clip. Screenshots from the
   automated run: `docs/screenshots/step12-settings-1280x800.png`,
   `docs/screenshots/step12-shell-dark-1920x1080.png`,
   `docs/screenshots/step12-shell-light-1280x800.png`,
   `docs/screenshots/step12-error-boundary-1280x800.png`.

## 15. Audit fix — full tool audit (2026-12-08)

The user reported two bugs ("no clip delete button", "no sound") and
asked for every tool to be checked. The audit script is
`scripts/audit-full.mjs` — run it against the preview server
(`npm run build`, then `npm run preview -- --port 4173 --strictPort`,
then `node scripts/audit-full.mjs`). It drives the real app in
headless Chromium with real media (an ffmpeg VP9+Opus video with a
440 Hz sine, a 440 Hz WAV tone, a 120 BPM click track, a 4K clip, a
`.cube` LUT and a `.srt` file) and prints one line per check plus a
summary. Final run (audit-full23): **202 checks — 200 PASS, 1 MOCK,
1 NOT VERIFIED, 0 FAIL, zero console/page errors.**

Result meanings: **PASS** — verified in the browser. **MOCK** —
deliberately mock by design, labelled as such in the UI. **NOT
VERIFIED** — deliberately not attempted (the 43 MB Whisper model was
not downloaded in-session, per the audit brief).

| Area | Check | Result |
| --- | --- | --- |
| Shell | Preview server serves the app | PASS |
| Shell | App shell renders (menu bar + panels) | PASS |
| Shell | Menu bar has all 8 menus | PASS |
| Menus | Edit > Duplicate disabled with honest reason (no selection) | PASS |
| Menus | Edit > Delete disabled with honest reason (no selection) | PASS |
| Menus | Edit > Ripple Delete disabled with honest reason (no selection) | PASS |
| Menus | Clip > Split disabled with honest reason (no selection) | PASS |
| Menus | Clip > Speed… is NOT a fake 'Coming soon' (speed exists in Inspector) | PASS |
| Menus | Effects > Add Effect… is NOT a fake 'Coming soon' (exists in Project panel tabs) | PASS |
| Menus | Effects > Transitions… is NOT a fake 'Coming soon' (exists in Project panel tabs) | PASS |
| Menus | Edit > Duplicate enabled with a selection | PASS |
| Menus | Edit > Delete enabled with a selection | PASS |
| Menus | Edit > Ripple Delete enabled with a selection | PASS |
| Menus | Clip > Split enabled with a selection | PASS |
| Menus | File > Export… opens the export panel | PASS |
| Menus | Help > About shows version toast | PASS |
| Menus | View > Shortcuts… opens shortcuts dialog | PASS |
| Title bar | Title-bar Undo disabled with empty history | PASS |
| Title bar | Title-bar Redo disabled with empty history | PASS |
| Title bar | Workspace tabs present (Edit/Color/Audio/Captions/Effects) | PASS |
| Title bar | Workspace tab Color selects | PASS |
| Title bar | Workspace tab Audio selects | PASS |
| Title bar | Workspace tab Captions selects | PASS |
| Title bar | Workspace tab Effects selects | PASS |
| Title bar | Workspace tab Edit selects | PASS |
| Title bar | Title-bar aspect 9:16 re-frames monitor (tall canvas) | PASS |
| Title bar | Aspect back to 16:9 | PASS |
| Title bar | Simple mode hides Color inspector section | PASS |
| Title bar | Simple mode hides Animation inspector section | PASS |
| Title bar | Simple mode hides timeline audio meters | PASS |
| Title bar | Pro mode shows Color inspector section | PASS |
| Title bar | Pro mode shows Animation inspector section | PASS |
| Title bar | Theme toggle persists across reload | PASS |
| Title bar | Title-bar Export button opens export panel | PASS |
| Project panel | Project tab Media renders | PASS |
| Project panel | Project tab Audio renders | PASS |
| Project panel | Project tab Text renders | PASS |
| Project panel | Project tab Stickers renders | PASS |
| Project panel | Project tab Effects renders | PASS |
| Project panel | Project tab Transitions renders | PASS |
| Project panel | Project tab Filters/LUTs renders | PASS |
| Project panel | Project Media tab lists items | PASS |
| Project panel | Project search filters by name | PASS |
| Project panel | Project search with no match shows zero items | PASS |
| Project panel | List view toggles (items still listed) | PASS |
| Project panel | Grid view toggles back | PASS |
| Settings | Settings panel opens | PASS |
| Settings | Settings: autosave interval set to 15 s and stored | PASS |
| Media | File > New Project empties the timeline | PASS |
| Media | Import real VP9+Opus WebM (8 s, 1280x720) | PASS |
| Media | Thumbnails generated for imported clip | PASS |
| Media | Waveform peaks computed for imported clip | PASS |
| Media | No proxy for 720p clip (proxy is 4K/HEVC-only by design) | PASS |
| Media | 720p proxy preview captured for a 4K clip | PASS |
| Media | Media list shows the imported asset | PASS |
| Media | Drag asset to timeline creates a clip | PASS |
| Program monitor | Program canvas is live (no 'No clip loaded') | PASS |
| Program monitor | Playback stats line renders | PASS |
| Program monitor | Go to start moves playhead to 0 | PASS |
| Program monitor | Play button starts playback | PASS |
| Program monitor | Audio status line shows playing | PASS |
| Program monitor | Pause button pauses | PASS |
| Program monitor | Space starts playback | PASS |
| Program monitor | Space pauses playback | PASS |
| Program monitor | Next frame steps forward one frame | PASS |
| Program monitor | Previous frame steps back to the previous frame boundary | PASS |
| Program monitor | Go to end moves playhead to timeline end | PASS |
| Program monitor | L starts forward shuttle 1x | PASS |
| Program monitor | L again → 2x | PASS |
| Program monitor | K stops shuttle | PASS |
| Program monitor | J starts reverse shuttle -1x | PASS |
| Program monitor | I sets in point at playhead | PASS |
| Program monitor | O sets out point ~2 s after in | PASS |
| Program monitor | Loop toggle enables looping | PASS |
| Program monitor | Clear in/out removes the range | PASS |
| Program monitor | Monitor Fit dropdown (title says 'visual only in Step 2') | MOCK |
| Program monitor | Monitor Quality 1/2 halves the offscreen render size | PASS |
| Program monitor | Monitor Quality back to Full restores 960px | PASS |
| Program monitor | Fullscreen is NOT labelled 'Coming soon' | PASS |
| Inspector | Selected clip shows a transform gizmo | PASS |
| Inspector | Gizmo drag moves the clip (transform changes) | PASS |
| Inspector | Ctrl+Z undoes the gizmo drag | PASS |
| Inspector | Inspector Video section shows Pos X scrub field | PASS |
| Inspector | Transform drag-scrub changes Pos X | PASS |
| Inspector | Double-click resets Pos X to 0 | PASS |
| Inspector | Opacity input changes the clip | PASS |
| Inspector | Blend mode changes the clip | PASS |
| Inspector | Volume 0 → master gain 0 while playing | PASS |
| Inspector | Volume 0 → analyser silent | PASS |
| Inspector | Volume back to 100 → master gain 1 while playing | PASS |
| Inspector | Pan -100 accepted by the Inspector (engine applies it live to its StereoPanner) | PASS |
| Inspector | V1 (video) track HAS a mute button for its audio | PASS |
| Inspector | Speed Rate 200 applies to the clip | PASS |
| Inspector | Reverse toggle applies to the clip | PASS |
| Inspector | Reverse toggles back off (clean state for later checks) | PASS |
| Inspector | Color Exposure 20 applies | PASS |
| Inspector | .cube LUT applies to the clip | PASS |
| Inspector | Remove LUT clears it from the clip | PASS |
| Inspector | Add keyframe: diamond appears in Animation section | PASS |
| Inspector | Keyframe curve changes (EaseIn) | PASS |
| Inspector | Delete keyframe removes the diamond | PASS |
| Inspector | Text tab: + Add title clip creates a T1 clip | PASS |
| Inspector | Inspector Text section edits the selected text clip | PASS |
| Inspector | Text content change lands in the clip | PASS |
| Inspector | Text Font size 120 applies | PASS |
| Inspector | Text clip deletes via toolbar button | PASS |
| Timeline tools | Timeline tools present (Select/Razor/Hand/Zoom) | PASS |
| Timeline tools | Timeline tool Select activates | PASS |
| Timeline tools | Timeline tool Razor activates | PASS |
| Timeline tools | Timeline tool Hand activates | PASS |
| Timeline tools | Timeline tool Zoom activates | PASS |
| Timeline tools | Snap toggle flips state | PASS |
| Timeline tools | Ripple toggle flips state | PASS |
| Timeline tools | Magnet toggle flips state | PASS |
| Timeline tools | Timeline zoom slider changes zoom | PASS |
| Timeline tools | Timeline Fit button re-zooms to fit | PASS |
| Timeline tools | Marker (M) draws on the ruler | PASS |
| Timeline tools | Sequence > Add Marker runs without error | PASS |
| Timeline edits | Timeline move drags the clip later | PASS |
| Timeline edits | Undo restores clip position after move | PASS |
| Timeline edits | Timeline trim drags the right edge (shorter clip, same start) | PASS |
| Timeline edits | Undo restores duration after trim | PASS |
| Timeline edits | Ctrl+B splits the clip at the playhead | PASS |
| Timeline edits | Transition Dissolve applies between adjacent clips | PASS |
| Timeline edits | Transition removes again | PASS |
| Timeline edits | Transition add/remove unwound from history | PASS |
| Timeline edits | Glitch transition honestly disabled (needs WebGL2) | PASS |
| Timeline edits | Shift+Delete ripple-deletes and shifts the next clip left | PASS |
| Timeline edits | Undo restores ripple delete | PASS |
| Timeline edits | Undo restores the split (one clip again) | PASS |
| Timeline edits | Ctrl+D duplicates the clip | PASS |
| Timeline edits | Undo restores duplicate | PASS |
| Timeline edits | Razor tool click splits the clip | PASS |
| Timeline edits | Undo restores Razor split | PASS |
| Delete paths | Toolbar Delete removes the clip | PASS |
| Delete paths | Undo restores toolbar delete | PASS |
| Delete paths | Context menu appears on right-click | PASS |
| Delete paths | Context-menu Delete removes the clip | PASS |
| Delete paths | Undo restores context-menu delete | PASS |
| Delete paths | Edit-menu Delete removes the clip | PASS |
| Delete paths | Undo restores Edit-menu delete | PASS |
| Delete paths | Edit-menu Delete disabled with no selection (honest reason) | PASS |
| Save / Open | File > Save downloads a .k3y file | PASS |
| Save / Open | Saved .k3y contains the timeline clip | PASS |
| Save / Open | New Project clears before Open | PASS |
| Save / Open | File > Open restores the identical project | PASS |
| Save / Open | Autosave snapshot written with the edit | PASS |
| Save / Open | Reload after unsaved edit shows crash-recovery dialog | PASS |
| Save / Open | Recover restores the autosaved edit | PASS |
| Save / Open | Clip position restored after recovery test | PASS |
| Save / Open | Open after New Project keeps imported media available (no spurious Offline) | PASS |
| Media cache | Clear cache empties the cache (0 B) | PASS |
| Media cache | Clear cache toast states the true contract (available until reload) | PASS |
| Media cache | Clear cache does NOT break the live session (asset stays online) | PASS |
| Media cache | After reload, the cache-cleared asset reads Offline | PASS |
| Media cache | Relink restores the offline asset | PASS |
| Export | Export panel opens from title bar | PASS |
| Export | Export preflight passes for the real clip | PASS |
| Export | GIF preset honestly disabled (no encoder bundled) | PASS |
| Export | Export In–Out range selectable once in/out set | PASS |
| Export | Export range summary shows ~60 frames for 2 s | PASS |
| Export | Export start button present when the panel opens | PASS |
| Export | Export Cancel stops the run | PASS |
| Export | Export run completes (2 s in–out, 1080p preset) | PASS |
| Export | Exported file exists and has video + audio | PASS |
| Audio | Timeline zoom back to 100% for the AI tests | PASS |
| Audio | Seek lands in the V1-only region | PASS |
| Audio | V1 sine audible alone | PASS |
| Audio | A1 track solo applies LIVE during playback | PASS |
| Audio | Seek lands in the V1-only region (still soloed) | PASS |
| Audio | A1 track solo silences non-soloed audio when set before playback | PASS |
| Audio | Reverse on for the reversed-audio probe | PASS |
| Audio | Reversed clip audio plays the full clip (not 1 s, then silence) | PASS |
| Audio | Reverse off after the reversed-audio probe | PASS |
| Audio | Tone WAV imports (mute probe source) | PASS |
| Audio | Seek lands in the V1-only region (tone now on A1) | PASS |
| Audio | Audio from later clips does NOT play early (level is one sine, not two) | PASS |
| Audio | Seek lands in the A1-only region | PASS |
| Audio | A1 tone audible alone (continuous sine) | PASS |
| Audio | A1 track mute applies LIVE during playback | PASS |
| Audio | Seek lands in the A1-only region (still muted) | PASS |
| Audio | A1 track mute silences audio when set before playback | PASS |
| AI | Click-track WAV imports (beat source) | PASS |
| AI | Captions > Auto-Captions opens the AI panel | PASS |
| AI | Captions source lists the timeline clips | PASS |
| AI | Beat detection on 120 BPM click track reports ~120 BPM | PASS |
| AI | Beat detection drops ~16 beat markers | PASS |
| AI | .srt import lands captions in the project | PASS |
| AI | Auto-captions via Whisper tiny | NOT VERIFIED |
| Settings | Settings theme Light applies + stores | PASS |
| Settings | Settings theme persists across reload | PASS |
| Settings | Settings rebind applies (shortcut-rebind-play-pause) | PASS |
| Settings | Rebound F8 toggles playback | PASS |
| Settings | Shortcut conflict is detected and reported | PASS |
| Settings | Reset shortcuts restores defaults (F8 gone) | PASS |
| Settings | Autosave 15 s setting persisted across reload | PASS |
| Settings | Ctrl+/ opens the shortcuts dialog | PASS |
| Settings | Shortcuts dialog lists shortcuts | PASS |
| Performance | 500-clip debug shows the FPS counter | PASS |
| Performance | 500-clip timeline renders at a measurable FPS | PASS |
| Performance | Toggling debug off restores the real project | PASS |
| Shell | Zero console/page errors during the audit | PASS |

What the audit found and fixed (all in this build — see README for
the detail): the missing visible delete controls; the two
`scheduleAudio` silence bugs; Volume/Pan and Mute/Solo not reaching
the engine; later clips' audio playing immediately; mute/solo not
applying live; the V1 track's missing mute button; New/Open leaving
media Offline; the fake "Coming soon" Speed / Effects / fullscreen
items; the clear-cache copy over-promising; the exporter delivering
audio-only files without failing; and reversed clips' audio playing
~1 s of the clip's tail forward and then going silent (the engine
now plays a time-reversed buffer, in preview and in the export mix).
The focused fix-verification script is `scripts/audit-fix-verify.mjs`
(12/12) and the delete/audio regression script is
`scripts/audit-verify.mjs` (17/17).

## 16. Workspaces fix manual checklist (2026-12-09)

1. **Scrollbars (updated — fix round 2):** scroll the Project panel,
   the Inspector and the timeline tracks (vertical) — content moves
   and no scrollbar thumb or track is visible. The ONE exception is
   the timeline's horizontal scroll: a thin (6px) CUSTOM thumb sits
   at the bottom of the timeline — drag it and the timeline scrolls;
   wheel over the lanes moves it too; clicking the track jumps it.
   (It is built from divs, not a native scrollbar: a native thumb
   could not be drag-tested in headless Chromium — a Playwright
   mouse drag never engages a native thumb there, verified on a
   plain test page — so the custom bar is what ships, and it works
   the same in a real browser.) The Project tab row also stays
   bar-free: hover it and roll the mouse wheel to scroll the tabs
   left/right (Effects is reachable that way).
2. **Workspaces differ:** click each workspace tab in the title bar
   (Edit, Color, Audio, Captions, Effects) and check the Project tab +
   Inspector focus change each time: Edit → Media tab, Video + Audio;
   Color → Filters/LUTs tab, Color section; Audio → Audio tab, Audio
   section with meters even in Simple mode, A1 highlighted; Captions →
   Text tab, Text section, AI captions panel opens, T1 highlighted;
   Effects → Effects tab, Animation section. Hover each tab — the
   tooltip names its purpose. Reload — the workspace is remembered.
3. **Light by default:** in a fresh browser profile (or after clearing
   site data) the app opens light. Toggle to dark, reload — stays dark.
   Toggle back to light, reload — stays light.
4. **Unlimited tracks:** drag a Media asset onto the timeline — a new
   track appears above the existing tracks of its kind (V3 for video,
   A2 for audio) with the clip on it. Drag a second asset — a second
   new track (V4) with its own clip. Press Ctrl+Z — the last drop's
   track and clip disappear together. The "+ Track" button (with the
   Video/Audio/Text picker) adds an empty track.
5. **Timeline header gone:** there is no "TIMELINE" header bar and no
   "Move / trim / split / delete are undoable" hint strip — the lanes
   are taller. The toolbar (tools, Snap/Ripple/Magnet, 500 clips,
   + Track, timecode, zoom + Fit, maximise) still works as one slim row.

## 17. Fix round 2 manual checklist (2026-12-09)

Run `npm run build && node scripts/verify-fix2.mjs` for the automated
version (checks + screenshots in `docs/screenshots/fix2-*.png`).

1. **Panel header labels gone:** there is no "PROJECT", "PROGRAM" or
   "INSPECTOR" text at the top of any panel — each header is a slim
   (32px) button-only strip. Collapse still works (Project collapses
   to the icon rail and expands again); maximise still works.
2. **Project tab row wheel scroll:** at 1280x800 the Effects tab is
   cut off at first. Hover the tab row and roll the mouse wheel —
   the row scrolls left/right with no scrollbar visible, and Effects
   comes into view. Click it — it stays selected and in view. The
   row's tabs still work by click and keyboard.
3. **Timeline thin scrollbar:** zoom the timeline to 400% — a thin
   (6px) custom thumb appears at the bottom of the timeline. Drag
   its thumb right and the timeline scrolls; roll the wheel over the
   lanes and the thumb follows; click the track and it jumps. The
   thumb is the only visible scrollbar in the app (light theme:
   light-grey thumb; dark theme: dark-grey thumb). It is keyboard
   accessible (focus the thumb: ←/→ scroll 1 s, Home/End jump).
4. **Program monitor slim row:** there is no "Dropped: … Drift: …"
   stats text under the preview, and no second row of controls —
   transport, In/Out/loop, timecode, Fit / Full / Blur fill and the
   expand button all sit on one 36px row. Play, In, loop, the Fit
   dropdown and expand all still work. The preview grew from 302px
   to 330px tall at 1280x800 (+28px, the deleted stats line plus the
   removed second row). The audio status is
   still available as the timecode's tooltip.

## 18. Fix round 3 manual checklist (2026-12-10) — slim header, default effects & transitions

Run `npm run build && node scripts/verify-fix3.mjs` for the automated
version (21 checks + screenshots in `docs/screenshots/fix3-*.png`).
The script measures real preview pixels, so it is the proof — the
steps below are the same checks done by hand.

### 18.1 Slim header bar (was 80px, now 64px)

1. **Measure:** at 1280x800 the menu row (File/Edit/Clip/Sequence/
   Effects/Captions/View/Help) is 32px tall and the title row
   (K3yCut — Untitled Project, undo/redo, workspace tabs, aspect,
   Simple/Pro, theme toggle, Settings, Export) is 32px tall — 64px
   total, 16px given back to the panels below.
2. **Nothing lost:** every menu still opens, the title and dirty
   `*` still show, all five workspace tabs (Edit/Color/Audio/
   Captions/Effects) fit on one row with no wrapping or clipping,
   and the theme toggle and Export button still work.

### 18.2 Effects tab — 12 default presets (CapCut-style starter set)

Open the Effects tab with no clip selected: it shows 12 disabled
tiles — not an empty panel. (The "Pick a clip on the timeline…"
hint line above the grid was removed in fix round 4; the tiles
carry the explanation as a hover tooltip instead.) Select a clip
(e.g. click "Interview A" on V1) and the tiles enable.

| Preset | What it does | Engine that renders it |
| --- | --- | --- |
| Vivid | Punchy colour and contrast | `adjust` effect → canvas `ctx.filter` (`brightness`/`contrast`/`saturate`) |
| Faded | Soft, washed-out film | `adjust` effect → `ctx.filter` |
| Black & White | Classic monochrome | `adjust` effect → `ctx.filter` (saturation −100) |
| Noir | High-contrast monochrome | `adjust` effect → `ctx.filter` |
| Sepia | Warm aged-photo tone | `adjust` effect → `ctx.filter` (`sepia()`) |
| Vintage | Faded 70s film | `adjust` effect → `ctx.filter` (`sepia()` + contrast) |
| Warm | Golden-hour warmth | `adjust` effect → `ctx.filter` (`hue-rotate()` + saturation) |
| Cool | Cold blue evening tone | `adjust` effect → `ctx.filter` (`hue-rotate()` + saturation) |
| High Contrast | Crisp, punchy contrast | `adjust` effect → `ctx.filter` |
| Soft Focus | Dreamy gentle blur | `adjust` effect → `ctx.filter` (`blur()`) |
| Matte | Low-contrast matte look | `adjust` effect → `ctx.filter` |
| Vignette | Darkened corners, bright centre | `vignette` effect → radial-gradient overlay in the compositor |

1. **Apply:** click "Black & White" — the tile highlights, the
   preview turns monochrome at once, and "On this clip (1)" appears
   under the grid with a remove (×) button.
2. **Toggle off:** click the highlighted tile again — the effect
   comes off and the preview returns to colour. The effect is an
   undoable command (Ctrl+Z removes it, Ctrl+Shift+Z re-applies it).
3. **Stack:** apply two presets (e.g. Sepia + Vignette) — both list
   under "On this clip". "+ Adjustment" still opens the full
   exposure/contrast/saturation editor, and LUTs still work the same
   way (Inspector → Effects, or the Effects workspace).
4. **Not listed on purpose:** Sharpen, Chromatic Aberration,
   Noise/Grain and Glow are NOT in the tab — the Canvas 2D
   compositor has no primitive for them, so they are documented in
   `src/creative/effects.ts` instead of shown as fake tiles.

### 18.3 Transitions tab — 9 working transitions + Glitch disabled

Open the Transitions tab: a hint line, a Duration selector
(0.5/1/2/3 s, default 1 s), then 9 tiles with a description and an
Add button each, plus Glitch listed but disabled with its reason.

| Transition | Engine that renders it |
| --- | --- |
| Dissolve | compositor `globalAlpha` crossfade |
| Wipe | compositor clip-rect on the incoming layer |
| Slide | compositor `translate` on the incoming layer |
| Flash | white overlay, `flashAlpha` peaking at the midpoint |
| Zoom Blur | compositor `scale` on the incoming layer |
| Push | compositor `translate` on both layers (outgoing slides left, incoming slides in from the right) |
| Cross Zoom | compositor `scale` + `globalAlpha` on the incoming layer |
| Iris | compositor circular clip on the incoming layer |
| Fade to Black | black overlay, `dipAlpha` peaking at the midpoint |
| Glitch (disabled) | Not implemented — needs per-slice displacement of the incoming frame, which the Canvas 2D compositor cannot do faithfully. Planned with the WebGL2 compositor. |

1. **Add:** select "B-roll city" on V1 (it has "Drone sunset"
   after it), pick Duration 1 s, click Push's Add — "Push · 1.0s"
   appears under "On the timeline", and a marker shows on the
   timeline at the cut.
2. **See it:** scrub to 31.5 s (inside the 1 s window around the
   31.2 s cut) — the preview shows B-roll sliding out left as
   Drone slides in from the right. (Do not judge a transition at
   the 16.8 s or 31.2 s cut itself: at 16.8 s the Title card
   (T1, zIndex 3) and at 31.2 s the V2 Overlay (zIndex 2) each draw
   full-frame and opaque over both clips, so the transition
   composites underneath them and is invisible there. The window
   runs past the Overlay's end, so 31.5 s is the visible instant.)
3. **Remove / undo:** the × on the "On the timeline" entry removes
   the transition; Ctrl+Z undoes an add.

### 18.4 Animation — surfaced, not rebuilt

No new animation engine was built. What already existed is now
surfaced in the Effects tab:

1. **Text clips:** select the "Title card" clip on T1 — the
   Effects tab shows an Animation section with four chips:
   Typewriter, Pop, Slide, Bounce (the Step 10 text presets in
   `src/creative/textPresets.ts`, rendered by the compositor).
   Click Typewriter — it highlights and the text animates in the
   preview.
2. **Other clips:** the Animation section now has 16
   clip-animation presets that write real keyframes (see §19.2);
   the Inspector Animation area still shows those keyframes for
   manual editing (keyframes: Position X/Y, Scale, Rotation,
   Opacity — `src/creative/keyframes.ts`), reached from the
   Effects workspace or Pro mode.

## 19. Fix round 4 manual checklist (2026-12-10) — helper bars removed, clip animation presets

Run `npm run build && node scripts/verify-fix4.mjs` for the automated
version (33 checks + screenshots in `docs/screenshots/fix4-*.png`).
The script measures real preview pixels, so it is the proof — the
steps below are the same checks done by hand.

### 19.1 Helper / description text bars removed

The user said the bars under the tab row and in the Inspector were
taking too much space and were not needed. They are deleted from
the code (not hidden with CSS). The explanation each bar carried
now lives in the tab button's hover tooltip (`title`), which costs
zero vertical space.

| Bar removed | Old height at 1280x800 |
| --- | --- |
| Transitions tab intro — "A transition blends the end of one clip into the start of the…" | 97px |
| Effects tab intro — "Pick a clip on the timeline, then tap an effect to apply it." | 44px |
| Effects tab Animation note for non-text clips (was a paragraph, now one short line) | — (condensed, not deleted) |
| Filters/LUTs tab bottom paragraph — "LUTs are stored in the project file…" | 78px |
| Media tab bottom paragraph — "6 sample items below — import your own media with Ctrl+I…" | 179px |
| Inspector Effects workspace note — "Effects workspace — the Animation section below holds the keyframes…" | 71px |
| Inspector Captions workspace note | 71px |

**Space gained:** the Media tab's dropzone is flex-1, so its height
stays 369px — but the media grid inside it grew from ~162px to
362px tall (**+200px** of visible media). The Transitions/Effects/
Filters tabs each gained their paragraph's height (97/44/78px) of
scrollable room, and the Inspector gained 71px per workspace note.

1. **Tab row still navigates:** click every Project tab (Media,
   Audio, Text, Stickers, Effects, Transitions, Filters/LUTs) — each
   one selects, and no description line appears under the row.
   Hover a tab button — its tooltip carries the old description.
2. **Inspector sections stay:** switch to the Effects workspace —
   the Animation section is there, the note is not. Switch to the
   Captions workspace — the Captions section is there, the note is
   not.
3. **Short empty states kept:** "Select a clip on the timeline to
   edit its transform" (Inspector, nothing selected), "No effects
   on this clip yet…" (Effects tab) and the per-tab empty states
   are one short line each — they stay, because they are the only
   thing shown when a panel is genuinely empty.

### 19.2 Clip animation presets — CapCut-style motion, keyframes only

No new animation engine was built. Each preset is a list of
keyframe points on the channels the existing engine already
animates (Position X/Y, Scale, Rotation, Opacity —
`src/creative/keyframes.ts`), resolved to absolute times inside
the clip by `src/creative/animationPresets.ts` and written by one
undoable command (`replaceClipKeyframesCommand`). The motion then
shows as editable keyframes in the Inspector Animation section —
tweak the values there afterwards, or undo (Ctrl+Z) to remove it.
The presets live in the Effects tab, under "Animation", below the
effect presets.

**Duration:** the "Motion" selector (0.5 / 1 / 2 s, default 1 s)
sets how long entrance and exit presets run. Whole-clip presets
(Pulse, Float, Shake) ignore it and loop over the full clip.

| Preset | Motion | Keyframe channels written |
| --- | --- | --- |
| Fade In | Opacity 0 → 100 (entrance) | opacity |
| Fade Out | Opacity 100 → 0 (exit, last seconds) | opacity |
| Slide In Left | Position X −960 → 0 (entrance) | transform.x |
| Slide In Right | Position X +960 → 0 (entrance) | transform.x |
| Slide In Up | Position Y +540 → 0, from below (entrance) | transform.y |
| Slide In Down | Position Y −540 → 0, from above (entrance) | transform.y |
| Zoom In | Scale 60 → 100 (entrance) | transform.scale |
| Zoom Out | Scale 150 → 100 (entrance) | transform.scale |
| Pop | Scale 0 → 115 → 100 (entrance, 0.5 s default) | transform.scale |
| Bounce | Position Y −240 → 0 → −60 → 0 (entrance) | transform.y |
| Spin In | Rotation −180 → 0 + opacity 0 → 100 (entrance) | transform.rotation, opacity |
| Pulse | Scale 100 → 110 → 100 → 110 → 100 (whole clip) | transform.scale |
| Float | Position Y 0 → −30 → 0 → −30 → 0 (whole clip) | transform.y |
| Shake | Position X 0 → −14 → 14 → −14 → 14 → 0 (whole clip) | transform.x |
| Fly + Zoom | Slide In Left + Zoom In together (entrance) | transform.x, transform.scale |
| Spin + Fade | Rotation −360 → 0 + opacity 0 → 100 (entrance) | transform.rotation, opacity |

Slide distances are half the 1920×1080 canvas (960px / 540px), so
a full-frame clip slides fully off-screen. Curves use the
keyframe system's own easing (EaseOut entrances, Linear loops) —
no new easing was added.

1. **Apply:** select "Interview A" on V1, open the Effects tab,
   scroll to Animation, click "Zoom In" — the tile highlights, and
   scrubbing to 1.6 s (inside the 1 s entrance) shows the frame
   visibly smaller than before (the automated check measures
   MAD 9.91 at that instant).
2. **Editable keyframes:** switch to the Effects workspace, open
   the Inspector Animation section, pick "Scale" in the Property
   dropdown — it reads "2 keyframes." at 0.00s and 1.00s. Change
   a value in the row — the preview updates.
3. **Toggle off / undo:** click the highlighted "Zoom In" tile
   again — the keyframes are removed and the preview returns to
   the un-animated frame. Or Ctrl+Z once — same result, one undo
   step for the whole preset.
4. **Duration:** set Motion to 2 s, click "Slide In Left" — the
   Inspector Animation section, Property "Position X", reads
   "2 keyframes." at 0.00s and 2.00s.
5. **Text clips too:** select the "Title card" on T1 and click
   "Fade In" — it writes 2 Opacity keyframes on the text clip
   (the keyframe channels apply to text clips as well as video).
   The old text-entrance chips (Typewriter / Pop / Slide /
   Bounce) are still there under "Text entrance" for text clips.
6. **Not listed on purpose:** no preset uses a channel the
   keyframe engine cannot animate, and no preset fakes motion
   (e.g. no blur-based or per-slice effects) — if it cannot be
   expressed with Position/Scale/Rotation/Opacity keyframes, it
   is not in the list.

## 20. Fix round 5 manual checklist (2026-12-10) — Trending presets + customizable effects/filters

Run `npm run build && node scripts/verify-fix5.mjs` for the automated
version (24 checks + screenshots in `docs/screenshots/fix5-*.png`).
The script measures real preview pixels, so it is the proof — the
steps below are the same checks done by hand.

### 20.1 Trending / Reels-style animation presets

The user asked for TikTok / Douyin / Reels-style animation effects
users can apply in one tap. The Effects tab Animation section now
has a **Trending** group below the CapCut set: 10 keyframe presets
plus Speed Ramp. Every keyframe preset is built only on the five
channels the engine already animates (Position X/Y, Scale,
Rotation, Opacity) — same machinery as fix round 4, so applying
one writes real keyframes (undoable, click again to remove, and
the keyframes show as editable in the Inspector Animation section).

1. Select "Interview A" on V1, open the Effects tab, scroll the
   Animation section down: the Trending group lists Beat Zoom,
   Zoom Punch, Flash Pop, Hard Shake, Spin Pop, Slow Zoom, Wobble,
   Slide + Fade, Spin Out, Swipe Up, Speed Ramp (11 tiles).
2. Click **Beat Zoom**: the preview visibly pulses bigger at the
   quarter points of the clip (MAD 10.11 at clip-local 3.9 s in
   the automated check). Click it again: the frame returns exactly
   (MAD 0.000).
3. Click **Slow Zoom**: the frame slowly grows and drifts across
   the clip (MAD 5.46 at the clip midpoint).
4. Click **Speed Ramp**: the Inspector Speed section Rate reads
   50% (slow start) and the frame at the clip midpoint changes
   (MAD 4.12 — the source time shifts, so a different mock frame
   shows). Click it again: back to 100%.

Deliberately NOT included: Flash Cut (a white flash needs a
per-clip flash overlay channel — the only flash in the app is the
Flash *transition* between two clips); Mirror/Flip presets (the
compositor has no mirror/flip primitive — the Video section's
Mirror/Flip buttons are still honestly disabled); Glitch-style
presets (per-slice displacement, same reason as the Glitch
transition); Chromatic Aberration / Grain / Glow (no compositor
pass for them). Two presets that share one channel in the same
span overwrite each other (last applied wins) — e.g. Beat Zoom
and Zoom In both write Scale at 0 s; re-timing preserves
hand-made keyframes on the same channel that are not part of the
re-timed preset.

### 20.2 Customizable effects, animations, filters

The user asked for speed, opacity and other tuning on the applied
things. Home: the **Inspector** (Color section for effects and
filters, Animation section for animation); the Effects tab Motion
control re-times. Everything is undoable (Ctrl+Z) and stored in
the project model, so save/open keeps the custom values.

1. **Animation speed (re-time):** apply Zoom In (1 s), then
   change the Motion control to 2 s. The Zoom In tile stays
   active (it used to go inactive) and the Scale keyframes move
   to 0.00 s and 2.00 s (Inspector Animation section). The
   Inspector also shows an "Applied: Zoom In" row with its own
   Speed control (Fast 0.5 s / Normal 1 s / Slow 2 s) and a
   Remove button. Whole-clip motions (Pulse, Float, Shake, Beat
   Zoom, …) ignore the duration — they loop over the full clip;
   since fix round 6 they get a Speed multiplier instead (see
   §21).
2. **Effect strength:** apply Vivid, open the Color workspace:
   the Color section shows Exposure 0, Contrast 12, Saturation
   45 (Vivid's values) plus a **Strength** slider at 100%.
   Drag it to 0%: the frame returns exactly to the no-effect
   pixels (MAD 0.000); at 100% it differs visibly (MAD 16.74).
   The Vivid tile stays active while tuned. Hand-tuned
   adjustments (no preset) have no Strength slider — their
   channel sliders ARE the tuning.
3. **Filter channels:** the Color section now also has Sepia
   (0–100%), Hue (−180–180°) and Blur (0–20 px) sliders, so all
   six adjust channels are tunable. Hand-tuning any channel
   turns a preset into a custom adjustment (the preset id drops,
   so the Effects tab tile stops claiming the clip matches it).
4. **LUT strength:** import a `.cube` LUT (Filters/LUTs tab or
   Color section), then drag the **LUT strength** slider next to
   it: 0% is the plain frame (no LUT pass at all), 100% the full
   LUT, 50% a half blend (verified in Vitest: the compositor
   records a `globalAlpha(0.5)` blend pass).
5. **Opacity:** already tunable — the Video section Opacity field
   (0–100%) and opacity keyframes (the Animation section's
   Opacity property, and Fade In/Out, Flash Pop, Slide + Fade,
   Swipe Up and Spin Out all write opacity keyframes).
6. **Clip speed:** already tunable — the Speed section Rate
   (1–800%), Reverse, Freeze, speed points; Speed Ramp is the
   one-tap version of a ramp (50% → 200%).

## 21. Fix round 6 manual checklist (2026-12-10) — speed multiplier for whole-clip animations

The user picked **Speed multiplier** (not Loops count, not
leave-fixed) for the whole-clip presets. Whole-clip motions —
Beat Zoom, Hard Shake, Slow Zoom, Wobble, Pulse, Float, Shake —
run over the whole clip by design, so the Motion duration
dropdown did nothing for them and the Inspector just said "Runs
over the whole clip". They now get a **Speed** multiplier
(0.5× / 1× / 2× / 3×) in the Inspector Animation section's
"Applied:" row. Verified by `scripts/verify-fix6.mjs` (20/20
checks, zero page/console errors) and 548 Vitest tests.

How it works: a looping preset (its pattern ends where it
started) tiles its pattern `multiplier` times across the clip —
2× Beat Zoom pulses 4 times instead of 2. A drift (Slow Zoom —
its pattern ends somewhere else) compresses to the first
1/multiplier of the clip and then holds its end frame. 0.5×
stretches the pattern to twice its length, so only its first
half plays. The multiplier lives in the keyframes themselves —
no extra stored field — so save/open keeps it, and detection
tries multipliers highest-first (a 2× Slow Zoom clip also
contains the 1× keyframes, so 1× must not be tried before 2×).
A hand-made keyframe on the same channel does not break
detection. One undoable command per change (Ctrl+Z restores).

1. **Multiplier control:** select "Interview A", Effects tab,
   apply Beat Zoom. The Inspector Animation section opens on its
   own (selecting a clip with an applied animation expands it)
   and shows "Applied: Beat Zoom" with a **Speed** select
   (1× · Normal) and the note "Repeats the motion faster over
   the whole clip — the clip stays the same length." The section
   header also carries a "Beat Zoom · 1×" badge while collapsed.
2. **It changes the frame:** at timeline 5.1 s (clip-local
   3.9 s, where 1× is at 125% scale) the frame differs between
   multipliers — 1× vs 2× MAD 8.97, 1× vs 0.5× MAD 5.14,
   2× vs 0.5× MAD 5.63. Back to 1× restores the exact 1× frame
   (MAD 0.000). The tile stays active at every multiplier.
3. **Drift:** apply Slow Zoom, set 2×. The note reads "The
   drift finishes earlier and holds the end frame". At timeline
   9.0 s (clip-local 7.8 s) 1× is ~107.5% scale and 2× already
   holds 115% — MAD 4.05. (Probe at 9.0 s, not later: the T1
   Title card covers V1 from 10.8 s, so a later probe would see
   the title card instead of the clip — the fix-3 trap.)
4. **Motion dropdown:** while a whole-clip preset is applied
   the Motion duration dropdown is disabled, with the tooltip
   "Whole-clip motions don't use a duration — change their speed
   with the Speed multiplier in the Inspector's Animation
   section." Clicking the active tile at 2× removes the
   animation (it does not re-apply 1× over it), and the dropdown
   is enabled again. Entrance/exit presets are untouched: Zoom
   In still re-times 1 s → 2 s via the Motion control.
5. **Undo:** changing 1× → 2× is one undo step; Ctrl+Z
   returns the exact 1× keyframes.

Screenshots: `docs/screenshots/fix6-speed-multiplier-1280x800.png`
(Inspector Applied row + badge at 1×),
`docs/screenshots/fix6-multiplier-applied-1280x800.png`
(preview mid-animation at 2× — 9 keyframe diamonds on the clip).

## 22. Fix round 7 manual checklist (2026-12-10) — hardware-accelerated WebCodecs export + mobile pass

The user said the old export was "a bit troublesome… my phone
almost got crashed" and asked for the device's own CPU/GPU
instead of the slow software path. Export is now **WebCodecs
first, MediaRecorder as fallback**. Verified by
`scripts/verify-fix7.mjs` (43/43 checks, zero page/console
errors) and 557 Vitest tests.

How it works: on export the app probes `VideoEncoder` /
`AudioEncoder` with `isConfigSupported` — H.264 (`avc1.640028` /
`avc1.4d0028`) first, then VP9, then VP8; AAC for MP4, Opus for
WebM. It asks for hardware first (`prefer-hardware`) and, if
that is rejected, probes again without a preference — the
hardware probe returns `supported: false` when no hardware
encoder exists instead of falling back to software, and
configuring a software-only codec with `prefer-hardware` errors
the encoder out, so the encoder is configured with
`prefer-hardware` only when the hardware probe actually
succeeded. Frames go from the compositor canvas as `VideoFrame`s
with backpressure (encode waits while the queue holds > 8
frames); audio is the existing offline mix through
`AudioEncoder` in 1024-frame chunks. Chunks are merged in
timestamp order into `mp4-muxer` (MP4) or `webm-muxer` (WebM)
via `ArrayBufferTarget` — a streaming target that ignores the
write position corrupts the file, because both muxers seek back
to patch header fields at finalize time. The panel shows the
path in use ("Device encoder found: VP9 + Opus → WEBM" in this
browser; "Hardware H.264" on a phone) and the engine can be
forced to Auto / Device encoder / Software (compatibility).
Any failure of the device-encoder attempt — encoder error,
muxer error — falls back once to the old MediaRecorder path;
cancel never falls back. New **Draft 720p** preset
(1280×720, 30 fps, 2.5 Mbps) is the default on low-memory
devices (`navigator.deviceMemory` ≤ 4) and phone-sized
viewports (≤ 480px), and the pre-flight check warns when the
estimated file is over 150 MB.

1. **Device encoder (this browser):** open Export. The panel
   says "Device encoder found: VP9 + Opus → WEBM — the browser's
   software encoder in this build (on most Android phones H.264
   is hardware…)". Export a 3 s in/out range: progress shows
   "Device encoder · 21% · 12.1 fps · ETA 6 s · 19/90 frames"
   with a working Cancel. The done state reports Encoder
   "VP9 · WebCodecs encoder (software)", duration 3.0 s (read
   back), 90 frames rendered, audio included, ~4.4 s wall clock,
   ~160 KB. The file is a real WebM: ffprobe reads
   `matroska,webm vp9 1920x1080 opus duration=3s` and it plays in
   a fresh page (currentTime advances past 1 s). Heap stayed
   ~11 MB before and after the export.
2. **Cancel:** start a full-timeline export, Cancel mid-run.
   No file downloads and the panel returns to idle with the
   Export button back.
3. **Software fallback:** pick "Software (compatibility)".
   The export runs through MediaRecorder, reports engine
   `mediarecorder`, and the file plays.
4. **Draft default on phones:** at 360×800 the Draft 720p
   radio is checked by default, preset rows are 72px tall and
   the Export button 44px tall.
5. **Mobile shell:** at 360×800 the page has no horizontal
   overflow (scrollWidth = 360). The menus and title bar wrap
   onto extra rows — workspace tabs and the Export button stay
   reachable and tappable. The timeline scrubs by touch
   (playhead 0 → 7.5 s). The Inspector's Transform / Text /
   Audio grids stack to one column so the field labels read
   fully. The three-column editor is still cramped at this
   width — the Inspector is ~110px wide, so its inputs are
   small, and Media thumbnails show truncated names. That is
   the desktop layout squeezed, not a redesign; a proper
   phone layout is not part of this round.

**Needs user test (his phone — not verifiable in the VM):**
export a short clip (a few seconds) on his Android phone and
check (a) the panel says "Hardware H.264" / the done state
says MP4, (b) the export finishes noticeably faster than
before, (c) the phone stays responsive during it, (d) the
downloaded file plays with sound. The VM has no H.264 or AAC
encoder, so the MP4 branch is phone-only.

Screenshots: `docs/screenshots/fix7-export-1280x800.png`
(export panel showing the device-encoder path),
`docs/screenshots/fix7-export-done-1280x800.png` (done state:
WEBM (VP9 + Opus), 3.0 s read back, 160.8 KB, 4.4 s),
`docs/screenshots/fix7-export-mobile-360x800.png` (export
panel at 360px, Draft selected),
`docs/screenshots/fix7-shell-mobile-360x800.png` (main editor
at 360px, wrapped header, stacked Inspector fields).

## 23. Fix round 8 manual checklist (2026-12-10) — single-line scrollable menubar on mobile

The round-7 wrap is gone: on phone widths the menubar and the
title bar are each ONE line again, scrolling sideways with no
visible scrollbar (the app-wide hidden-scrollbar rule in
`src/index.css`), exactly the pattern the Project tab row
already uses. Desktop is unchanged (64px header, no scrolling).

### 23.1 Menubar — one line, 44px tap targets, portaled dropdown

- The bar is `overflow-x-auto` below `sm` (44px tall, menu
  buttons `min-h-[44px]`); at 1280px it is 32px and fits with no
  scrolling. Scrollbar hidden (`scrollbar-width: none`).
- The open menu's dropdown is portaled to `document.body` and
  fixed-positioned under its button (clamped 8px from the
  viewport edges) — a dropdown rendered inside an
  `overflow-x-auto` container would be clipped by it. It closes
  on Escape, outside click, scroll, or resize.
- Verified by `scripts/verify-fix8.mjs` (20/20 checks, zero
  console/page errors): at 360px the bar is 44px, scrollWidth
  508 > clientWidth 360, a real touch drag (CDP touch events)
  moves scrollLeft 0 → 148, the last menu (Help) scrolls fully
  into view, File opens at top 47.5 (button bottom 43.5 + 4),
  and File > Save downloads `Untitled Project.k3y` — proving
  portal menu items still run.

### 23.2 Title bar — one line, pinned right controls

- The whole row is a single-line scroller below `sm`; theme /
  Settings / Export live in an absolute group pinned to the
  right end (with a `border-l` divider and `bg-panel` backing)
  so they never scroll away or get overlapped — the round-7 bug
  (tablist covering Export) cannot recur. A 176px spacer at the
  end of the scrolled content lets the last item slide fully
  clear of the pinned group.
- At `sm+` the scroller is `display: contents`, so its children
  are direct flex items of the row exactly as before — the
  desktop layout is byte-identical.
- Two real bugs found and fixed during verification:
  - The `sr-only` `<label>` for the aspect select is
    `position: absolute`, so it took the `relative` title bar
    as its containing block and its static position deep in
    the scrolled row inflated the page's scrollWidth to 381 at
    360px. The label is gone; the select carries
    `aria-label="Aspect ratio"` instead (same accessible
    name). Page scrollWidth is 360 again.
  - The logo group (`min-w-0`) shrank in the scroller and the
    tablist painted over the wordmark ("K3yCu"). It is
    `shrink-0` below `sm` (and the wordmark span too); desktop
    keeps `min-w-0` + shrink so the project name still
    truncates.
- Verified by `scripts/verify-fix8.mjs`: at 360px the title-bar
  row scrolls (scrollWidth 716 > clientWidth 336), the Effects
  tab scrolls to x=52 (right 112, clear of the pinned group at
  ~188), Export stays at x=273.89 while the row scrolls, and
  tapping Export opens the export panel. Desktop: header 64px
  total, Export at x=1189.89, File menu at top 32.25.
- Known limitation: the pinned group covers the right ~172px of
  the scroller's viewport, so the usable scroll window is about
  176px wide — every tab and control is reachable, but the last
  tab can never sit at the far right edge; scrolling to max
  overshoots past it (the spacer is the last content).

Screenshots: `docs/screenshots/fix8-menubar-mobile-360x800.png`
(menubar scrolled to Help at 360px, title bar with the full
"K3yCut" wordmark),
`docs/screenshots/fix8-header-mobile-360x800.png` (export panel
open at 360px, title bar scrolled to the Effects tab).

## 24. Fix round 9 manual checklist (2026-12-11) — built-in LUT library

The Filters/LUTs tab now ships ten ready-made looks, so a user
does not need to find a `.cube` file before grading a clip:
Cinematic Teal & Orange, Vintage Film, Warm Sunset, Cool Blue,
Black & White, Matte Fade, Vivid Pop, Soft Pastel, Night Neon
and Golden Hour. Each row shows the name, `17³` size and a
one-line description; clicking applies it to the selected clip,
clicking the active look removes it, and Ctrl+Z restores it.

### 24.1 Generation and bundle shape

- `scripts/generate-default-luts.mjs` generates the ten files in
  `src/creative/luts/` from original deterministic color
  transforms written for K3yCut. No LUT pack was downloaded or
  copied. Re-running the script reproduces the same files.
- Size is 17³ (4,913 entries) per look. The ten cube files total
  1,328,729 bytes. Vite emits each as its own lazy chunk
  (~132.9 KB raw, ~9–54 KB gzip depending on the look), loaded
  only when that look is clicked; the main JS bundle grows only
  by the small library metadata/loaders (647.03 KB → 654.16 KB
  in the round-9 build). User-imported `.cube` files up to 33³
  still work exactly as before.
- Applying a built-in stores `builtInLutId`, name, size and the
  full cube text in the effect params — the same storage path as
  an imported LUT — so preview, export, the Inspector LUT
  strength slider and `.k3y` save/open need no special case.
  Replacing one LUT with another built-in preserves the current
  strength. Custom LUTs already in the project still list under
  “LUTs in this project”; built-ins are not duplicated there.
- Strength 0% now skips the LUT path entirely in the compositor
  instead of routing through the processed-canvas resample, so
  0% is pixel-identical to having no LUT.

### 24.2 Manual check

1. Select a clip, open **Filters/LUTs**, and confirm the ten
   built-in looks are listed under the Import button.
2. Click **Cinematic Teal & Orange**. The row reads “Applied”
   and the preview grade changes immediately.
3. Open the Inspector **Color** section and move **LUT
   strength** to 0%, then 50%. 0% matches the ungraded frame;
   50% sits between plain and full strength.
4. Press Ctrl+S, reload, and open the saved `.k3y`. The same
   look is still Applied at 50% and renders the same frame.
5. Click the active look again to remove it, then Ctrl+Z to
   bring it back. Importing a custom `.cube` still applies it
   and lists it under “LUTs in this project”.

Verified by `scripts/verify-fix9.mjs` (**19/19 checks**, zero
console/page errors) plus 4 new unit tests in
`src/creative/defaultLuts.test.ts` (all ten cubes parse with the
app parser, are distinct non-identity transforms, Black & White
maps to equal RGB, and a built-in survives a byte-identical
`.k3y` serialize/parse round-trip) and a new App test (apply,
strength, toggle off, undo). Pixel proof on Interview A at 5 s:
Cinematic Teal & Orange at 100% vs plain **MAD 16.12**; strength
0% vs plain **MAD 0.000**; 50% vs plain **MAD 10.17** and vs
100% **MAD 6.28**; after save → reload → open, the 50% frame
matches with **MAD 0.000** and the slider still reads 50%;
removing the look restores the plain frame at **MAD 0.000**.

Screenshots: `docs/screenshots/fix9-default-luts-1280x800.png`
(Filters/LUTs tab listing the built-in library),
`docs/screenshots/fix9-lut-applied-1280x800.png`
(Cinematic Teal & Orange applied to Interview A).

## 25. Fix round 10 manual checklist (2026-12-11) — easier playhead + razor preview line

The user reported the timeline pointer was hard to move and asked
for a cut preview line. Before: the playhead was a 1 px line with
a 10×8 px triangle, scrubbing only worked from the 24 px ruler,
there was no readout while scrubbing and no snapping, and the
Razor tool cut at the raw unsnapped pointer time with no hover
feedback at all.

### 25.1 Playhead control

- The head is now 18 px wide and fills the ruler height; the grab
  band is 24 px wide. Drag the head (it keeps your grab offset —
  no jump), click/drag anywhere on the ruler to jump + scrub, or
  grab the playhead line itself in the lanes (trim handles and
  keyframe diamonds still win over the grab band).
- While scrubbing, a pill beside the line shows the exact
  timecode + frame (`00:00:06:15 · f195`). The playhead always
  lands on an exact frame; with Snap on it also snaps to clip
  edges, markers, beat markers and in/out within 8 px.
- Cursor is `ew-resize` over the ruler/playhead, `grabbing` while
  scrubbing. Touch works via pointer events (`touch-action: none`
  on the canvas, which also stops touch drags scrolling the page).

### 25.2 Razor preview line

- With the Razor tool (B), hovering a clip draws a full-lane-height
  amber preview line at the exact cut frame, labelled with
  timecode + frame. The position frame-snaps, and with Snap on
  also snaps to the playhead, markers and neighbouring clip
  edges; it clamps so both halves keep at least one frame.
- Click cuts exactly where the line was (preview and click share
  one computation). No line when not over a cuttable clip;
  Escape, pointer-leave and switching tools clear it.
- Touch has no hover: touch-drag with the Razor tool shows the
  preview under the finger (tracked by x against the grabbed
  clip), release cuts at that frame, cancel cuts nothing.
  Timeline scrolling stays on the scrollbar thumb / Hand tool.

### 25.3 Manual check

1. Drag the playhead head along the ruler — the readout pill
   follows and the timecode lands on exact frames.
2. Grab the playhead line down in the lanes and drag — it
   scrubs; the clip under it does not move.
3. With Snap on, scrub near a clip edge — the playhead sticks
   to the edge.
4. Press B, hover a clip — amber line + frame label track the
   pointer; click and confirm the split is at the labelled frame.
5. On a phone: Razor touch-drag positions the line, release cuts.

Verified by `scripts/verify-fix10.mjs` (**17/17 checks**, zero
console/page errors) at 400% zoom: ruler click → exactly
5,000,000 µs; head drag → 6,500,000 µs; lane grab → 7,500,000 µs
with the clip unmoved; snap click 5 px from the 1.2 s edge →
1,200,000 µs; razor hover at 8.0 s → preview frame 240, hover
2 px right → frame 241 (8,033,334 µs), click split start/end
both exactly 8,033,334 µs; touch drag preview frame 195
(6,500,000 µs), release split exactly there. Plus a unit test
for `snapToFrameUs` in `src/timeline/time.test.ts`.

Screenshots: `docs/screenshots/fix10-playhead-1280x800.png`
(head + readout mid-scrub), `docs/screenshots/fix10-razor-preview-1280x800.png`
(preview line + frame label over Interview A).

## 26. Fix round 11 manual checklist (2026-12-30) — export renders the edited timeline

User report: "it exports only the raw main file...not the edited
video file." Reproduced with a real imported file (8 s testsrc2 +
tone WebM — seed/mock clips hid it): razor-split to keep only the
middle ~2–5 s, ripple-deleted head and tail, Black & White effect,
Title text overlay trimmed to 3 s, Draft 720p export. Before the
fix both encoder paths produced the dark "src-real.webm —
loading…" placeholder for the whole file (frame mean luma ~21,
colorfulness 0, no picture, no text; duration/audio were correct).

Root causes, all in the export source pool (`src/export/exporter.ts`)
plus one compositing tie:

- Sources were awaited only to metadata (`readyState` 1);
  `resolve()` needs a frame (`readyState` ≥ 2), and a detached
  element may sit at metadata until seeked/played.
- `seekVideo` no-opped when the target equalled `currentTime`
  (clip at 0), so no frame data ever loaded.
- The mid-range appearance gate required `readyState` ≥ 2 before
  seeking/playing, so a clip starting after the range start
  (trimmed/split edits) was never started.
- Under encoder load the element starts ~100 ms behind the
  wall-clock plan; the 80 ms drift-correction seek then held
  `readyState` at 1 for seconds (software decode), placeholder
  throughout. Export drift threshold is now 1 s, the last decoded
  frame is drawn while a seek is in flight, appearance
  seek+play is awaited (seeking during a pending `play()` aborts
  it), and every needed source is primed at its first in-range
  source time before recording.
- Text drew under imported video: the first import lands on V3
  (zIndex 3), tying T1 (zIndex 3). `evaluateFrame` now composites
  Text above Video at equal zIndex (unit test in
  `src/playback/plan.test.ts`).

Verified by `scripts/verify-fix11.mjs` (13/13, zero console/page
errors): both Auto (WebCodecs VP9+Opus) and Software
(MediaRecorder) exports are ~3.24 s (edited range, not raw 8 s)
with audio; frames at 0.5/1.5/2.5 s are the B&W picture
(colorfulness 0–0.01 vs raw 137, mean luma ~126 vs placeholder
~21); MAD vs raw source@3.5 s is 97–98, vs a B&W render of the
same source frame 30–31 (lag + Title text). Screenshot:
`docs/screenshots/fix11-export-edited-1280x800.png`.

Manual check: import a real video, split/trim it, add an effect
and a title, export Draft 720p — the file must show the trimmed
section with the effect and title, on both Auto and Software
engines. Phone H.264 branch still needs the user's device test.

## What to paste back

If anything fails, paste:

1. The full command you ran and its complete output (or a screenshot of
   the error).
2. For the browser step: a screenshot of the page, plus which checklist
   item failed and what you saw instead.
3. Your versions: `node --version`, `npm --version`.
