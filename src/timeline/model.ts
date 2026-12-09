/**
 * Timeline model (Step 3) — plain typed data, no store, no commands.
 *
 * Clips live here as local state in the Timeline component; Step 4
 * moves them into the project model with undoable commands. All times
 * are integer microseconds (spec rule 1).
 *
 * Virtualization: the canvas only draws clips intersecting the visible
 * time range — see `visibleClips()`. There is no DOM node per clip.
 */

import { secondsToUs } from "./time";

export type TimelineTrackKind = "video" | "audio" | "text";

export interface TimelineTrack {
  id: string;
  label: string;
  kind: TimelineTrackKind;
  /** Row height in CSS pixels (must match the DOM track headers). */
  heightPx: number;
}

export const TIMELINE_TRACKS: TimelineTrack[] = [
  { id: "T1", label: "T1", kind: "text", heightPx: 36 },
  { id: "V2", label: "V2", kind: "video", heightPx: 48 },
  { id: "V1", label: "V1", kind: "video", heightPx: 48 },
  { id: "A1", label: "A1", kind: "audio", heightPx: 48 },
];

/** Ruler height in CSS pixels (must match the DOM "Tracks" corner). */
export const RULER_HEIGHT_PX = 24;

export const TRACK_COLORS: Record<TimelineTrackKind, string> = {
  video: "#3B82F6",
  audio: "#14B8A6",
  text: "#F59E0B",
};

export interface TimelineClip {
  id: string;
  trackId: string;
  name: string;
  kind: TimelineTrackKind;
  /** Timeline start, integer microseconds. */
  startUs: number;
  /** Duration, integer microseconds. Always >= 1 frame. */
  durationUs: number;
  /** Source offset, integer microseconds (unused until Step 6). */
  sourceInUs: number;
  /** Seed for the deterministic pseudo-waveform (audio) / filmstrip. */
  seed: number;
  /**
   * Asset this clip references (Step 7): when the media cache has
   * real thumbnails/peaks for it, the canvas draws those instead of
   * the pseudo filmstrip/waveform. Undefined for debug clips.
   */
  assetId?: string | null;
  /**
   * Step 10: keyframes on this clip (property + time only — the
   * canvas draws diamonds; values live in the project model).
   * Undefined for debug clips.
   */
  keyframes?: Array<{ property: string; timeUs: number }>;
}

export function clipEndUs(clip: TimelineClip): number {
  return clip.startUs + clip.durationUs;
}

/**
 * Base mock timeline — the same 6 clips as Step 2, now in microseconds
 * over a 60 s timeline (previously percentages of the mock width).
 */
export function buildBaseClips(): TimelineClip[] {
  const s = secondsToUs;
  return [
    { id: "clip-t1-1", trackId: "T1", name: "Title card", kind: "text", startUs: s(10.8), durationUs: s(13.2), sourceInUs: 0, seed: 11 },
    { id: "clip-v2-1", trackId: "V2", name: "Overlay / PiP", kind: "video", startUs: s(20.4), durationUs: s(10.8), sourceInUs: 0, seed: 22 },
    { id: "clip-v1-1", trackId: "V1", name: "Interview A", kind: "video", startUs: s(1.2), durationUs: s(15.6), sourceInUs: 0, seed: 33 },
    { id: "clip-v1-2", trackId: "V1", name: "B-roll city", kind: "video", startUs: s(18), durationUs: s(13.2), sourceInUs: 0, seed: 44 },
    { id: "clip-v1-3", trackId: "V1", name: "Drone sunset", kind: "video", startUs: s(32.4), durationUs: s(12), sourceInUs: 0, seed: 55 },
    { id: "clip-a1-1", trackId: "A1", name: "Voiceover", kind: "audio", startUs: s(1.2), durationUs: s(28.8), sourceInUs: 0, seed: 66 },
  ];
}

export function baseTimelineDurationUs(): number {
  return secondsToUs(60);
}

/** Small deterministic PRNG (mulberry32) — same output every run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic 500-clip debug dataset: 125 clips per track, each
 * 0.8–2.0 s with a 0–0.4 s gap, laid out sequentially so no two clips
 * on one track overlap. Total length is ~3 minutes.
 */
export function buildDebugClips(count = 500): TimelineClip[] {
  const rand = mulberry32(42);
  const clips: TimelineClip[] = [];
  const perTrack = Math.ceil(count / TIMELINE_TRACKS.length);
  const names: Record<TimelineTrackKind, string> = {
    video: "Clip",
    audio: "Audio",
    text: "Title",
  };
  let made = 0;
  for (const track of TIMELINE_TRACKS) {
    let cursorUs = 0;
    for (let i = 0; i < perTrack && made < count; i += 1) {
      const durationUs = Math.round((0.8 + rand() * 1.2) * 1_000_000);
      clips.push({
        id: `debug-${track.id}-${i}`,
        trackId: track.id,
        name: `${names[track.kind]} ${i + 1}`,
        kind: track.kind,
        startUs: cursorUs,
        durationUs,
        sourceInUs: 0,
        seed: 1000 + made,
      });
      made += 1;
      cursorUs += durationUs + Math.round(rand() * 400_000);
    }
  }
  return clips;
}

export function timelineDurationUs(clips: TimelineClip[]): number {
  let max = 0;
  for (const clip of clips) max = Math.max(max, clipEndUs(clip));
  return max;
}

/**
 * Virtualization: return only the clips intersecting [viewStartUs,
 * viewEndUs) on any track. Clips touching the edge exactly count as
 * visible so a clip half in view still draws.
 */
export function visibleClips(
  clips: TimelineClip[],
  viewStartUs: number,
  viewEndUs: number,
): TimelineClip[] {
  return clips.filter(
    (clip) => clip.startUs < viewEndUs && clipEndUs(clip) > viewStartUs,
  );
}

/**
 * Deterministic pseudo-waveform peaks for an audio clip: `count`
 * values in [0.15, 1]. Seeded per clip so the waveform never changes
 * between draws. This is NOT real audio — real peaks arrive in Step 7.
 */
export function generatePeaks(seed: number, count: number): number[] {
  const rand = mulberry32(seed);
  const peaks: number[] = [];
  for (let i = 0; i < count; i += 1) {
    peaks.push(0.15 + rand() * 0.85);
  }
  return peaks;
}

/** Snap a time to the nearest candidate within `thresholdUs`, else itself. */
export function snapTimeUs(
  timeUs: number,
  candidates: number[],
  thresholdUs: number,
): number {
  let best = timeUs;
  let bestDist = thresholdUs;
  for (const candidate of candidates) {
    const dist = Math.abs(candidate - timeUs);
    if (dist <= bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

/** Edge times of all clips on one track, for snapping (excludes one id). */
export function trackEdgeTimesUs(
  clips: TimelineClip[],
  trackId: string,
  excludeId?: string,
): number[] {
  const edges: number[] = [];
  for (const clip of clips) {
    if (clip.trackId !== trackId || clip.id === excludeId) continue;
    edges.push(clip.startUs, clipEndUs(clip));
  }
  return edges;
}

export const MIN_CLIP_DURATION_US = 33_333; // 1 frame at 30 fps

/**
 * Pure trim: move one edge of a clip by `deltaUs` (positive = later).
 * Clamps so the duration never goes below one frame and never goes
 * negative; clamps the new start/end against the neighbouring clips
 * on the same track so clips never overlap. Returns the new clip list.
 */
export function trimClip(
  clips: TimelineClip[],
  clipId: string,
  edge: "left" | "right",
  deltaUs: number,
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (target === undefined) return clips;
  const siblings = clips
    .filter((c) => c.trackId === target.trackId && c.id !== clipId)
    .sort((a, b) => a.startUs - b.startUs);
  const prev = siblings.filter((c) => clipEndUs(c) <= target.startUs).at(-1);
  const next = siblings.find((c) => c.startUs >= clipEndUs(target));

  let startUs = target.startUs;
  let durationUs = target.durationUs;
  if (edge === "left") {
    // Same source-start clamp as the project TrimClip command: the
    // left edge cannot move earlier than start − sourceInUs, or the
    // source offset would go negative and the trim would stop being
    // exactly invertible.
    const minStart = Math.max(prev === undefined ? 0 : clipEndUs(prev), target.startUs - target.sourceInUs);
    const maxStart = clipEndUs(target) - MIN_CLIP_DURATION_US;
    startUs = Math.min(maxStart, Math.max(minStart, target.startUs + deltaUs));
    durationUs = clipEndUs(target) - startUs;
  } else {
    const maxEnd =
      next === undefined ? Number.MAX_SAFE_INTEGER : next.startUs;
    const end = Math.min(
      maxEnd,
      Math.max(target.startUs + MIN_CLIP_DURATION_US, clipEndUs(target) + deltaUs),
    );
    durationUs = end - target.startUs;
  }
  return clips.map((c) =>
    c.id === clipId ? { ...c, startUs, durationUs } : c,
  );
}

/**
 * Pure move: shift a clip by `deltaUs` along its own track, clamped
 * between its neighbours so clips never overlap and never go before 0.
 */
export function moveClip(
  clips: TimelineClip[],
  clipId: string,
  deltaUs: number,
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (target === undefined) return clips;
  const siblings = clips
    .filter((c) => c.trackId === target.trackId && c.id !== clipId)
    .sort((a, b) => a.startUs - b.startUs);
  const prev = siblings.filter((c) => clipEndUs(c) <= target.startUs).at(-1);
  const next = siblings.find((c) => c.startUs >= clipEndUs(target));
  const minStart = prev === undefined ? 0 : clipEndUs(prev);
  const maxStart =
    (next === undefined ? Number.MAX_SAFE_INTEGER : next.startUs) -
    target.durationUs;
  const startUs = Math.min(maxStart, Math.max(minStart, target.startUs + deltaUs));
  return clips.map((c) => (c.id === clipId ? { ...c, startUs } : c));
}

/** Pure split check used by tests: splitting preserves total duration. */
export function splitDurations(durationUs: number, atUs: number): [number, number] {
  const left = Math.min(Math.max(atUs, 0), durationUs);
  return [left, durationUs - left];
}
