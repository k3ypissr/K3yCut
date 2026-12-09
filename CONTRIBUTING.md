# Contributing to K3yCut

K3yCut is a professional, open-source video editor that runs entirely
in the browser (React 18 + TypeScript strict + Vite + Tailwind v3).
There is no desktop shell, no Rust, and no installer — the web build
is the release. See `README.md` for what the app does and
`WEB_TEST.md` for how to verify it by hand.

## Ground rules (from the project spec)

1. **One step at a time.** Work on the current step only; never add
   features from later steps. (Step 13 — chroma key, masks,
   stabilization, compound clips, audio tools, TTS, auto-reframe,
   optical-flow slow-mo — starts only when the maintainer asks.)
2. **No fake features.** An unfinished button is disabled with a
   "Coming soon" tooltip. No placeholder code in paths that claim
   to work. No `any`.
3. **Every edit is a reversible command.** UI never mutates the
   project store directly — all mutations go through the command
   history (`src/project/commands.ts`), so every edit is undoable.
4. **Time is integer microseconds.** Never float seconds.
5. **Never block the UI thread.** Probing, thumbnails, waveforms,
   proxies, AI, and export run in background workers with progress
   and cancel.
6. **Non-destructive.** Source files are never modified. A project
   is a `.k3y` JSON file with a `schema_version`.
7. **Clean-room.** Never copy or imitate code, icons, fonts, sounds,
   or assets from CapCut, Adobe, or any proprietary editor. Only
   permissive licenses (MIT / Apache-2.0 / BSD). Log every dependency
   in `THIRD_PARTY_NOTICES.md`.
8. **Honest limits.** If a feature is partial, disabled, or
   unverified on real hardware, the UI and the docs say so — never
   claim behaviour you did not measure.

## Development

```powershell
npm install
npm run dev        # Vite dev server → http://localhost:5173
npm run typecheck  # tsc, strict, no emit
npm run lint       # eslint
npm test -- --run  # Vitest (471 tests)
npm run build      # typecheck + Vite production build
npm run preview    # serve the production build → http://localhost:4173
```

All four checks must pass with zero errors before a change is
considered done. The Playwright verification scripts live in
`scripts/` (`verify-stepN.mjs`); a new feature needs a Vitest test
and, for UI behaviour, a check in the matching verify script.

## Where things live

| Area | Location |
|---|---|
| App shell, menus, panels | `src/App.tsx`, `src/components/` |
| Project model, commands, undo/redo, save/open, autosave | `src/project/` |
| Timeline canvas + model | `src/components/Timeline*.tsx`, `src/timeline/` |
| Playback engine, compositor, transport | `src/playback/` |
| Media import, indexer, IndexedDB cache + budget | `src/media/` |
| Export (presets, render loop, MediaRecorder) | `src/export/` |
| Creative tools (keyframes, text, transitions, LUTs) | `src/creative/`, `src/components/Inspector.tsx` |
| Local AI (Whisper captions, beat detection, bg removal) | `src/ai/` |
| Settings, rebindable keymap, contrast audit | `src/settings/`, `src/keymap.ts` |
| Error boundary, diagnostic log | `src/components/ErrorBoundary.tsx`, `src/diagnostics/` |
| Design tokens (dark + light) | `src/index.css`, `src/theme.ts` |

## Design system

Spec §3 tokens live in `src/index.css` (`--color-*` channels):
workspace `#0B0C10`, panel `#14161C`, raised `#1B1E26`, hairline
`#2A2E3B`, ink `#E8EAF0`, accent cyan `#00D4FF`. Light-theme values
are darkened where the dark token fails 4.5:1 on white. Radius 4px
panels / 6px controls, spacing scale 4/8/12/16, motion 120–180ms
ease-out, nothing decorative. Inter for UI, JetBrains Mono for
timecode, `lucide-react` icons, no emoji in the UI.

## Pull requests

- Keep the change to one step / one concern; small increments, each
  verified (run all four checks and fix every error before
  continuing).
- Update `README.md` (status + mock-vs-real table), `WEB_TEST.md`
  (manual checklist), and `THIRD_PARTY_NOTICES.md` (new
  dependencies) in the same change.
- Every new mutation must be undoable; every new setting must
  persist and take effect (add a Vitest test and a Playwright
  check proving both).
- If the change touches the timeline, playback, or export, re-run
  the relevant `scripts/verify-stepN.mjs` and report the numbers
  (FPS, dropped frames) honestly — including regressions.
- The `main` branch is the release: a PR merges only with all
  checks green and no console errors in the manual flow.
