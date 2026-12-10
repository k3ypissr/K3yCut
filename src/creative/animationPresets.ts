/**
 * Clip animation presets (fix round 4, web-only).
 *
 * CapCut-style readymade motion for clips, built ONLY on the
 * existing keyframe engine (`src/creative/keyframes.ts`) — no new
 * engine, no new channels. Every preset is a list of keyframe
 * points on the four channels the engine can animate (Position X/Y,
 * Scale, Rotation, Opacity), resolved to absolute times inside the
 * clip by `resolveAnimationPresetKeyframes`. Applying a preset
 * writes those keyframes with one undoable command
 * (`replaceClipKeyframesCommand` in `src/project/commands.ts`), so
 * the motion shows up as editable keyframes in the Inspector
 * Animation section and the user can tweak it afterwards.
 *
 * Span: "entrance" runs from the clip start for the chosen duration
 * (0.5 / 1 / 2 s, default 1 s), "exit" runs the last duration of
 * the clip, "whole" loops over the full clip. Times are fractions
 * (0..1) of the span, so a preset scales to any clip length; the
 * duration is clamped to the clip length, and points that collapse
 * onto the same time for one property keep the later value.
 */

import type { Clip, Keyframe, KeyframeCurve } from "../project/types";
import { isAnimatableProperty } from "./keyframes";

export type AnimationSpan = "entrance" | "exit" | "whole";

export interface AnimationPresetPoint {
  /** Keyframe property id — one of the five animatable channels. */
  property: string;
  /** Fraction 0..1 of the preset's span. */
  at: number;
  value: number;
  curve: KeyframeCurve;
}

export interface AnimationPreset {
  id: string;
  name: string;
  description: string;
  span: AnimationSpan;
  /** Default length in seconds for entrance/exit presets. */
  defaultDurationSec: number;
  points: AnimationPresetPoint[];
}

/** Slide distance: half the 1920x1080 canvas, so a full-frame clip
 * slides fully off-screen. */
export const SLIDE_DISTANCE_X_PX = 960;
export const SLIDE_DISTANCE_Y_PX = 540;

export const ANIMATION_PRESETS: AnimationPreset[] = [
  {
    id: "fade-in",
    name: "Fade In",
    description: "Fades in from transparent.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "fade-out",
    name: "Fade Out",
    description: "Fades out to transparent at the end.",
    span: "exit",
    defaultDurationSec: 1,
    points: [
      { property: "opacity", at: 0, value: 100, curve: "Linear" },
      { property: "opacity", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "slide-left",
    name: "Slide In Left",
    description: "Slides in from the left edge.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.x", at: 0, value: -SLIDE_DISTANCE_X_PX, curve: "EaseOut" },
      { property: "transform.x", at: 1, value: 0, curve: "EaseOut" },
    ],
  },
  {
    id: "slide-right",
    name: "Slide In Right",
    description: "Slides in from the right edge.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.x", at: 0, value: SLIDE_DISTANCE_X_PX, curve: "EaseOut" },
      { property: "transform.x", at: 1, value: 0, curve: "EaseOut" },
    ],
  },
  {
    id: "slide-up",
    name: "Slide In Up",
    description: "Slides in from below.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.y", at: 0, value: SLIDE_DISTANCE_Y_PX, curve: "EaseOut" },
      { property: "transform.y", at: 1, value: 0, curve: "EaseOut" },
    ],
  },
  {
    id: "slide-down",
    name: "Slide In Down",
    description: "Slides in from above.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.y", at: 0, value: -SLIDE_DISTANCE_Y_PX, curve: "EaseOut" },
      { property: "transform.y", at: 1, value: 0, curve: "EaseOut" },
    ],
  },
  {
    id: "zoom-in",
    name: "Zoom In",
    description: "Grows from 60% to full size.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.scale", at: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "zoom-out",
    name: "Zoom Out",
    description: "Shrinks from 150% to full size.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.scale", at: 0, value: 150, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "pop",
    name: "Pop",
    description: "Pops in with a small overshoot.",
    span: "entrance",
    defaultDurationSec: 0.5,
    points: [
      { property: "transform.scale", at: 0, value: 0, curve: "EaseOut" },
      { property: "transform.scale", at: 0.6, value: 115, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "bounce",
    name: "Bounce",
    description: "Drops in and bounces once.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.y", at: 0, value: -240, curve: "EaseOut" },
      { property: "transform.y", at: 0.5, value: 0, curve: "Linear" },
      { property: "transform.y", at: 0.75, value: -60, curve: "Linear" },
      { property: "transform.y", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "spin-in",
    name: "Spin In",
    description: "Spins in from half a turn, fading in.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.rotation", at: 0, value: -180, curve: "EaseOut" },
      { property: "transform.rotation", at: 1, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "pulse",
    name: "Pulse",
    description: "Gently pulses larger, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.scale", at: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", at: 0.25, value: 110, curve: "Linear" },
      { property: "transform.scale", at: 0.5, value: 100, curve: "Linear" },
      { property: "transform.scale", at: 0.75, value: 110, curve: "Linear" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "float",
    name: "Float",
    description: "Drifts gently up and down, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.y", at: 0, value: 0, curve: "Linear" },
      { property: "transform.y", at: 0.25, value: -30, curve: "Linear" },
      { property: "transform.y", at: 0.5, value: 0, curve: "Linear" },
      { property: "transform.y", at: 0.75, value: -30, curve: "Linear" },
      { property: "transform.y", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "shake",
    name: "Shake",
    description: "Shakes side to side, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.x", at: 0, value: 0, curve: "Linear" },
      { property: "transform.x", at: 0.2, value: -14, curve: "Linear" },
      { property: "transform.x", at: 0.4, value: 14, curve: "Linear" },
      { property: "transform.x", at: 0.6, value: -14, curve: "Linear" },
      { property: "transform.x", at: 0.8, value: 14, curve: "Linear" },
      { property: "transform.x", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "fly-zoom",
    name: "Fly + Zoom",
    description: "Flies in from the left while growing.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.x", at: 0, value: -SLIDE_DISTANCE_X_PX, curve: "EaseOut" },
      { property: "transform.x", at: 1, value: 0, curve: "EaseOut" },
      { property: "transform.scale", at: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "spin-fade",
    name: "Spin + Fade",
    description: "Spins a full turn while fading in.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.rotation", at: 0, value: -360, curve: "EaseOut" },
      { property: "transform.rotation", at: 1, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
];

export function animationPresetById(id: string): AnimationPreset | null {
  return ANIMATION_PRESETS.find((p) => p.id === id) ?? null;
}

/**
 * Resolve a preset to absolute keyframes inside a clip. Entrance
 * spans [0, duration], exit spans [clipEnd - duration, clipEnd],
 * whole spans the full clip. The duration is clamped to the clip
 * length; whole-clip presets ignore it.
 */
export function resolveAnimationPresetKeyframes(
  preset: AnimationPreset,
  clipDurationUs: number,
  durationSec: number,
): Keyframe[] {
  if (clipDurationUs <= 0) return [];
  const spanUs =
    preset.span === "whole"
      ? clipDurationUs
      : Math.min(Math.round(durationSec * 1_000_000), clipDurationUs);
  if (spanUs <= 0) return [];
  const startUs = preset.span === "exit" ? clipDurationUs - spanUs : 0;
  const bySlot = new Map<string, Keyframe>();
  for (const point of preset.points) {
    const timeUs = startUs + Math.round(point.at * spanUs);
    bySlot.set(`${point.property}:${timeUs}`, {
      property: point.property,
      timeUs,
      value: point.value,
      curve: point.curve,
    });
  }
  return [...bySlot.values()].sort(
    (a, b) => a.timeUs - b.timeUs || a.property.localeCompare(b.property),
  );
}

/** The Motion duration options the UI offers (seconds). */
export const ANIMATION_DURATIONS = [0.5, 1, 2] as const;

/** True when the clip holds exactly this preset's keyframes
 * (same property, time and value) for the given duration. */
export function isAnimationPresetActive(
  preset: AnimationPreset,
  clip: Clip,
  durationSec: number,
): boolean {
  const keyframes = resolveAnimationPresetKeyframes(
    preset,
    clip.timelineDurationUs,
    durationSec,
  );
  if (keyframes.length === 0) return false;
  return keyframes.every((kf) =>
    clip.keyframes.some(
      (k) => k.property === kf.property && k.timeUs === kf.timeUs && k.value === kf.value,
    ),
  );
}

/**
 * Fix round 5: find an applied keyframe preset on a clip, trying
 * each Motion duration (whole-clip presets ignore the duration).
 * Returns the preset and the duration it is applied at, or null.
 */
export function findActiveAnimationPreset(
  clip: Clip,
  presets: AnimationPreset[],
): { preset: AnimationPreset; durationSec: number } | null {
  for (const preset of presets) {
    if (preset.span === "whole") {
      if (isAnimationPresetActive(preset, clip, preset.defaultDurationSec)) {
        return { preset, durationSec: preset.defaultDurationSec };
      }
      continue;
    }
    const durations = [...new Set([preset.defaultDurationSec, ...ANIMATION_DURATIONS])];
    for (const durationSec of durations) {
      if (isAnimationPresetActive(preset, clip, durationSec)) {
        return { preset, durationSec };
      }
    }
  }
  return null;
}

export interface RetimeResult {
  properties: string[];
  spanStartUs: number;
  spanEndUs: number;
  /** The re-timed keyframes PLUS any unrelated keyframes that were
   * inside the span (hand-made ones, or another preset's on a
   * different channel) — they survive the re-time untouched. */
  keyframes: Keyframe[];
}

/**
 * Fix round 5: re-time every entrance/exit preset active at
 * `oldDurationSec` to `newDurationSec` — one payload for a single
 * `replaceClipKeyframesCommand`, so the Motion duration control
 * re-times the applied animation instead of only setting the
 * default for the next apply. Returns null when nothing is active
 * at the old duration, or when both durations resolve identically
 * (a short clip clamps them to the same span).
 */
export function retimeActiveAnimationPresets(
  clip: Clip,
  presets: AnimationPreset[],
  oldDurationSec: number,
  newDurationSec: number,
): RetimeResult | null {
  if (oldDurationSec === newDurationSec) return null;
  const active = presets.filter(
    (p) => p.span !== "whole" && isAnimationPresetActive(p, clip, oldDurationSec),
  );
  if (active.length === 0) return null;
  const prev = active.flatMap((p) =>
    resolveAnimationPresetKeyframes(p, clip.timelineDurationUs, oldDurationSec),
  );
  const next = active.flatMap((p) =>
    resolveAnimationPresetKeyframes(p, clip.timelineDurationUs, newDurationSec),
  );
  const same =
    next.length === prev.length &&
    next.every(
      (kf, i) =>
        kf.property === prev[i]?.property &&
        kf.timeUs === prev[i]?.timeUs &&
        kf.value === prev[i]?.value,
    );
  if (same) return null;
  const properties = [...new Set([...prev, ...next].map((k) => k.property))];
  const allTimes = [...prev, ...next].map((k) => k.timeUs);
  const spanStartUs = Math.min(...allTimes);
  const spanEndUs = Math.max(...allTimes);
  // Keyframes in the span that are NOT part of the re-timed presets
  // survive: hand-made ones, and other presets' keyframes on the
  // same channels (e.g. a whole-clip Pulse's scale keyframe at 0s).
  // Preset keyframes come last, so on a same-property/same-time
  // collision the re-timed preset wins — matching what applying a
  // preset already does.
  const prevKeys = new Set(prev.map((k) => `${k.property}:${k.timeUs}`));
  const preserved = clip.keyframes.filter(
    (k) =>
      properties.includes(k.property) &&
      k.timeUs >= spanStartUs &&
      k.timeUs <= spanEndUs &&
      !prevKeys.has(`${k.property}:${k.timeUs}`),
  );
  return {
    properties,
    spanStartUs,
    spanEndUs,
    keyframes: [...preserved, ...next],
  };
}

/** Validate the registry: every point must use a real keyframe
 * channel, a fraction inside [0, 1], and a finite value. */
export function validateAnimationPresets(
  presets: AnimationPreset[],
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const preset of presets) {
    if (ids.has(preset.id)) problems.push(`${preset.id}: duplicate id`);
    ids.add(preset.id);
    if (preset.id === "" || preset.name === "" || preset.description === "") {
      problems.push(`${preset.id}: empty id, name or description`);
    }
    if (preset.points.length === 0) problems.push(`${preset.id}: no keyframe points`);
    for (const point of preset.points) {
      if (!isAnimatableProperty(point.property)) {
        problems.push(`${preset.id}: ${point.property} is not an animatable property`);
      }
      if (!(point.at >= 0 && point.at <= 1)) {
        problems.push(`${preset.id}: ${point.property} at=${point.at} outside [0, 1]`);
      }
      if (!Number.isFinite(point.value)) {
        problems.push(`${preset.id}: ${point.property} has a non-finite value`);
      }
    }
  }
  return problems;
}
