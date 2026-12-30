/**
 * Frame evaluation plan (Step 8, web-only).
 *
 * Pure functions: given the project and a time (integer microseconds),
 * decide exactly which clips are visible on each track, at what source
 * time, with what transform / opacity / blend mode. The compositor
 * (`src/playback/compositor.ts`) draws the plan; the audio side uses
 * `audioSegments` to schedule Web Audio buffers. Nothing here touches
 * the DOM, so it is fully unit-tested.
 *
 * Spec §4 / §5 Step 8: "Frame evaluation plan from the store, canvas
 * compositor (transform, opacity, blend modes)". Web adaptation: the
 * compositor is Canvas 2D (not WebGL2 — the spec's WebGL2 target is a
 * desktop-shell detail; Canvas 2D `globalCompositeOperation` covers
 * the six blend modes in the model), video elements are the sources,
 * and the audio master clock drives the time.
 */

import { clipEndUs, findClipLocation, projectTransitions } from "../project/types";
import type {
  Asset,
  BlendMode,
  Clip,
  Project,
  TextStyle,
  Track,
  TrackKind,
  Transform,
} from "../project/types";
import { dipToBlackAlphaAt, flashAlphaAt, transitionProgressAt } from "../creative/transitions";
import { resolveClipProperties } from "../creative/keyframes";

/** One visible clip, resolved for a single frame. */
export interface FrameLayer {
  trackId: string;
  trackKind: TrackKind;
  /** Higher zIndex draws later (on top). */
  zIndex: number;
  clipId: string;
  clipName: string;
  assetId: string | null;
  asset: Asset | null;
  /** Source time within the asset, integer microseconds. */
  sourceTimeUs: number;
  transform: Transform;
  /** Opacity in percent (0–100). */
  opacity: number;
  blendMode: BlendMode;
  /** Seed for the deterministic generated frame (sample clips). */
  seed: number;
  /** Step 10: time within the clip, for keyframes / text animation. */
  localTimeUs: number;
  /** Step 10: clip duration, for text animation timing. */
  clipDurationUs: number;
  /** Step 10: clip effects (adjustments / LUTs), for the compositor. */
  effects: Clip["effects"];
  /** Step 10: text style — set for Text-track clips rendered as text. */
  text?: TextStyle;
  /** Step 10: active transition on this layer, if any. */
  transition?: {
    typeId: string;
    /** 0 = window start, 1 = window end. */
    progress: number;
    role: "outgoing" | "incoming";
  };
}

/** Everything the compositor needs for one frame. */
export interface FramePlan {
  timeUs: number;
  /** Bottom-to-top (ascending zIndex). */
  layers: FrameLayer[];
  /** Total project duration, integer microseconds. */
  durationUs: number;
  /** True when at least one video/image layer is visible. */
  hasVideo: boolean;
  /** Step 10: white-flash overlay alpha (0 when no Flash is active). */
  flashAlpha: number;
  /**
   * Fix round 3: black-dip overlay alpha for Fade to Black (0 when
   * none is active). Optional so older hand-built plans in tests
   * keep compiling — the compositor treats a missing value as 0.
   */
  dipAlpha?: number;
}

/**
 * Integrated source offset for a clip-local time: the integral of
 * rate/100 over [0, localUs]. With an empty curve the rate is 1
 * throughout, so the offset is localUs itself.
 */
function speedOffsetUs(clip: Clip, localUs: number): number {
  const points = [...clip.speedCurve].sort((a, b) => a.timeUs - b.timeUs);
  if (points.length === 0) return localUs;
  let offset = 0;
  let cursor = 0;
  let rate = points[0]?.rate ?? 100;
  for (const point of points) {
    if (point.timeUs <= cursor) {
      rate = point.rate;
      continue;
    }
    const segmentEnd = Math.min(point.timeUs, localUs);
    if (segmentEnd > cursor) {
      offset += ((segmentEnd - cursor) * rate) / 100;
      cursor = segmentEnd;
    }
    rate = point.rate;
    if (cursor >= localUs) break;
  }
  if (cursor < localUs) {
    offset += ((localUs - cursor) * rate) / 100;
  }
  return Math.round(offset);
}

/**
 * Map a timeline time to a source time inside a clip, honouring the
 * speed curve (Step 8), reverse and freeze frame (Step 10).
 *
 * - Freeze frame: the clip holds its first source frame.
 * - Reverse: the source runs backwards — the source time at local
 *   time t is the clip's total source span minus the forward offset
 *   at t, so the clip ends where it started.
 */
export function clipSourceTimeUs(clip: Clip, timeUs: number): number {
  if (clip.freezeFrame === true) return clip.sourceInUs;
  const localUs = Math.max(0, timeUs - clip.timelineStartUs);
  const offset = speedOffsetUs(clip, localUs);
  if (clip.reverse === true) {
    const totalOffset = speedOffsetUs(clip, clip.timelineDurationUs);
    return clip.sourceInUs + Math.max(0, totalOffset - offset);
  }
  return clip.sourceInUs + offset;
}

/** Build one resolved layer for a clip at a timeline time. */
function layerForClip(
  track: Track,
  clip: Clip,
  asset: Asset | null,
  timeUs: number,
): FrameLayer {
  const localUs = Math.max(0, timeUs - clip.timelineStartUs);
  const resolved = resolveClipProperties(clip, localUs);
  return {
    trackId: track.id,
    trackKind: track.kind,
    zIndex: track.zIndex,
    clipId: clip.id,
    clipName: clip.name,
    assetId: clip.assetId,
    asset,
    sourceTimeUs: clipSourceTimeUs(clip, timeUs),
    transform: resolved.transform,
    opacity: resolved.opacity,
    blendMode: clip.blendMode,
    seed: clip.seed,
    effects: clip.effects,
    text: track.kind === "Text" ? clip.text : undefined,
    localTimeUs: localUs,
    clipDurationUs: clip.timelineDurationUs,
  };
}

/** All video/image clips visible at `timeUs`, bottom-to-top. */
export function evaluateFrame(project: Project, timeUs: number): FramePlan {
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const layers: FrameLayer[] = [];
  // FIX ROUND 11 — text always composites above video at equal
  // zIndex. The first imported clip lands on a new track V3 with
  // zIndex 3, tying the seed text track T1 (also zIndex 3); the
  // stable sort then drew the video over the title, so text
  // overlays vanished from preview and export alike.
  const kindRank = (kind: TrackKind): number => (kind === "Text" ? 1 : 0);
  const tracks = [...project.tracks].sort(
    (a, b) => a.zIndex - b.zIndex || kindRank(a.kind) - kindRank(b.kind),
  );
  for (const track of tracks) {
    if (!track.visible) continue;
    if (track.kind !== "Video" && track.kind !== "Text") continue;
    for (const clip of track.clips) {
      if (timeUs < clip.timelineStartUs || timeUs >= clipEndUs(clip)) continue;
      const asset = clip.assetId === null ? null : (assets.get(clip.assetId) ?? null);
      layers.push(layerForClip(track, clip, asset, timeUs));
    }
  }

  // --- Step 10: transitions. During a transition window both clips
  // render — the outgoing one past its end (holding its last frame)
  // and the incoming one before its start (holding its first frame).
  let flashAlpha = 0;
  let dipAlpha = 0;
  for (const transition of projectTransitions(project)) {
    const left = findClipLocation(project, transition.leftClipId);
    const right = findClipLocation(project, transition.rightClipId);
    if (left === null || right === null) continue;
    if (left.track.id !== right.track.id) continue;
    const progress = transitionProgressAt(transition, left.clip, timeUs);
    if (progress === null) continue;
    flashAlpha = Math.max(
      flashAlpha,
      flashAlphaAt(transition, left.clip, timeUs),
    );
    dipAlpha = Math.max(
      dipAlpha,
      dipToBlackAlphaAt(transition, left.clip, timeUs),
    );
    // Outgoing: extend past the clip end, holding the last frame.
    const leftLayer = layers.find((l) => l.clipId === left.clip.id);
    if (leftLayer === undefined) {
      const asset =
        left.clip.assetId === null ? null : (assets.get(left.clip.assetId) ?? null);
      const layer = layerForClip(left.track, left.clip, asset, timeUs);
      // Hold the last frame: source time at one microsecond before the end.
      layer.sourceTimeUs = clipSourceTimeUs(left.clip, clipEndUs(left.clip) - 1);
      layer.transition = {
        typeId: transition.shaderId,
        progress,
        role: "outgoing",
      };
      layers.push(layer);
    } else {
      leftLayer.transition = {
        typeId: transition.shaderId,
        progress,
        role: "outgoing",
      };
    }
    // Incoming: start early, holding the first frame.
    const rightLayer = layers.find((l) => l.clipId === right.clip.id);
    if (rightLayer === undefined) {
      const asset =
        right.clip.assetId === null ? null : (assets.get(right.clip.assetId) ?? null);
      const layer = layerForClip(right.track, right.clip, asset, timeUs);
      layer.sourceTimeUs = clipSourceTimeUs(right.clip, right.clip.timelineStartUs);
      layer.transition = {
        typeId: transition.shaderId,
        progress,
        role: "incoming",
      };
      layers.push(layer);
    } else {
      rightLayer.transition = {
        typeId: transition.shaderId,
        progress,
        role: "incoming",
      };
    }
  }
  // The transition layers were appended out of order — re-sort
  // bottom-to-top so an incoming clip on a lower track never draws
  // over an outgoing clip on a higher one.
  layers.sort(
    (a, b) => a.zIndex - b.zIndex || kindRank(a.trackKind) - kindRank(b.trackKind),
  );

  let durationUs = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      durationUs = Math.max(durationUs, clipEndUs(clip));
    }
  }
  return {
    timeUs,
    layers,
    durationUs,
    hasVideo: layers.length > 0,
    flashAlpha,
    dipAlpha,
  };
}

/** One audible slice of a clip, for Web Audio scheduling. */
export interface AudioSegment {
  clipId: string;
  trackId: string;
  assetId: string;
  asset: Asset;
  /** Timeline start of this slice, integer microseconds. */
  startUs: number;
  /** Timeline end of this slice, integer microseconds. */
  endUs: number;
  /** Source time at the slice start, integer microseconds. */
  sourceStartUs: number;
  /** The clip plays its source backwards (Speed > Reverse). */
  reverse: boolean;
}

/**
 * Playback offsets for one segment against its decoded buffer.
 *
 * Forward clips play from `sourceStartUs`. Reversed clips play the
 * time-reversed buffer forward from `duration - sourceStartUs`, so
 * the audio runs backwards exactly like the picture: at the slice
 * start the source time is `sourceStartUs` and it falls from there.
 * The duration is clamped to what is left in the buffer — without
 * that, a reversed clip scheduled forward from its (late) source
 * time plays only `buffer - offset` seconds and then goes silent
 * (audit run 20: a reversed 8 s clip sounded for 1 s, then nothing).
 *
 * Clip speed ramps are not reflected in the duration here — the same
 * approximation the forward path already used (timeline span).
 */
export function segmentPlaybackOffsets(
  sourceStartUs: number,
  spanUs: number,
  reverse: boolean,
  bufferDurationSec: number,
): { offsetSec: number; durationSec: number } {
  const spanSec = spanUs / 1_000_000;
  let offsetSec = sourceStartUs / 1_000_000;
  if (reverse === true) {
    offsetSec = bufferDurationSec - offsetSec;
  }
  if (offsetSec < 0) offsetSec = 0;
  const durationSec = Math.max(0, Math.min(spanSec, bufferDurationSec - offsetSec));
  return { offsetSec, durationSec };
}

/**
 * Audible segments overlapping [fromUs, toUs): every clip on an
 * Audio track, plus every clip on a Video track (video files carry an
 * audio stream, decoded with the same buffer). Muted tracks and
 * offline/sample assets with no file are skipped by the engine, not
 * here — the plan stays a pure function of the project.
 */
export function audioSegments(
  project: Project,
  fromUs: number,
  toUs: number,
): AudioSegment[] {
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const segments: AudioSegment[] = [];
  for (const track of project.tracks) {
    if (track.muted) continue;
    if (track.kind !== "Audio" && track.kind !== "Video") continue;
    for (const clip of track.clips) {
      if (clip.assetId === null) continue;
      const asset = assets.get(clip.assetId);
      if (asset === undefined) continue;
      const startUs = Math.max(clip.timelineStartUs, fromUs);
      const endUs = Math.min(clipEndUs(clip), toUs);
      if (endUs <= startUs) continue;
      segments.push({
        clipId: clip.id,
        trackId: track.id,
        assetId: clip.assetId,
        asset,
        startUs,
        endUs,
        sourceStartUs: clipSourceTimeUs(clip, startUs),
        reverse: clip.reverse === true,
      });
    }
  }
  segments.sort((a, b) => a.startUs - b.startUs);
  return segments;
}

/** Find a track by id (helper for the engine/gizmos). */
export function findTrackById(project: Project, trackId: string): Track | null {
  return project.tracks.find((t) => t.id === trackId) ?? null;
}
