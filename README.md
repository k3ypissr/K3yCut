# K3yCut

A professional, open-source video editor that runs **entirely in the browser**.
Premiere-style layout, CapCut-style simplicity. No accounts, no watermarks,
no telemetry, no paywalls, no install.

**Try it now — no setup:** https://k3ypissr.github.io/K3yCut/

![MIT License](https://img.shields.io/badge/license-MIT-green)
![Web only](https://img.shields.io/badge/platform-web-blue)
![React 18](https://img.shields.io/badge/React-18-61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)

## What you can do with it

**Edit**
- Premiere-style timeline: canvas-based, virtualized (smooth at 500 clips),
  unlimited tracks — every clip you import lands on its own new track
- Move, trim, split (Ctrl+B), delete, ripple delete, duplicate — all undoable
  (200-step history, Ctrl+Z / Ctrl+Shift+Z)
- Easy playhead: grab the big playhead head, drag anywhere on the ruler, or
  grab the playhead line in the lanes — it frame-snaps, edge-snaps with Snap
  on, and shows a timecode readout while you scrub. With the Razor tool (B),
  hovering a clip shows a preview line + exact frame label, and the click
  cuts exactly there (on touch: drag to position, release to cut)
- J/K/L shuttle, frame stepping, in/out points with loop, markers, snap
- Transform gizmos right on the preview: drag to move, corner handles to scale
- Save and open projects as `.k3y` files (Ctrl+S / Ctrl+O), with autosave and
  crash recovery — your work survives a refresh

**Effects, animations & filters — all customizable**
- 12 effect presets: Vivid, Faded, Black & White, Noir, Sepia, Vintage, Warm,
  Cool, High Contrast, Soft Focus, Matte, Vignette
- 10 built-in LUTs in the Filters/LUTs tab — Cinematic Teal & Orange, Vintage
  Film, Warm Sunset, Cool Blue, Black & White, Matte Fade, Vivid Pop, Soft
  Pastel, Night Neon and Golden Hour — ready to apply with no file to find
  first. They are original 17³ `.cube` looks generated for K3yCut, load only
  when clicked, and work with the LUT strength slider; importing your own
  `.cube` file still works exactly as before
- 16 CapCut-style clip animations: Fade In/Out, Slide In (all four directions),
  Zoom In/Out, Pop, Bounce, Spin In, Pulse, Float, Shake, Fly + Zoom, Spin + Fade
- 11 Trending / Reels-style presets: Beat Zoom, Zoom Punch, Flash Pop,
  Hard Shake, Spin Pop, Slow Zoom (Ken Burns), Wobble, Slide + Fade, Spin Out,
  Swipe Up, Speed Ramp (50% → 200%)
- 9 transitions: Dissolve, Wipe, Slide, Flash, Zoom Blur, Push, Cross Zoom,
  Iris, Fade to Black
- Every applied effect, animation and filter is tunable: **Strength** sliders
  for effects (0% = untouched frame), **Sepia / Hue / Blur** sliders, **LUT
  strength**, animation **speed** (0.5 / 1 / 2 s — re-times the animation
  already on the clip), clip **opacity** and **speed**. Whole-clip motions
  (Beat Zoom, Hard Shake, Slow Zoom, Wobble, Pulse, Float, Shake) don't use
  a duration — they get a **Speed multiplier** (0.5× / 1× / 2× / 3×) in the
  Inspector's Animation section instead: loops repeat faster, Slow Zoom
  finishes its drift earlier and holds the end frame, and the clip stays
  the same length. Everything you apply writes real keyframes you can see
  and edit in the Inspector's Animation section — nothing is a fake tile
- Keyframes for position, scale, rotation and opacity, with a curve editor;
  speed / reverse / freeze; text clips with stroke, shadow, pill background
  and entrance presets (Typewriter, Pop, Slide, Bounce)

**Local AI (in-browser, nothing is uploaded)**
- Auto-captions with Whisper (tiny model, ~43 MB one-time download), live
  dictation, or manual transcript timing — captions land as editable text
  clips, with `.srt` / `.vtt` import and export
- Beat detection (pure DSP, no model) — markers on the ruler, snap-aware
- Experimental background removal (MODNet, in-browser)

**Playback & export**
- Live Canvas 2D compositor with blend modes, audio master clock, real audio
  (volume/pan, mute/solo per track), aspect switcher (16:9 / 9:16 / 1:1 / 4:5 /
  21:9) with blur or colour fill
- Export uses your device's own encoder (WebCodecs): H.264 / MP4 on
  Android phones, VP9 / WebM where the browser has no H.264 — with a
  software fallback, pre-flight checks, progress/cancel and read-back
  verification of the file. YouTube 1080p / 4K / 9:16 presets, audio-only
  WAV, and a light **Draft 720p** preset for phones (the default on
  small screens and low-memory devices)

**Workspaces & themes**
- Five workspaces that actually do different things — Edit, Color, Audio,
  Captions, Effects — each sets its own Project tab and Inspector focus
- Light theme is the default (dark is one click away in the title bar);
  Simple/Pro modes; every panel resizable, collapsible and maximizable
- Usable on a phone: at 360px wide the menus and title bar stay on one
  line each and scroll sideways with no visible scrollbar (swipe to reach
  every menu and workspace tab), while theme, Settings and Export stay
  pinned at the right end; the export panel fits with thumb-sized preset
  cards, and the Draft 720p preset is picked by default

## Run it locally

**Node.js 20+ only** — https://nodejs.org/ (LTS recommended). That's the
whole list: no Rust, no MSVC Build Tools, no Visual Studio, no installer.

```powershell
npm install
npm run dev          # → http://localhost:5173
npm run build        # production build
npm run preview      # serve the production build locally
npm run typecheck
npm run lint
npm test -- --run    # Vitest, single run
```

Your projects and media stay on your machine: projects are `.k3y` JSON files
you download, media is cached in IndexedDB (256 MB–4 GB budget, oldest-first
eviction), autosaves live in localStorage. No cookies, no accounts, nothing
is uploaded — the only network use is the one-time AI model/library download.

## Shortcuts

`Space` play/pause · `J`/`K`/`L` shuttle · `←`/`→` frame step ·
`Shift+←`/`→` second step · `Home`/`End` start/end · `I`/`O` in/out ·
`M` marker · `V` Select · `B` Razor · `H` Hand · `Z` Zoom · `S` snap ·
`+`/`−` timeline zoom · `Ctrl+B` split · `Delete` delete ·
`Shift+Delete` ripple delete · `Ctrl+D` duplicate · `Ctrl+Z` undo ·
`Ctrl+Shift+Z` redo · `Ctrl+S` save · `Ctrl+I` import · `Ctrl+E` export ·
`Ctrl+/` shortcuts dialog. Every shortcut is rebindable in
Settings → Keyboard shortcuts.

## Honest limits

- Export uses the device's encoder when the browser offers one (H.264 on
  most Android phones); where there is no hardware encoder it falls back
  to the browser's software encoder, then to MediaRecorder. Hardware
  H.264 export on a real phone has not been verified by us yet — see
  `WEB_TEST.md` §22 for what to check.
- WebM exports from the device encoder carry duration metadata; the old
  MediaRecorder path still produces WebM without it, so MP4 stays the
  default there.
- The Glitch transition is disabled — it needs per-slice displacement the
  Canvas 2D compositor can't do (planned with a WebGL2 compositor).
- AI models load from a CDN on first use (not bundled); Whisper tiny
  mishears uncommon words; background removal on real people is unverified.
- Reversed clips' audio plays forward; LUTs don't apply to text layers.

## Tech stack

| Layer | Choice |
|---|---|
| App | React 18, TypeScript (strict), Vite, Tailwind CSS — web-only |
| State | Zustand + Immer, command-pattern undo/redo (200 steps) |
| Timeline | HTML5 Canvas 2D, virtualized |
| Tests | Vitest + fast-check, Playwright verification scripts |
| Media | WebCodecs + MediaRecorder in the browser (no native FFmpeg) |
| Cache | IndexedDB for media, thumbnails, waveforms, proxies |
| AI | ONNX Runtime Web (Whisper / MODNet, in-browser) |

## Verification

541 Vitest tests pass (including 10,000 fast-check fuzz iterations asserting
every command's apply-then-invert returns the original project). Playwright
scripts in `scripts/verify-*.mjs` check the real app in a browser — timeline
editing, save/open, media import, playback, export, effects, animations and
the AI tools — with screenshots in `docs/screenshots/`. See `WEB_TEST.md`
for the full verification history and the manual checklist.

## Contributing

See `CONTRIBUTING.md`. Third-party licenses: `THIRD_PARTY_NOTICES.md`.

## License

MIT — see `LICENSE`.

> **History note:** K3yCut started as a Tauri v2 + Rust desktop app. On
> 2026-12-06 the user chose web-only after three Windows toolchain failures
> in a row (missing `icon.ico`, a GNU/MinGW Rust toolchain, then a missing
> `link.exe` / VS Build Tools). The desktop shell, Cargo workspace, and Rust
> crates were deleted; there is no Tauri code left in this repo.
