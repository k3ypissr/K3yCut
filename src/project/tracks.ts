/**
 * Unlimited timeline tracks (workspaces fix).
 *
 * The timeline used to be the fixed four seed tracks (T1/V2/V1/A1).
 * Tracks are now created on demand: every clip dropped from the
 * Project panel lands on its own brand-new track, and the timeline's
 * "+ Track" button adds an empty one. A new track sits above the
 * existing tracks of its kind (higher zIndex within the kind), and
 * takes the next free label for the kind (V3 after V1/V2, A2 after
 * A1, T2 after T1).
 */

import type { Project, Track, TrackKind } from "./types";

function newTrackId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `track-${crypto.randomUUID()}`;
  }
  return `track-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9)}`;
}

const LABEL_PREFIX: Record<TrackKind, string> = {
  Video: "V",
  Audio: "A",
  Text: "T",
  Effect: "E",
};

/** Next free label for a kind, e.g. "V3" when V1 and V2 exist. */
export function nextTrackLabel(project: Project, kind: TrackKind): string {
  const prefix = LABEL_PREFIX[kind];
  let max = 0;
  for (const track of project.tracks) {
    if (track.kind !== kind) continue;
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(track.label);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}${max + 1}`;
}

/**
 * A new empty track of the given kind, placed above the existing
 * tracks of that kind (zIndex one higher than the highest same-kind
 * track, or 0 when it is the first of its kind).
 */
export function createTrackForKind(project: Project, kind: TrackKind): Track {
  const sameKind = project.tracks.filter((t) => t.kind === kind);
  const zIndex =
    sameKind.length === 0
      ? 0
      : Math.max(...sameKind.map((t) => t.zIndex)) + 1;
  return {
    id: newTrackId(),
    kind,
    label: nextTrackLabel(project, kind),
    zIndex,
    muted: false,
    locked: false,
    visible: true,
    clips: [],
  };
}
