/**
 * Playback state (Step 8, web-only) — Zustand store.
 *
 * Holds the playhead, transport state (playing, shuttle rate, in/out,
 * loop), the monitor aspect/fill, and the run stats the engine
 * reports (dropped frames, sync drift, clock kind). The Timeline,
 * the Program monitor and the App keymap all read/write this one
 * store, so scrubbing, Space, J/K/L and the monitor buttons can never
 * disagree about where the playhead is.
 *
 * The engine (`src/playback/engine.ts`) is the only writer of the
 * playhead while playing; everything else writes through `seekTo`,
 * which bumps `seekNonce` so the engine re-bases its clock instead
 * of fighting the scrub.
 *
 * Times are integer microseconds (spec rule 1). The playhead is NOT
 * part of the project, so it never touches undo history or the dirty
 * flag.
 */

import { create } from "zustand";
import { DEFAULT_ASPECT_ID } from "./aspects";
import type { FillMode } from "./aspects";
import { nextShuttleRate } from "./transport";

export type ClockKind = "audio" | "performance" | "none";

export interface PlaybackStats {
  /** Frames dropped this run (frame-index gaps). */
  droppedFrames: number;
  /** Frames presented while a video source was still seeking. */
  staleFrames: number;
  /** Frames the compositor presented this run. */
  framesPresented: number;
  /** Largest |video.currentTime - target| seen, milliseconds. */
  maxVideoDriftMs: number;
  /** Most recent |video.currentTime - target|, milliseconds. */
  lastVideoDriftMs: number;
  /** Which clock is driving the playhead right now. */
  clockKind: ClockKind;
  /** Audio buffers that failed to decode (asset ids). */
  audioSkipped: string[];
}

export const EMPTY_STATS: PlaybackStats = {
  droppedFrames: 0,
  staleFrames: 0,
  framesPresented: 0,
  maxVideoDriftMs: 0,
  lastVideoDriftMs: 0,
  clockKind: "none",
  audioSkipped: [],
};

export interface PlaybackState {
  playheadUs: number;
  playing: boolean;
  /** Shuttle rate: -4/-2/-1/0/1/2/4. 0 means paused. */
  rate: number;
  inUs: number | null;
  outUs: number | null;
  loop: boolean;
  aspect: string;
  fillMode: FillMode;
  /** Master playback volume, percent (0–200). Audit fix: the
   * Inspector's Volume/Pan fields were local UI state the engine
   * never saw — they now live here and drive the engine's master
   * gain / stereo panner. */
  volume: number;
  /** Master playback pan, percent (-100 left … 100 right). */
  pan: number;
  /** Bumped on every explicit seek so the engine re-bases its clock. */
  seekNonce: number;
  stats: PlaybackStats;
  /** Set the playhead without re-basing (engine's own advance). */
  setPlayhead: (us: number) => void;
  /** Seek: set the playhead and tell the engine to re-base. */
  seekTo: (us: number) => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  setRate: (rate: number) => void;
  /** J/K/L shuttle: J/L step the rate, K stops. */
  shuttle: (key: "j" | "k" | "l") => void;
  setInPoint: (us: number) => void;
  setOutPoint: (us: number) => void;
  clearInOut: () => void;
  toggleLoop: () => void;
  setAspect: (aspect: string) => void;
  setFillMode: (fillMode: FillMode) => void;
  setVolume: (volume: number) => void;
  setPan: (pan: number) => void;
  updateStats: (patch: Partial<PlaybackStats>) => void;
  resetStats: () => void;
}

export const usePlaybackStore = create<PlaybackState>()((set, get) => ({
  playheadUs: 0,
  playing: false,
  rate: 0,
  inUs: null,
  outUs: null,
  loop: false,
  aspect: DEFAULT_ASPECT_ID,
  fillMode: "blur",
  volume: 100,
  pan: 0,
  seekNonce: 0,
  stats: { ...EMPTY_STATS },

  setPlayhead: (us) => {
    const clamped = Math.max(0, Math.floor(us));
    if (get().playheadUs !== clamped) set({ playheadUs: clamped });
  },

  seekTo: (us) => {
    const clamped = Math.max(0, Math.floor(us));
    set((state) => ({ playheadUs: clamped, seekNonce: state.seekNonce + 1 }));
  },

  setPlaying: (playing) => {
    const state = get();
    if (state.playing === playing) return;
    set({ playing, rate: playing ? (state.rate === 0 ? 1 : state.rate) : 0 });
  },

  togglePlay: () => {
    get().setPlaying(!get().playing);
  },

  setRate: (rate) => {
    set({ rate, playing: rate !== 0 });
  },

  shuttle: (key) => {
    const next = nextShuttleRate(get().rate, key);
    get().setRate(next);
  },

  setInPoint: (us) => {
    const state = get();
    const inUs = Math.max(0, Math.floor(us));
    // An in point at or after the out point clears the out point.
    set({ inUs, outUs: state.outUs !== null && state.outUs <= inUs ? null : state.outUs });
  },

  setOutPoint: (us) => {
    const state = get();
    const outUs = Math.max(0, Math.floor(us));
    // An out point at or before the in point clears the in point.
    set({ outUs, inUs: state.inUs !== null && state.inUs >= outUs ? null : state.inUs });
  },

  clearInOut: () => set({ inUs: null, outUs: null }),

  toggleLoop: () => set((state) => ({ loop: !state.loop })),

  setAspect: (aspect) => set({ aspect }),

  setFillMode: (fillMode) => set({ fillMode }),

  setVolume: (volume) =>
    set({ volume: Math.min(200, Math.max(0, Math.round(volume))) }),

  setPan: (pan) => set({ pan: Math.min(100, Math.max(-100, Math.round(pan))) }),

  updateStats: (patch) =>
    set((state) => ({ stats: { ...state.stats, ...patch } })),

  resetStats: () => set({ stats: { ...EMPTY_STATS, audioSkipped: [] } }),
}));
