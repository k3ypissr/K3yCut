/**
 * Beat markers (Step 11, web-only).
 *
 * Detected beats live outside the project: they are analysis
 * results, not edits, so they never touch the undo history or the
 * dirty flag. The timeline reads them for drawing and snapping;
 * the Captions panel writes them after a detection run. One set at
 * a time (the latest run wins); clearing is explicit.
 */

import { create } from "zustand";

interface BeatStore {
  /** Beat times, integer microseconds, ascending. */
  markersUs: number[];
  /** Tempo of the latest run, or null when none. */
  bpm: number | null;
  /** 0–1 confidence of the latest run, or null. */
  confidence: number | null;
  /** What was analysed, e.g. "Voiceover.wav". */
  sourceLabel: string | null;
  setBeats: (beats: {
    markersUs: number[];
    bpm: number;
    confidence: number;
    sourceLabel: string;
  }) => void;
  clearBeats: () => void;
}

export const useBeatStore = create<BeatStore>()((set) => ({
  markersUs: [],
  bpm: null,
  confidence: null,
  sourceLabel: null,
  setBeats: (beats) =>
    set({
      markersUs: beats.markersUs,
      bpm: beats.bpm,
      confidence: beats.confidence,
      sourceLabel: beats.sourceLabel,
    }),
  clearBeats: () =>
    set({ markersUs: [], bpm: null, confidence: null, sourceLabel: null }),
}));
