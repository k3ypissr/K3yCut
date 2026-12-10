import { describe, expect, it } from "vitest";
import {
  SPEED_RAMP_PRESET_ID,
  TRENDING_PRESETS,
  isSpeedRampActive,
  speedRampPoints,
  trendingPresetById,
  validateTrendingPresets,
} from "./trendingPresets";
import {
  isAnimationPresetActive,
  resolveAnimationPresetKeyframes,
} from "./animationPresets";
import type { Clip } from "../project/types";
import { secondsToUs } from "../timeline/time";

function fakeClip(durationUs: number, keyframes: Clip["keyframes"] = []): Clip {
  return {
    id: "clip-test",
    assetId: null,
    name: "Test",
    timelineStartUs: 0,
    timelineDurationUs: durationUs,
    sourceInUs: 0,
    speedCurve: [],
    transform: { x: 0, y: 0, scale: 100, rotation: 0, anchorX: 960, anchorY: 540 },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes,
    seed: 1,
  };
}

describe("trending presets (fix round 5)", () => {
  it("registry validates cleanly and ids are unique", () => {
    expect(validateTrendingPresets()).toEqual([]);
    expect(TRENDING_PRESETS.length).toBe(10);
    const ids = TRENDING_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("beat zoom pulses scale over the whole clip", () => {
    const preset = trendingPresetById("beat-zoom")!;
    const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(8), 1);
    expect(kfs.map((k) => k.value)).toEqual([100, 125, 100, 125, 100]);
    expect(kfs.map((k) => k.timeUs)).toEqual([0, 2_000_000, 4_000_000, 6_000_000, 8_000_000]);
    expect(isAnimationPresetActive(preset, fakeClip(secondsToUs(8), kfs), 1)).toBe(true);
  });

  it("zoom punch snaps in fast and settles (0.5 s default)", () => {
    const preset = trendingPresetById("zoom-punch")!;
    expect(preset.defaultDurationSec).toBe(0.5);
    const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(10), 0.5);
    expect(kfs.map((k) => k.value)).toEqual([100, 135, 100]);
    expect(kfs[kfs.length - 1]?.timeUs).toBe(500_000);
  });

  it("ken burns drifts scale and position over the whole clip", () => {
    const preset = trendingPresetById("ken-burns")!;
    const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(10), 1);
    expect(new Set(kfs.map((k) => k.property))).toEqual(
      new Set(["transform.scale", "transform.x"]),
    );
    expect(kfs.find((k) => k.property === "transform.scale")?.value).toBe(100);
    expect(kfs.filter((k) => k.property === "transform.scale").at(-1)?.value).toBe(115);
    expect(kfs.filter((k) => k.property === "transform.x").at(-1)?.value).toBe(40);
  });

  it("spin out is an exit preset (rotation + fade at the clip end)", () => {
    const preset = trendingPresetById("spin-out")!;
    expect(preset.span).toBe("exit");
    const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(10), 1);
    expect(kfs.map((k) => k.timeUs)).toEqual([9_000_000, 9_000_000, 10_000_000, 10_000_000]);
    expect(kfs.find((k) => k.property === "transform.rotation" && k.timeUs === 10_000_000)?.value).toBe(180);
    expect(kfs.find((k) => k.property === "opacity" && k.timeUs === 10_000_000)?.value).toBe(0);
  });

  it("wobble, hard shake, flash pop and swipe up write only real channels", () => {
    for (const id of ["wobble", "hard-shake", "flash-pop", "swipe-up", "slide-fade", "spin-pop"]) {
      const preset = trendingPresetById(id)!;
      const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(6), 1);
      expect(kfs.length).toBeGreaterThan(0);
      for (const kf of kfs) {
        expect(
          ["transform.x", "transform.y", "transform.scale", "transform.rotation", "opacity"],
        ).toContain(kf.property);
      }
    }
    const hardShake = trendingPresetById("hard-shake")!;
    const shakeKfs = resolveAnimationPresetKeyframes(hardShake, secondsToUs(6), 1);
    expect(Math.max(...shakeKfs.map((k) => Math.abs(k.value)))).toBe(28);
  });

  it("speed ramp is 50% at the start and 200% at the end", () => {
    expect(SPEED_RAMP_PRESET_ID).toBe("speed-ramp");
    const points = speedRampPoints(secondsToUs(10));
    expect(points).toEqual([
      { timeUs: 0, rate: 50 },
      { timeUs: 10_000_000, rate: 200 },
    ]);
    const rampClip = fakeClip(secondsToUs(10));
    rampClip.speedCurve = points;
    expect(isSpeedRampActive(rampClip)).toBe(true);
    const flatClip = fakeClip(secondsToUs(10));
    flatClip.speedCurve = [{ timeUs: 0, rate: 100 }];
    expect(isSpeedRampActive(flatClip)).toBe(false);
    expect(isSpeedRampActive(fakeClip(secondsToUs(10)))).toBe(false);
  });
});
