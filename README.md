<p align="center">
  <img src="assets/banner.svg" alt="K3yCut — professional video editing, entirely in your browser" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-00708F" alt="MIT License"></a>
  <a href="https://k3ypissr.github.io/K3yCut/"><img src="https://img.shields.io/badge/live_demo-k3ypissr.github.io-00708F" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/React-18-61DAFB" alt="React 18">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6" alt="TypeScript strict">
  <img src="https://img.shields.io/badge/built_with-Vite-646CFF" alt="Built with Vite">
  <img src="https://img.shields.io/badge/No_account-No_watermark-2EA44F" alt="No account, no watermark">
</p>

<h2 align="center">▶ <a href="https://k3ypissr.github.io/K3yCut/">Try it now — no setup</a></h2>

<p align="center">
  Works on desktop and phone. Nothing to install, no account to create —
  and your media never leaves your device.
</p>

![The K3yCut editor: media panel, program preview, inspector and multi-track timeline in the light theme](docs/screenshots/hero-editor-1920x1080.png)

## Why K3yCut

Most browser editors ask for an account, stamp a watermark on your export,
or upload your footage to someone else's server. K3yCut does none of that.

- **Free forever** — open source under the MIT license, no paywall, no
  premium tier, no export limits.
- **Private by design** — editing, effects, AI captions and export all run
  locally in your browser. No accounts, no telemetry, no uploads.
- **Familiar where it counts** — a Premiere-style layout (Project panel,
  Program monitor, Inspector, multi-track timeline) with CapCut-style
  one-click effects, animations and trending presets.
- **Honest software** — every button in the UI does what it says. Anything
  that isn't implemented yet is visibly disabled with the reason, never
  faked. The [honest limits](#honest-limits) are listed below, not buried.

## Features

### Editing timeline

- Canvas-based, virtualized timeline that stays smooth with 500 clips
- **Unlimited tracks** — every clip you import lands on its own new track
- Move, trim, split, duplicate, delete and ripple-delete, all undoable
  (200-step history)
- A playhead that's easy to grab: big head on the ruler, drag anywhere on
  the ruler or grab the line in the lanes, frame-snapping with a live
  timecode readout while you scrub
- **Razor preview line** — hover a clip with the Razor tool and see the
  exact frame you'll cut at before you click (on touch: drag to position,
  release to cut)
- J/K/L shuttle, frame stepping, in/out points with loop, markers, snap
- Transform gizmos right on the preview: drag to move, corner handles to
  scale
- Projects save and open as `.k3y` files, with autosave and crash recovery
  — your work survives a refresh

### Effects, animations & filters — all customizable

| | |
|---|---|
| **12 one-click effects** | Vivid, Faded, Black & White, Noir, Sepia, Vintage, Warm, Cool, High Contrast, Soft Focus, Matte, Vignette |
| **10 built-in LUTs** | Cinematic Teal & Orange, Vintage Film, Warm Sunset, Cool Blue, Black & White, Matte Fade, Vivid Pop, Soft Pastel, Night Neon, Golden Hour — original 17³ `.cube` looks, plus import your own `.cube` files |
| **16 CapCut-style animations** | Fade In/Out, Slide In (all four directions), Zoom In/Out, Pop, Bounce, Spin In, Pulse, Float, Shake, Fly + Zoom, Spin + Fade |
| **11 Trending presets** | Beat Zoom, Zoom Punch, Flash Pop, Hard Shake, Spin Pop, Slow Zoom (Ken Burns), Wobble, Slide + Fade, Spin Out, Swipe Up, Speed Ramp |
| **9 transitions** | Dissolve, Wipe, Slide, Flash, Zoom Blur, Push, Cross Zoom, Iris, Fade to Black |

Nothing is a fixed tile. Every applied effect, animation and filter is
tunable — **strength** sliders (0% = untouched frame), sepia/hue/blur
channels, **LUT strength**, animation duration, and a **speed multiplier**
(0.5× / 1× / 2× / 3×) for whole-clip motions like Beat Zoom. Presets write
real keyframes, so anything you apply can be opened up and edited by hand.

### Keyframes, text & captions

- Keyframe animation for position, scale, rotation and opacity, with a
  curve editor; speed ramping, reverse and freeze
- Text clips with stroke, shadow and pill background, plus entrance
  presets (Typewriter, Pop, Slide, Bounce)
- Captions as editable text clips, with `.srt` / `.vtt` import and export

### Local AI — in your browser, nothing uploaded

- **Auto-captions** with Whisper (tiny model) running on your device,
  plus live dictation and manual transcript timing
- **Beat detection** (pure DSP, no model) — markers on the ruler that
  snapping respects
- Experimental **background removal** (MODNet, in-browser)

### Export — your device's own encoder

Export uses the browser's WebCodecs encoder, so it runs on your hardware:
**H.264 / MP4** on most Android phones, VP9 / WebM where the browser has
no H.264, with a software compatibility fallback. Presets for YouTube
1080p, 4K and vertical 9:16, audio-only WAV, and a light **Draft 720p**
preset that's the default on phones and low-memory devices. Pre-flight
checks, progress with cancel, and read-back verification of the finished
file are built in.

### Workspaces, themes & mobile

- Five workspaces that actually do different work — **Edit, Color, Audio,
  Captions, Effects** — each sets its own Project tab and Inspector focus
- Light theme by default, dark theme one click away; Simple/Pro modes;
  every panel resizable, collapsible and maximizable
- Aspect switcher (16:9 / 9:16 / 1:1 / 4:5 / 21:9) with blur or colour fill
- Usable on a phone: at 360px wide the menus and title bar stay on one
  line each and scroll sideways with no visible scrollbar, while theme,
  Settings and Export stay pinned at the right end

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/fix10-razor-preview-1280x800.png" alt="Razor tool hover preview line showing the exact cut frame">
      <br><sub><b>Exact-frame cutting</b> — the Razor preview line shows the frame you'll cut at, before you click.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/fix9-lut-applied-1280x800.png" alt="Built-in LUT applied to a clip with the strength slider in the Inspector">
      <br><sub><b>Built-in LUTs</b> — 10 ready-made looks with a strength slider, no file to find first.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/fix7-export-1280x800.png" alt="Export panel with Draft 720p preset and device encoder detection">
      <br><sub><b>Hardware export</b> — the panel names the encoder it found on your device, Draft 720p first for phones.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/fix8-menubar-mobile-360x800.png" alt="K3yCut on a 360px phone screen with a single-line scrollable menubar">
      <br><sub><b>On your phone</b> — single-line scrollable menus, Export always pinned within thumb reach.</sub>
    </td>
  </tr>
</table>

## Quick start

**Use it online** — open [k3ypissr.github.io/K3yCut](https://k3ypissr.github.io/K3yCut/)
and start editing. That's the whole setup.

**Run it locally** — Node.js 20+ is the only requirement
([nodejs.org](https://nodejs.org/), LTS recommended). No native toolchain,
no installer.

```bash
npm install
npm run dev          # → http://localhost:5173
npm run build        # production build
npm run preview      # serve the production build locally
```

Your projects and media stay on your machine: projects are `.k3y` JSON
files you download, media is cached in IndexedDB, autosaves live in
localStorage. No cookies, no accounts, nothing is uploaded — the only
network use is the one-time AI model download if you use the AI tools.

## Keyboard shortcuts

| Shortcut | Action | Shortcut | Action |
|---|---|---|---|
| `Space` | Play / pause | `V` / `B` / `H` / `Z` | Select / Razor / Hand / Zoom tool |
| `J` / `K` / `L` | Shuttle reverse / stop / forward | `Ctrl+B` | Split at playhead |
| `←` / `→` | Step one frame | `Delete` | Delete selection |
| `Shift+←` / `Shift+→` | Step one second | `Shift+Delete` | Ripple delete |
| `Home` / `End` | Go to start / end | `Ctrl+D` | Duplicate selection |
| `I` / `O` | Set in / out point | `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / redo |
| `M` | Add marker | `Ctrl+S` | Save project |
| `S` | Toggle snapping | `Ctrl+I` | Import media |
| `+` / `−` | Zoom timeline in / out | `Ctrl+E` | Export |
| `\` | Zoom timeline to fit | `Ctrl+/` or `?` | Shortcuts dialog |

Every shortcut is rebindable in Settings → Keyboard shortcuts.

## Honest limits

K3yCut would rather tell you than surprise you:

- **GIF export** is disabled — the browser encoders available to a web
  app don't produce GIF.
- **Glitch transition** is disabled — it needs per-slice displacement the
  Canvas 2D compositor can't do; it arrives with a WebGL2 compositor.
- **AI models download on first use** from a CDN (Whisper tiny is ~43 MB)
  and are cached afterwards; they are not bundled with the app. Whisper
  tiny can mishear uncommon words, and background removal is experimental.
- **Hardware export depends on your browser and device** — where no
  hardware encoder is offered, export falls back to the browser's
  software encoder, then to MediaRecorder. The export panel always names
  the path it will use.
- **Reversed clips' audio plays forward**, and **LUTs don't apply to
  text clips**.
- The finished export is assembled in memory before download; a
  pre-flight check warns you when the estimated file exceeds 150 MB.

## Tech stack

| Layer | Choice |
|---|---|
| App | React 18, TypeScript (strict), Vite, Tailwind CSS — web-only |
| State | Zustand + Immer, command-pattern undo/redo (200 steps) |
| Timeline | HTML5 Canvas 2D, virtualized |
| Media | WebCodecs + MediaRecorder in the browser (no native FFmpeg) |
| Cache | IndexedDB for media, thumbnails, waveforms, proxies |
| AI | ONNX Runtime Web (Whisper / MODNet, in-browser) |
| Tests | Vitest + fast-check, Playwright verification scripts |

## Verification

563 Vitest tests pass, including 10,000 fast-check fuzz iterations
asserting every editing command's apply-then-invert returns the original
project. Playwright scripts in `scripts/verify-*.mjs` exercise the real
app in a browser — timeline editing, save/open, media import, playback,
export, effects, animations and the AI tools — with screenshots in
`docs/screenshots/`. See [`WEB_TEST.md`](WEB_TEST.md) for the full
verification history and manual checklists.

```bash
npm run typecheck
npm run lint
npm test -- --run    # Vitest, single run
```

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Third-party licenses are listed
in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## License

MIT — see [`LICENSE`](LICENSE).

---

<p align="center">
  Built by <a href="https://github.com/k3ypissr">k3ypissr</a> ·
  <a href="https://k3ypissr.github.io/K3yCut/">k3ypissr.github.io/K3yCut</a>
</p>
