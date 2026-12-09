/**
 * Project model types (Step 4, web-only).
 *
 * Spec §4, mirrored in TypeScript only — there is no Rust crate in the
 * web-only build (the Tauri/Rust workspace was removed in the 2026-12-06
 * pivot), so there is no Rust/TS drift test to keep.
 *
 * Spec rule 1: time is INTEGER microseconds (`number` in TS) — never
 * float seconds. Every `*Us` field below is a whole number of
 * microseconds, and every duration is >= 1 frame (>= 0 only for a
 * zero-length speed point, never for a clip).
 */

export const SCHEMA_VERSION = 1;

/** Microseconds in one frame at 30 fps (rounded; exact frame math
 * lives in src/timeline/time.ts). */
export const MIN_CLIP_DURATION_US = 33_333;

export type TrackKind = "Video" | "Audio" | "Text" | "Effect";

export type BlendMode =
  | "Normal"
  | "Multiply"
  | "Screen"
  | "Overlay"
  | "Darken"
  | "Lighten";

export const BLEND_MODES: BlendMode[] = [
  "Normal",
  "Multiply",
  "Screen",
  "Overlay",
  "Darken",
  "Lighten",
];

export interface Transform {
  /** Position in canvas pixels, relative to the canvas centre. */
  x: number;
  y: number;
  /** Scale in percent (100 = 1x). */
  scale: number;
  /** Rotation in degrees. */
  rotation: number;
  /** Anchor point in canvas pixels. */
  anchorX: number;
  anchorY: number;
}

export const DEFAULT_TRANSFORM: Transform = {
  x: 0,
  y: 0,
  scale: 100,
  rotation: 0,
  anchorX: 960,
  anchorY: 540,
};

export type KeyframeCurve =
  | "Linear"
  | "EaseIn"
  | "EaseOut"
  | {
      type: "CubicBezier";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    };

export interface Keyframe {
  property: string;
  /** Time within the clip, integer microseconds. */
  timeUs: number;
  value: number;
  curve: KeyframeCurve;
}

/** One point of a clip's speed curve (rate 100 = normal speed). */
export interface SpeedPoint {
  /** Time within the clip, integer microseconds. */
  timeUs: number;
  rate: number;
}

export interface ClipEffect {
  id: string;
  /** Shader/preset id from the Step 10 registry (opaque until then). */
  shaderId: string;
  params: Record<string, number | string | boolean>;
}

/**
 * Step 10: text-clip style (text engine). A clip on a Text track
 * with `text` set renders as real text in the compositor (preview
 * and export share the path); a Text-track clip without `text`
 * keeps the old sample-frame rendering.
 */
export type TextAlign = "left" | "center" | "right";

export interface TextStyle {
  text: string;
  fontFamily: string;
  /** Font size in project-canvas pixels. */
  fontSize: number;
  color: string;
  /** Stroke colour, or null for no stroke. */
  strokeColor: string | null;
  strokeWidth: number;
  /** Drop shadow colour, or null for no shadow. */
  shadowColor: string | null;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  /** Background pill colour, or null for no pill. */
  backgroundColor: string | null;
  backgroundPadding: number;
  align: TextAlign;
  /** Animation preset id from the Step 10 preset registry ("none" = static). */
  animationPresetId: string;
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  text: "Title",
  fontFamily: "Inter, sans-serif",
  fontSize: 96,
  color: "#FFFFFF",
  strokeColor: "#0B0C10",
  strokeWidth: 4,
  shadowColor: "rgba(0,0,0,0.6)",
  shadowBlur: 12,
  shadowOffsetX: 0,
  shadowOffsetY: 6,
  backgroundColor: null,
  backgroundPadding: 24,
  align: "center",
  animationPresetId: "none",
};

/**
 * Step 10: a transition between two adjacent clips on the same
 * track. The window is centred on the left clip's end:
 * [end − duration/2, end + duration/2]; during it both clips render,
 * the incoming one with the transition applied. `shaderId` is the
 * transition type id from the Step 10 registry.
 */
export interface Transition {
  id: string;
  leftClipId: string;
  rightClipId: string;
  /** Overlap window length, integer microseconds. */
  durationUs: number;
  shaderId: string;
  params: Record<string, number | string | boolean>;
}

export interface Clip {
  id: string;
  /** Asset this clip references, or null for generated clips (titles). */
  assetId: string | null;
  name: string;
  /** Timeline start, integer microseconds. */
  timelineStartUs: number;
  /** Duration, integer microseconds. Always >= MIN_CLIP_DURATION_US. */
  timelineDurationUs: number;
  /** Source offset, integer microseconds. */
  sourceInUs: number;
  speedCurve: SpeedPoint[];
  transform: Transform;
  /** Opacity in percent (0–100). */
  opacity: number;
  blendMode: BlendMode;
  effects: ClipEffect[];
  keyframes: Keyframe[];
  /** Seed for the deterministic filmstrip/waveform drawing (Step 3). */
  seed: number;
  // --- Step 10: creative tools (all optional so Step 5–9 `.k3y`
  // files, which predate them, still parse — see `file.ts`). ---
  /** Text style — set on Text-track clips rendered by the text engine. */
  text?: TextStyle;
  /** When true the clip's source plays backwards (source time runs
   * from the clip's end towards its start). */
  reverse?: boolean;
  /** When true the clip holds its first source frame for its whole
   * duration (freeze frame). */
  freezeFrame?: boolean;
  // --- Step 11: captions (optional so Step 5–10 `.k3y` files, which
  // predate it, still parse — see `file.ts`). ---
  /** When true this Text clip is a caption (made by auto-captions
   * or a subtitle import). The subtitle exporters serialise only
   * caption clips; titles are left out. */
  caption?: boolean;
}

export function clipEndUs(clip: Clip): number {
  return clip.timelineStartUs + clip.timelineDurationUs;
}

export interface Track {
  id: string;
  kind: TrackKind;
  /** Short label shown in the track header (T1, V2, V1, A1). */
  label: string;
  zIndex: number;
  muted: boolean;
  locked: boolean;
  visible: boolean;
  clips: Clip[];
}

export type MediaType = "video" | "audio" | "image";

export interface Asset {
  id: string;
  sourcePath: string;
  sha256: string | null;
  mediaType: MediaType;
  /** Full source duration, integer microseconds. */
  durationUs: number;
  width: number | null;
  height: number | null;
  proxyPath: string | null;
  waveformCacheKey: string | null;
  // --- Step 6: web media import (all optional so Step 5 `.k3y`
  // files, which predate them, still parse — see `file.ts`). ---
  /** Codec guess from the file's MIME type / codecs parameter. */
  codec?: string | null;
  /** Frames per second. HTML media elements expose no frame count,
   * so this stays null until a decoder can derive it (Step 7+). */
  fps?: number | null;
  /** Audio channels / sample rate, from AudioContext decoding of
   * audio-only files where that was cheap; null when unknown. */
  audioChannels?: number | null;
  sampleRate?: number | null;
  /** Source file size in bytes (browser File API). */
  fileSizeBytes?: number | null;
  /** True when the source file is not available in this session
   * (e.g. the asset came from a saved `.k3y` — file bytes are never
   * stored in the project file, so it needs Relink). */
  offline?: boolean;
  /** True for the 6 seed items, which are labelled samples in the
   * Project panel and have no real source file. */
  isSample?: boolean;
}

export interface Project {
  id: string;
  schemaVersion: number;
  name: string;
  canvas: { width: number; height: number; fps: number };
  assets: Asset[];
  tracks: Track[];
  /** Step 10 transitions (optional so Step 5–9 `.k3y` files parse). */
  transitions?: Transition[];
}

/** Transitions of a project (empty when the field predates Step 10). */
export function projectTransitions(project: Project): Transition[] {
  return project.transitions ?? [];
}

export function projectDurationUs(project: Project): number {
  let max = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      max = Math.max(max, clipEndUs(clip));
    }
  }
  return max;
}

/** Locate a clip: its track and its index within that track. */
export function findClipLocation(
  project: Project,
  clipId: string,
): { track: Track; trackIndex: number; clip: Clip; clipIndex: number } | null {
  for (let trackIndex = 0; trackIndex < project.tracks.length; trackIndex += 1) {
    const track = project.tracks[trackIndex];
    const clipIndex = track.clips.findIndex((c) => c.id === clipId);
    if (clipIndex !== -1) {
      return { track, trackIndex, clip: track.clips[clipIndex], clipIndex };
    }
  }
  return null;
}

export function findTrack(project: Project, trackId: string): Track | null {
  return project.tracks.find((t) => t.id === trackId) ?? null;
}
