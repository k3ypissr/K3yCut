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
 *
 * Fix round 6 — whole-clip speed multiplier: whole-clip presets
 * also run at a speed multiplier (0.5× / 1× / 2× / 3×). A looping
 * preset (Beat Zoom, Hard Shake, … — its pattern ends where it
 * started) tiles its pattern `multiplier` times across the clip,
 * so 2× pulses twice as often; a drift preset (Slow Zoom — its
 * pattern ends somewhere else) compresses to the first 1/multiplier
 * of the clip and then holds its end value. 0.5× stretches the
 * pattern to twice its length, so only its first half plays.
 * The multiplier lives in the keyframes themselves — no extra
 * stored field — so save/open keeps it for free, and detection is
 * a subset match tried highest-multiplier-first (a 2× Slow Zoom
 * clip also contains the 1× keyframes, so 1× must not be tried
 * before 2×).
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

/** Speed multipliers offered for whole-clip presets (fix round 6). */
export const WHOLE_CLIP_SPEED_MULTIPLIERS = [0.5, 1, 2, 3] as const;
export type WholeClipSpeedMultiplier =
  (typeof WHOLE_CLIP_SPEED_MULTIPLIERS)[number];

/** A whole-clip preset is either a "loop" (its pattern ends where
 * it started, so it can tile) or a "drift" (it ends somewhere else,
 * so speeding it up means it finishes early and holds). */
export function wholeClipPresetKind(preset: AnimationPreset): "loop" | "drift" {
  const byProperty = new Map<string, AnimationPresetPoint[]>();
  for (const point of preset.points) {
    const list = byProperty.get(point.property) ?? [];
    list.push(point);
    byProperty.set(point.property, list);
  }
  for (const points of byProperty.values()) {
    const sorted = [...points].sort((a, b) => a.at - b.at);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (
      first === undefined ||
      last === undefined ||
      first.at !== 0 ||
      last.at !== 1 ||
      first.value !== last.value
    ) {
      return "drift";
    }
  }
  return "loop";
}

/** Piecewise-linear value of one channel of a preset at fraction
 * `at` (0..1) — all whole-clip presets use Linear curves, so the
 * interpolation between their points is exactly what the preview
 * renders. Used to fill the clip-end keyframe when a multiplier
 * leaves the pattern mid-cycle. */
export function wholeClipPatternValueAt(
  preset: AnimationPreset,
  property: string,
  at: number,
): number {
  const points = preset.points
    .filter((p) => p.property === property)
    .sort((a, b) => a.at - b.at);
  if (points.length === 0) return 0;
  const clamped = Math.min(1, Math.max(0, at));
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (clamped <= first.at) return first.value;
  if (clamped >= last.at) return last.value;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const next = points[i]!;
    if (clamped <= next.at) {
      if (next.at === prev.at) return next.value;
      const f = (clamped - prev.at) / (next.at - prev.at);
      return prev.value + f * (next.value - prev.value);
    }
  }
  return last.value;
}

/**
 * Resolve a whole-clip preset at a speed multiplier (fix round 6).
 * Multiplier 1 is exactly `resolveAnimationPresetKeyframes`. Above
 * 1 a loop tiles its pattern that many times across the clip; a
 * drift compresses to the first 1/multiplier of the clip and holds
 * its end value. Below 1 the pattern stretches: at 0.5× only its
 * first half plays, ending at the pattern's mid value.
 */
export function resolveWholeClipPresetKeyframes(
  preset: AnimationPreset,
  clipDurationUs: number,
  multiplier: number,
): Keyframe[] {
  if (clipDurationUs <= 0 || !(multiplier > 0)) return [];
  if (multiplier === 1) {
    return resolveAnimationPresetKeyframes(preset, clipDurationUs, 0);
  }
  const kind = wholeClipPresetKind(preset);
  const bySlot = new Map<string, Keyframe>();
  const add = (property: string, fraction: number, value: number, curve: KeyframeCurve) => {
    const timeUs = Math.round(fraction * clipDurationUs);
    if (timeUs < 0 || timeUs > clipDurationUs) return;
    bySlot.set(`${property}:${timeUs}`, { property, timeUs, value, curve });
  };
  const properties = [...new Set(preset.points.map((p) => p.property))];
  for (const property of properties) {
    const points = preset.points
      .filter((p) => p.property === property)
      .sort((a, b) => a.at - b.at);
    if (points.length === 0) continue;
    const curve = points[0]!.curve;
    if (kind === "loop") {
      const tiles = Math.ceil(multiplier);
      for (let j = 0; j < tiles; j += 1) {
        for (const point of points) {
          const t = (j + point.at) / multiplier;
          if (t <= 1) add(property, t, point.value, point.curve);
        }
      }
      // When no tile point lands on the clip end (a fractional
      // multiplier), close the pattern at its mid-cycle value.
      if (!bySlot.has(`${property}:${clipDurationUs}`)) {
        add(
          property,
          1,
          wholeClipPatternValueAt(preset, property, multiplier - Math.floor(multiplier)),
          curve,
        );
      }
    } else {
      for (const point of points) {
        const t = point.at / multiplier;
        if (t <= 1) add(property, t, point.value, point.curve);
      }
      // The drift either finished early (hold the end value) or
      // never finished (end at the value it reached by clip end).
      if (!bySlot.has(`${property}:${clipDurationUs}`)) {
        add(
          property,
          1,
          wholeClipPatternValueAt(preset, property, Math.min(multiplier, 1)),
          curve,
        );
      }
    }
  }
  return [...bySlot.values()].sort(
    (a, b) => a.timeUs - b.timeUs || a.property.localeCompare(b.property),
  );
}

/**
 * Subset match: the clip holds a whole-clip preset at this
 * multiplier when every resolved keyframe is present. A hand-made
 * keyframe on the same channel does NOT break detection — the
 * preset is still the motion on the clip. Multipliers are tried
 * highest-first by `findActiveAnimationPreset`: a 2× Slow Zoom
 * clip also contains the 1× keyframes, so trying 1× first would
 * misread it.
 */
export function isWholeClipPresetActive(
  preset: AnimationPreset,
  clip: Clip,
  multiplier: number,
): boolean {
  const resolved = resolveWholeClipPresetKeyframes(
    preset,
    clip.timelineDurationUs,
    multiplier,
  );
  if (resolved.length === 0) return false;
  return resolved.every((kf) =>
    clip.keyframes.some(
      (k) =>
        k.property === kf.property &&
        k.timeUs === kf.timeUs &&
        k.value === kf.value &&
        k.curve === kf.curve,
    ),
  );
}

/** True when the preset is active at any speed (whole-clip) or at
 * the given Motion duration (entrance/exit). Used by the Effects
 * tab tiles, so a 2× Beat Zoom tile still reads active and a click
 * on it removes the animation instead of re-applying it at 1×. */
export function isAnimationPresetActiveAtAnySpeed(
  preset: AnimationPreset,
  clip: Clip,
  durationSec: number,
): boolean {
  if (preset.span === "whole") {
    return WHOLE_CLIP_SPEED_MULTIPLIERS.some((m) =>
      isWholeClipPresetActive(preset, clip, m),
    );
  }
  return isAnimationPresetActive(preset, clip, durationSec);
}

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
 * Fix round 6: whole-clip presets are tried at each speed
 * multiplier, and the match's multiplier is returned — the
 * multiplier lives in the keyframes, so this is how the UI knows
 * a 2× Beat Zoom from a 1× one. Entrance/exit presets always
 * report multiplier 1. Returns the preset and the duration it is
 * applied at, or null.
 */
export function findActiveAnimationPreset(
  clip: Clip,
  presets: AnimationPreset[],
): { preset: AnimationPreset; durationSec: number; multiplier: number } | null {
  for (const preset of presets) {
    if (preset.span === "whole") {
      // Highest multiplier first: a 2× Slow Zoom clip contains
      // the 1× keyframes, so 1× must not be tried before 2×.
      for (const multiplier of [...WHOLE_CLIP_SPEED_MULTIPLIERS].reverse()) {
        if (isWholeClipPresetActive(preset, clip, multiplier)) {
          return { preset, durationSec: preset.defaultDurationSec, multiplier };
        }
      }
      continue;
    }
    const durations = [...new Set([preset.defaultDurationSec, ...ANIMATION_DURATIONS])];
    for (const durationSec of durations) {
      if (isAnimationPresetActive(preset, clip, durationSec)) {
        return { preset, durationSec, multiplier: 1 };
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

/**
 * Fix round 6: re-time a whole-clip preset from one speed
 * multiplier to another — same shape as
 * `retimeActiveAnimationPresets`, but the span is the whole clip.
 * Returns null when nothing is active at the old multiplier, or
 * when both multipliers resolve identically.
 */
export function retimeWholeClipPreset(
  clip: Clip,
  preset: AnimationPreset,
  oldMultiplier: number,
  newMultiplier: number,
): RetimeResult | null {
  if (oldMultiplier === newMultiplier || preset.span !== "whole") return null;
  if (!isWholeClipPresetActive(preset, clip, oldMultiplier)) return null;
  const prev = resolveWholeClipPresetKeyframes(
    preset,
    clip.timelineDurationUs,
    oldMultiplier,
  );
  const next = resolveWholeClipPresetKeyframes(
    preset,
    clip.timelineDurationUs,
    newMultiplier,
  );
  const same =
    next.length === prev.length &&
    next.every(
      (kf, i) =>
        kf.property === prev[i]?.property &&
        kf.timeUs === prev[i]?.timeUs &&
        kf.value === prev[i]?.value &&
        kf.curve === prev[i]?.curve,
    );
  if (same) return null;
  const properties = [...new Set([...prev, ...next].map((k) => k.property))];
  const prevKeys = new Set(prev.map((k) => `${k.property}:${k.timeUs}`));
  const preserved = clip.keyframes.filter(
    (k) => properties.includes(k.property) && !prevKeys.has(`${k.property}:${k.timeUs}`),
  );
  return {
    properties,
    spanStartUs: 0,
    spanEndUs: clip.timelineDurationUs,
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
