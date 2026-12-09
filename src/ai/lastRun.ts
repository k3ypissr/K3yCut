/**
 * Last AI run record (Step 11, web-only).
 *
 * A tiny module-level record of the most recent caption / beat /
 * background-removal run, so the Playwright debug handle (and the
 * panel's result summary) can say exactly which engine produced
 * which result — never a guess. Not project state: it is never
 * saved, undone, or serialised.
 */

export type CaptionEngineId = "whisper" | "dictation" | "transcript" | "import";

export interface LastCaptionRun {
  engine: CaptionEngineId;
  /** Human engine label, e.g. "Whisper tiny (transformers.js)". */
  engineLabel: string;
  /** Segments produced (before placement). */
  segments: number;
  /** Clips placed on T1. */
  placed: number;
  /** Segments dropped (no free frame on T1). */
  dropped: number;
  /** Source clip label, or null for imports. */
  sourceLabel: string | null;
  /** Clip ids placed (for the Playwright check). */
  clipIds: string[];
  atMs: number;
}

export interface LastBeatRun {
  bpm: number;
  beats: number;
  confidence: number;
  sourceLabel: string;
  atMs: number;
}

let lastCaptionRun: LastCaptionRun | null = null;
let lastBeatRun: LastBeatRun | null = null;

export function recordCaptionRun(run: LastCaptionRun): void {
  lastCaptionRun = run;
}

export function getLastCaptionRun(): LastCaptionRun | null {
  return lastCaptionRun;
}

export function recordBeatRun(run: LastBeatRun): void {
  lastBeatRun = run;
}

export function getLastBeatRun(): LastBeatRun | null {
  return lastBeatRun;
}
