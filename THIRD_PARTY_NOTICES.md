# Third-Party Notices

K3yCut is MIT-licensed. Every dependency below is used under a permissive
license (MIT / Apache-2.0 / BSD / ISC / OFL-1.1). No proprietary code, icons,
fonts, sounds, or assets from CapCut, Adobe, or any other proprietary editor
are used (clean-room rule, spec §2.8).

K3yCut is web-only (2026-12-06 pivot). There are no Rust or
native-desktop dependencies — the former desktop stack was removed
entirely.

## JavaScript / TypeScript

| Package | Version | License |
|---------|---------|---------|
| react | 18.x | MIT |
| react-dom | 18.x | MIT |
| vite | 6.x | MIT |
| @vitejs/plugin-react | 4.x | MIT |
| typescript | 5.8.x | Apache-2.0 |
| tailwindcss | 3.4.x | MIT |
| postcss | 8.x | MIT |
| autoprefixer | 10.x | MIT |
| react-resizable-panels | 2.1.x | MIT |
| lucide-react | 0.525.x | ISC |
| zustand | 5.x | MIT |
| immer | 11.x | MIT |
| mp4-muxer | 5.2.2 | MIT |
| webm-muxer | 5.1.4 | MIT |
| fast-check | 4.x | MIT |
| playwright-core | 1.x | Apache-2.0 |
| @fontsource/inter | 5.x | MIT (font files: OFL-1.1) |
| @fontsource/jetbrains-mono | 5.x | MIT (font files: OFL-1.1) |
| vitest | 3.x | MIT |
| @vitest/coverage-v8 | 3.x | MIT |
| jsdom | 26.x | MIT |
| @testing-library/react | 16.x | MIT |
| @testing-library/jest-dom | 6.x | MIT |
| eslint | 9.x | MIT |
| @eslint/js | 9.x | MIT |
| typescript-eslint | 8.x | BSD-2-Clause |
| eslint-plugin-react-hooks | 5.x | MIT |
| eslint-plugin-react-refresh | 0.4.x | MIT |
| eslint-config-prettier | 10.x | MIT |
| globals | 16.x | MIT |
| prettier | 3.x | MIT |

## Fonts

- **Inter** — SIL Open Font License 1.1, bundled locally via
  `@fontsource/inter`.
- **JetBrains Mono** — SIL Open Font License 1.1, bundled locally via
  `@fontsource/jetbrains-mono`.

## Runtime-loaded AI (Step 11 — CDN, not bundled)

These are loaded lazily from the jsDelivr CDN at runtime on first
use (`src/ai/loader.ts`), never bundled and never installed via
npm — `npm install @huggingface/transformers onnxruntime-web` is
still pending the user's approval. They are downloaded once and
cached by the browser.

| Package / Model | Version | License |
|-----------------|---------|---------|
| @huggingface/transformers | 3.7.2 | Apache-2.0 |
| onnxruntime-web (WASM files, via transformers.js) | 1.22.0-dev.20250409-89f8206ba4 | MIT |
| onnx-community/whisper-tiny (Whisper tiny, quantized) | — (Hub, 2025-06-19) | MIT (OpenAI Whisper) |
| Xenova/modnet (MODNet, quantized) | — (Hub, 2025-10-26) | Apache-2.0 |

## Media (fix round 7 — WebCodecs export)

FFmpeg is **not linked and not bundled as a native binary**. The
web-only export muxes WebCodecs output with pure-JS muxers
(`mp4-muxer` for MP4, `webm-muxer` for WebM — both MIT, listed
above). FFmpeg.wasm is not used; if it is ever added, its
licenses (LGPL/GPL, depending on build) will be recorded here.
