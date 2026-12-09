/**
 * Keyframe interpolation (Step 10, web-only).
 *
 * Pure functions: given a clip's keyframes for one property and a
 * time within the clip, resolve the animated value. The curve of
 * the keyframe that *starts* a segment governs that segment
 * (standard editor convention). Values are plain numbers — the
 * caller maps the property id to the clip field it animates.
 */

import type { Clip, Keyframe, KeyframeCurve, Transform } from "../project/types";

/** Properties the keyframe system can animate. */
export interface AnimatableProperty {
  id: string;
  label: string;
  /** Value when the clip has no keyframes for this property. */
  defaultValue: number;
}

export const ANIMATABLE_PROPERTIES: AnimatableProperty[] = [
  { id: "transform.x", label: "Position X", defaultValue: 0 },
  { id: "transform.y", label: "Position Y", defaultValue: 0 },
  { id: "transform.scale", label: "Scale", defaultValue: 100 },
  { id: "transform.rotation", label: "Rotation", defaultValue: 0 },
  { id: "opacity", label: "Opacity", defaultValue: 100 },
];

export function isAnimatableProperty(property: string): boolean {
  return ANIMATABLE_PROPERTIES.some((p) => p.id === property);
}

/** Cubic-bezier easing: solve x(t) for the param, then return y. */
function cubicBezierY(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
): number {
  // Bernstein form. x(u) is monotonic for control points in [0,1];
  // Newton iterations with a bisection fallback converge fast.
  const cubic = (u: number, a: number, b: number): number => {
    const v = 1 - u;
    return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u;
  };
  const cubicDerivative = (u: number, a: number, b: number): number => {
    const v = 1 - u;
    return 3 * v * v * a + 6 * v * u * (b - a) + 3 * u * u * (1 - b);
  };
  let u = t;
  for (let i = 0; i < 8; i += 1) {
    const x = cubic(u, x1, x2) - t;
    if (Math.abs(x) < 1e-6) break;
    const d = cubicDerivative(u, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    u -= x / d;
    u = Math.min(1, Math.max(0, u));
  }
  if (Math.abs(cubic(u, x1, x2) - t) > 1e-4) {
    // Newton did not converge (flat derivative) — bisect instead.
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 24; i += 1) {
      const x = cubic(u, x1, x2);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) / 2;
    }
  }
  return cubic(u, y1, y2);
}

/**
 * Map a 0..1 segment position through a curve. Control points
 * outside [0,1] are clamped — the model stores what the UI wrote,
 * and a curve must never produce NaN or run away.
 */
export function curveProgress(curve: KeyframeCurve, t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  if (curve === "Linear") return clamped;
  if (curve === "EaseIn") return clamped * clamped;
  if (curve === "EaseOut") return 1 - (1 - clamped) * (1 - clamped);
  const x1 = Math.min(1, Math.max(0, curve.x1));
  const y1 = Math.min(1, Math.max(0, curve.y1));
  const x2 = Math.min(1, Math.max(0, curve.x2));
  const y2 = Math.min(1, Math.max(0, curve.y2));
  return Math.min(1, Math.max(0, cubicBezierY(x1, y1, x2, y2, clamped)));
}

/** Keyframes for one property, sorted by time. */
export function keyframesForProperty(
  keyframes: Keyframe[],
  property: string,
): Keyframe[] {
  return keyframes
    .filter((k) => k.property === property)
    .sort((a, b) => a.timeUs - b.timeUs);
}

/**
 * Interpolated value of `property` at `localTimeUs` (time within
 * the clip). `baseValue` is used when the clip has no keyframes for
 * the property at all. Before the first keyframe the value holds
 * at the first keyframe; after the last it holds at the last.
 */
export function interpolateKeyframes(
  keyframes: Keyframe[],
  property: string,
  localTimeUs: number,
  baseValue: number,
): number {
  const points = keyframesForProperty(keyframes, property);
  if (points.length === 0) return baseValue;
  const first = points[0];
  if (first === undefined) return baseValue;
  if (localTimeUs <= first.timeUs) return first.value;
  const last = points[points.length - 1];
  if (last === undefined) return baseValue;
  if (localTimeUs >= last.timeUs) return last.value;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) continue;
    if (localTimeUs >= a.timeUs && localTimeUs <= b.timeUs) {
      const span = b.timeUs - a.timeUs;
      if (span <= 0) return b.value;
      const t = (localTimeUs - a.timeUs) / span;
      return a.value + (b.value - a.value) * curveProgress(a.curve, t);
    }
  }
  return last.value;
}

/** Clip transform + opacity with keyframes resolved at a local time. */
export function resolveClipProperties(
  clip: Clip,
  localTimeUs: number,
): { transform: Transform; opacity: number } {
  const t = clip.transform;
  return {
    transform: {
      x: interpolateKeyframes(clip.keyframes, "transform.x", localTimeUs, t.x),
      y: interpolateKeyframes(clip.keyframes, "transform.y", localTimeUs, t.y),
      scale: interpolateKeyframes(
        clip.keyframes,
        "transform.scale",
        localTimeUs,
        t.scale,
      ),
      rotation: interpolateKeyframes(
        clip.keyframes,
        "transform.rotation",
        localTimeUs,
        t.rotation,
      ),
      anchorX: t.anchorX,
      anchorY: t.anchorY,
    },
    opacity: interpolateKeyframes(clip.keyframes, "opacity", localTimeUs, clip.opacity),
  };
}
