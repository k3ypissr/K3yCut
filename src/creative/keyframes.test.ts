/**
 * Keyframe interpolation tests (Step 10).
 *
 * Curve values at t for every curve type, segment interpolation,
 * hold-before-first / hold-after-last, and the property resolver.
 */

import { describe, expect, it } from "vitest";
import {
  ANIMATABLE_PROPERTIES,
  curveProgress,
  interpolateKeyframes,
  resolveClipProperties,
} from "./keyframes";
import { DEFAULT_TRANSFORM } from "../project/types";
import type { Clip, Keyframe } from "../project/types";

function keyframe(
  property: string,
  timeUs: number,
  value: number,
  curve: Keyframe["curve"] = "Linear",
): Keyframe {
  return { property, timeUs, value, curve };
}

function testClip(keyframes: Keyframe[]): Clip {
  return {
    id: "clip-1",
    assetId: null,
    name: "Clip",
    timelineStartUs: 0,
    timelineDurationUs: 10_000_000,
    sourceInUs: 0,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes,
    seed: 1,
  };
}

describe("curveProgress", () => {
  it("Linear passes t through", () => {
    expect(curveProgress("Linear", 0)).toBe(0);
    expect(curveProgress("Linear", 0.5)).toBe(0.5);
    expect(curveProgress("Linear", 1)).toBe(1);
  });

  it("EaseIn is quadratic (slow start)", () => {
    expect(curveProgress("EaseIn", 0)).toBe(0);
    expect(curveProgress("EaseIn", 0.5)).toBeCloseTo(0.25, 10);
    expect(curveProgress("EaseIn", 1)).toBe(1);
    expect(curveProgress("EaseIn", 0.25)).toBeLessThan(0.25);
  });

  it("EaseOut is the mirror of EaseIn (fast start)", () => {
    expect(curveProgress("EaseOut", 0)).toBe(0);
    expect(curveProgress("EaseOut", 0.5)).toBeCloseTo(0.75, 10);
    expect(curveProgress("EaseOut", 1)).toBe(1);
    expect(curveProgress("EaseOut", 0.25)).toBeGreaterThan(0.25);
  });

  it("CubicBezier(0.25,0.1,0.25,1) matches the CSS ease curve", () => {
    const curve = { type: "CubicBezier" as const, x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 };
    expect(curveProgress(curve, 0)).toBeCloseTo(0, 6);
    expect(curveProgress(curve, 1)).toBeCloseTo(1, 6);
    // CSS "ease" at t=0.5 is ~0.8 (fast middle, slow ends).
    expect(curveProgress(curve, 0.5)).toBeGreaterThan(0.7);
    expect(curveProgress(curve, 0.5)).toBeLessThan(0.9);
  });

  it("CubicBezier(0,0,1,1) is linear", () => {
    const curve = { type: "CubicBezier" as const, x1: 0, y1: 0, x2: 1, y2: 1 };
    expect(curveProgress(curve, 0.3)).toBeCloseTo(0.3, 6);
    expect(curveProgress(curve, 0.7)).toBeCloseTo(0.7, 6);
  });

  it("CubicBezier endpoints are exact and the curve is monotonic", () => {
    const curve = { type: "CubicBezier" as const, x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
    expect(curveProgress(curve, 0)).toBe(0);
    expect(curveProgress(curve, 1)).toBe(1);
    let prev = 0;
    for (let i = 1; i <= 10; i += 1) {
      const v = curveProgress(curve, i / 10);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("clamps t outside 0..1", () => {
    expect(curveProgress("Linear", -1)).toBe(0);
    expect(curveProgress("EaseOut", 2)).toBe(1);
  });
});

describe("interpolateKeyframes", () => {
  it("returns the base value with no keyframes", () => {
    expect(interpolateKeyframes([], "opacity", 5_000_000, 80)).toBe(80);
  });

  it("holds the first value before the first keyframe", () => {
    const keys = [keyframe("opacity", 2_000_000, 40)];
    expect(interpolateKeyframes(keys, "opacity", 0, 100)).toBe(40);
    expect(interpolateKeyframes(keys, "opacity", 2_000_000, 100)).toBe(40);
  });

  it("holds the last value after the last keyframe", () => {
    const keys = [keyframe("opacity", 0, 100), keyframe("opacity", 4_000_000, 20)];
    expect(interpolateKeyframes(keys, "opacity", 9_000_000, 100)).toBe(20);
  });

  it("interpolates linearly between two keyframes", () => {
    const keys = [keyframe("opacity", 0, 100), keyframe("opacity", 4_000_000, 0)];
    expect(interpolateKeyframes(keys, "opacity", 2_000_000, 100)).toBe(50);
    expect(interpolateKeyframes(keys, "opacity", 1_000_000, 100)).toBe(75);
    expect(interpolateKeyframes(keys, "opacity", 3_000_000, 100)).toBe(25);
  });

  it("uses the starting keyframe's curve for the segment", () => {
    const keys = [
      keyframe("opacity", 0, 0, "EaseIn"),
      keyframe("opacity", 4_000_000, 100, "Linear"),
    ];
    // EaseIn at t=0.5 -> 0.25 of the way.
    expect(interpolateKeyframes(keys, "opacity", 2_000_000, 0)).toBeCloseTo(25, 6);
  });

  it("uses EaseOut when the starting keyframe says so", () => {
    const keys = [
      keyframe("opacity", 0, 0, "EaseOut"),
      keyframe("opacity", 4_000_000, 100, "Linear"),
    ];
    expect(interpolateKeyframes(keys, "opacity", 2_000_000, 0)).toBeCloseTo(75, 6);
  });

  it("ignores keyframes for other properties", () => {
    const keys = [keyframe("transform.x", 0, 500), keyframe("opacity", 0, 10)];
    expect(interpolateKeyframes(keys, "opacity", 0, 100)).toBe(10);
    expect(interpolateKeyframes(keys, "transform.y", 0, 7)).toBe(7);
  });

  it("sorts out-of-order keyframes before interpolating", () => {
    const keys = [keyframe("opacity", 4_000_000, 0), keyframe("opacity", 0, 100)];
    expect(interpolateKeyframes(keys, "opacity", 2_000_000, 100)).toBe(50);
  });
});

describe("resolveClipProperties", () => {
  it("resolves transform and opacity from keyframes at a local time", () => {
    const clip = testClip([
      keyframe("transform.x", 0, 0),
      keyframe("transform.x", 4_000_000, 200),
      keyframe("opacity", 0, 100),
      keyframe("opacity", 4_000_000, 0),
    ]);
    const resolved = resolveClipProperties(clip, 2_000_000);
    expect(resolved.transform.x).toBe(100);
    expect(resolved.transform.y).toBe(0);
    expect(resolved.transform.scale).toBe(100);
    expect(resolved.opacity).toBe(50);
  });

  it("falls back to the clip's static values with no keyframes", () => {
    const clip = testClip([]);
    clip.transform.x = 42;
    clip.opacity = 77;
    const resolved = resolveClipProperties(clip, 5_000_000);
    expect(resolved.transform.x).toBe(42);
    expect(resolved.opacity).toBe(77);
  });

  it("lists the five animatable properties", () => {
    expect(ANIMATABLE_PROPERTIES.map((p) => p.id)).toEqual([
      "transform.x",
      "transform.y",
      "transform.scale",
      "transform.rotation",
      "opacity",
    ]);
  });
});
