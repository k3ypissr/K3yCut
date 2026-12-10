/**
 * Trending / Reels-style animation presets (fix round 5, web-only).
 *
 * TikTok / Douyin / Reels-style readymade motion for clips, built
 * ONLY on the existing keyframe engine (`src/creative/keyframes.ts`)
 * — the same `AnimationPreset` shape as the CapCut-style set in
 * `src/creative/animationPresets.ts`, so the same apply / toggle /
 * re-time machinery in the Effects tab works for them unchanged.
 * Every preset is a list of keyframe points on the five channels
 * the engine can animate (Position X/Y, Scale, Rotation, Opacity).
 *
 * Span: "entrance" runs from the clip start for the chosen Motion
 * duration (0.5 / 1 / 2 s, default 1 s), "exit" runs the last
 * duration of the clip, "whole" loops over the full clip.
 *
 * Speed Ramp is NOT a keyframe preset: it writes the clip's
 * `speedCurve` (slow start, fast finish) through the existing
 * `setClipPropertyCommand`, so it is undoable and shows up in the
 * Inspector Speed section like any hand-made ramp.
 */

import type { Clip, SpeedPoint } from "../project/types";
import type { AnimationPreset } from "./animationPresets";
import { validateAnimationPresets } from "./animationPresets";

export const TRENDING_PRESETS: AnimationPreset[] = [
  {
    id: "beat-zoom",
    name: "Beat Zoom",
    description: "Pulses bigger on the beat, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.scale", at: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", at: 0.25, value: 125, curve: "Linear" },
      { property: "transform.scale", at: 0.5, value: 100, curve: "Linear" },
      { property: "transform.scale", at: 0.75, value: 125, curve: "Linear" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "zoom-punch",
    name: "Zoom Punch",
    description: "Quick punch in, then settles back.",
    span: "entrance",
    defaultDurationSec: 0.5,
    points: [
      { property: "transform.scale", at: 0, value: 100, curve: "EaseOut" },
      { property: "transform.scale", at: 0.4, value: 135, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "flash-pop",
    name: "Flash Pop",
    description: "Flashes in bright and pops to full size.",
    span: "entrance",
    defaultDurationSec: 0.5,
    points: [
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
      { property: "transform.scale", at: 0, value: 80, curve: "EaseOut" },
      { property: "transform.scale", at: 0.6, value: 120, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "hard-shake",
    name: "Hard Shake",
    description: "Hard side-to-side shake, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.x", at: 0, value: 0, curve: "Linear" },
      { property: "transform.x", at: 0.2, value: 28, curve: "Linear" },
      { property: "transform.x", at: 0.4, value: -28, curve: "Linear" },
      { property: "transform.x", at: 0.6, value: 28, curve: "Linear" },
      { property: "transform.x", at: 0.8, value: -28, curve: "Linear" },
      { property: "transform.x", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "spin-pop",
    name: "Spin Pop",
    description: "Spins in from half a turn and pops to size.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.rotation", at: 0, value: -180, curve: "EaseOut" },
      { property: "transform.rotation", at: 1, value: 0, curve: "EaseOut" },
      { property: "transform.scale", at: 0, value: 50, curve: "EaseOut" },
      { property: "transform.scale", at: 0.6, value: 115, curve: "EaseOut" },
      { property: "transform.scale", at: 1, value: 100, curve: "Linear" },
    ],
  },
  {
    id: "ken-burns",
    name: "Slow Zoom",
    description: "Slow Ken Burns drift in and across, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.scale", at: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", at: 1, value: 115, curve: "Linear" },
      { property: "transform.x", at: 0, value: 0, curve: "Linear" },
      { property: "transform.x", at: 1, value: 40, curve: "Linear" },
    ],
  },
  {
    id: "wobble",
    name: "Wobble",
    description: "Gentle rotation wobble, over the whole clip.",
    span: "whole",
    defaultDurationSec: 0,
    points: [
      { property: "transform.rotation", at: 0, value: 0, curve: "Linear" },
      { property: "transform.rotation", at: 0.2, value: 8, curve: "Linear" },
      { property: "transform.rotation", at: 0.4, value: -8, curve: "Linear" },
      { property: "transform.rotation", at: 0.6, value: 5, curve: "Linear" },
      { property: "transform.rotation", at: 0.8, value: -5, curve: "Linear" },
      { property: "transform.rotation", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "slide-fade",
    name: "Slide + Fade",
    description: "Slides in from the left while fading in.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.x", at: 0, value: -960, curve: "EaseOut" },
      { property: "transform.x", at: 1, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
  {
    id: "spin-out",
    name: "Spin Out",
    description: "Spins away and fades out at the end.",
    span: "exit",
    defaultDurationSec: 1,
    points: [
      { property: "transform.rotation", at: 0, value: 0, curve: "Linear" },
      { property: "transform.rotation", at: 1, value: 180, curve: "Linear" },
      { property: "opacity", at: 0, value: 100, curve: "Linear" },
      { property: "opacity", at: 1, value: 0, curve: "Linear" },
    ],
  },
  {
    id: "swipe-up",
    name: "Swipe Up",
    description: "Swipes up from below while fading in.",
    span: "entrance",
    defaultDurationSec: 1,
    points: [
      { property: "transform.y", at: 0, value: 540, curve: "EaseOut" },
      { property: "transform.y", at: 1, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 0, value: 0, curve: "EaseOut" },
      { property: "opacity", at: 1, value: 100, curve: "EaseOut" },
    ],
  },
];

export function trendingPresetById(id: string): AnimationPreset | null {
  return TRENDING_PRESETS.find((p) => p.id === id) ?? null;
}

/** Validate the registry with the same rules as the fix-4 set. */
export function validateTrendingPresets(): string[] {
  return validateAnimationPresets(TRENDING_PRESETS);
}

// ---- Speed Ramp (not a keyframe preset) ----------------------------------

export const SPEED_RAMP_PRESET_ID = "speed-ramp";

/**
 * The ramp: 50% speed at the clip start, 200% at the clip end —
 * the speed engine ramps linearly between the two points, so the
 * clip starts in slow motion and finishes fast.
 */
export function speedRampPoints(clipDurationUs: number): SpeedPoint[] {
  return [
    { timeUs: 0, rate: 50 },
    { timeUs: Math.max(0, clipDurationUs), rate: 200 },
  ];
}

/** True when the clip's speed curve is exactly this ramp. */
export function isSpeedRampActive(clip: Clip): boolean {
  const points = speedRampPoints(clip.timelineDurationUs);
  return (
    clip.speedCurve.length === points.length &&
    points.every(
      (p, i) =>
        clip.speedCurve[i]?.timeUs === p.timeUs &&
        clip.speedCurve[i]?.rate === p.rate,
    )
  );
}
