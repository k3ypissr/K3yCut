/**
 * Local AI (Step 11, web-only) — public surface.
 *
 * Everything here runs in the browser: Whisper captions via
 * transformers.js (ONNX Runtime Web), Web Speech dictation, .srt /
 * .vtt subtitles, DSP beat detection, and ONNX background removal.
 * See each module's header for what runs where.
 */

export * from "./subtitles";
export * from "./captions";
export * from "./beats";
export * from "./beatStore";
export * from "./models";
export * from "./lastRun";
export { default as CaptionsPanel } from "./CaptionsPanel";
