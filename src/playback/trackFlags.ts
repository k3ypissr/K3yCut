/**
 * Track flags (audit fix, web-only) — Zustand store.
 *
 * Steps 2–4 kept the timeline track toggles (eye / lock / mute / solo)
 * as local React state inside Timeline.tsx, so the playback engine
 * never saw them: Mute and Solo were labelled "visual only" and did
 * nothing to the sound, and hiding a track did not hide it from the
 * Program monitor either. The flags now live here, shared by the
 * Timeline (which toggles them) and the engine (which honours them).
 *
 * Track ids are the timeline ids ("T1", "V2", "V1", "A1") — the same
 * ids the project store uses for its tracks.
 */

import { create } from "zustand";
import type { Project } from "../project/types";

export interface TrackFlags {
  visible: boolean;
  locked: boolean;
  muted: boolean;
  solo: boolean;
}

export const DEFAULT_TRACK_FLAGS: TrackFlags = {
  visible: true,
  locked: false,
  muted: false,
  solo: false,
};

export function defaultFlagsFor(trackIds: string[]): Record<string, TrackFlags> {
  const out: Record<string, TrackFlags> = {};
  for (const id of trackIds) out[id] = { ...DEFAULT_TRACK_FLAGS };
  return out;
}

interface TrackFlagsState {
  flags: Record<string, TrackFlags>;
  ensureTracks: (trackIds: string[]) => void;
  toggleFlag: (trackId: string, key: keyof TrackFlags) => void;
  getFlags: (trackId: string) => TrackFlags;
}

export const useTrackFlagsStore = create<TrackFlagsState>()((set, get) => ({
  flags: {},

  ensureTracks: (trackIds) => {
    const missing = trackIds.filter((id) => get().flags[id] === undefined);
    if (missing.length === 0) return;
    set((state) => {
      const flags = { ...state.flags };
      for (const id of missing) flags[id] = { ...DEFAULT_TRACK_FLAGS };
      return { flags };
    });
  },

  toggleFlag: (trackId, key) =>
    set((state) => {
      const current = state.flags[trackId] ?? { ...DEFAULT_TRACK_FLAGS };
      return {
        flags: { ...state.flags, [trackId]: { ...current, [key]: !current[key] } },
      };
    }),

  getFlags: (trackId) => get().flags[trackId] ?? { ...DEFAULT_TRACK_FLAGS },
}));

/** Pure helper: is this track audible given the flags + the project? */
export function isTrackAudible(
  project: Project,
  trackId: string,
  flags: Record<string, TrackFlags>,
): boolean {
  const audibleKinds = project.tracks.filter(
    (t) => t.kind === "Audio" || t.kind === "Video",
  );
  const anySolo = audibleKinds.some((t) => flags[t.id]?.solo === true);
  if (anySolo) return flags[trackId]?.solo === true;
  return flags[trackId]?.muted !== true;
}

/** Track ids (project order) whose eye toggle is off. */
export function hiddenTrackIds(
  project: Project,
  flags: Record<string, TrackFlags>,
): ReadonlySet<string> {
  return new Set(
    project.tracks.filter((t) => flags[t.id]?.visible === false).map((t) => t.id),
  );
}
