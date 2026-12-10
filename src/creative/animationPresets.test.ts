import { describe, expect, it } from "vitest";
import {
  ANIMATION_PRESETS,
  animationPresetById,
  findActiveAnimationPreset,
  isAnimationPresetActive,
  resolveAnimationPresetKeyframes,
  retimeActiveAnimationPresets,
  validateAnimationPresets,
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

describe("animation presets (fix round 4)", () => {
  it("registry validates cleanly and ids are unique", () => {
    expect(validateAnimationPresets(ANIMATION_PRESETS)).toEqual([]);
    expect(ANIMATION_PRESETS.length).toBe(16);
  });

  it("entrance presets span [0, duration] and exit presets end at the clip end", () => {
    const clipUs = secondsToUs(10);
    const zoomIn = animationPresetById("zoom-in");
    expect(zoomIn).not.toBeNull();
    const inKfs = resolveAnimationPresetKeyframes(zoomIn!, clipUs, 1);
    expect(inKfs).toEqual([
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", timeUs: 1_000_000, value: 100, curve: "EaseOut" },
    ]);
    const fadeOut = animationPresetById("fade-out");
    const outKfs = resolveAnimationPresetKeyframes(fadeOut!, clipUs, 2);
    expect(outKfs.map((k) => k.timeUs)).toEqual([8_000_000, 10_000_000]);
    expect(outKfs.map((k) => k.value)).toEqual([100, 0]);
  });

  it("whole-clip presets span the full clip and ignore the duration", () => {
    const pulse = animationPresetById("pulse");
    const kfs = resolveAnimationPresetKeyframes(pulse!, secondsToUs(8), 1);
    expect(kfs[0]?.timeUs).toBe(0);
    expect(kfs[kfs.length - 1]?.timeUs).toBe(secondsToUs(8));
    expect(kfs.map((k) => k.value)).toEqual([100, 110, 100, 110, 100]);
  });

  it("duration clamps to short clips and combined presets write two channels", () => {
    const flyZoom = animationPresetById("fly-zoom");
    // A 0.4 s clip: the 1 s entrance clamps to the clip length.
    const kfs = resolveAnimationPresetKeyframes(flyZoom!, secondsToUs(0.4), 1);
    expect(kfs.map((k) => k.timeUs)).toEqual([0, 0, 400_000, 400_000]);
    expect(new Set(kfs.map((k) => k.property))).toEqual(
      new Set(["transform.x", "transform.scale"]),
    );
    const spinFade = animationPresetById("spin-fade");
    const spinKfs = resolveAnimationPresetKeyframes(spinFade!, secondsToUs(5), 1);
    expect(new Set(spinKfs.map((k) => k.property))).toEqual(
      new Set(["transform.rotation", "opacity"]),
    );
    expect(spinKfs.find((k) => k.property === "transform.rotation")?.value).toBe(-360);
  });

  it("active detection matches exactly the preset's keyframes", () => {
    const preset = animationPresetById("zoom-in")!;
    const kfs = resolveAnimationPresetKeyframes(preset, secondsToUs(5), 1);
    expect(isAnimationPresetActive(preset, fakeClip(secondsToUs(5)), 1)).toBe(false);
    expect(isAnimationPresetActive(preset, fakeClip(secondsToUs(5), kfs), 1)).toBe(true);
    // A different duration resolves different times, so it is not active.
    expect(isAnimationPresetActive(preset, fakeClip(secondsToUs(5), kfs), 2)).toBe(false);
    // A tweaked value breaks the match.
    const tweaked = kfs.map((k) =>
      k.property === "transform.scale" && k.timeUs === 0 ? { ...k, value: 70 } : k,
    );
    expect(isAnimationPresetActive(preset, fakeClip(secondsToUs(5), tweaked), 1)).toBe(false);
  });
});

describe("animation re-timing (fix round 5)", () => {
  it("finds an applied preset and the duration it was applied at", () => {
    const zoomIn = animationPresetById("zoom-in")!;
    const kfs = resolveAnimationPresetKeyframes(zoomIn, secondsToUs(5), 2);
    const found = findActiveAnimationPreset(fakeClip(secondsToUs(5), kfs), ANIMATION_PRESETS);
    expect(found?.preset.id).toBe("zoom-in");
    expect(found?.durationSec).toBe(2);
    expect(findActiveAnimationPreset(fakeClip(secondsToUs(5)), ANIMATION_PRESETS)).toBeNull();
    // Whole-clip presets report their default duration.
    const pulse = animationPresetById("pulse")!;
    const pulseKfs = resolveAnimationPresetKeyframes(pulse, secondsToUs(5), 1);
    const pulseFound = findActiveAnimationPreset(
      fakeClip(secondsToUs(5), pulseKfs),
      ANIMATION_PRESETS,
    );
    expect(pulseFound?.preset.id).toBe("pulse");
  });

  it("re-times an applied preset to the new duration", () => {
    const zoomIn = animationPresetById("zoom-in")!;
    const clip = fakeClip(
      secondsToUs(5),
      resolveAnimationPresetKeyframes(zoomIn, secondsToUs(5), 1),
    );
    const retimed = retimeActiveAnimationPresets(clip, ANIMATION_PRESETS, 1, 2);
    expect(retimed).not.toBeNull();
    expect(retimed?.properties).toEqual(["transform.scale"]);
    expect(retimed?.spanStartUs).toBe(0);
    expect(retimed?.spanEndUs).toBe(2_000_000);
    expect(retimed?.keyframes).toEqual([
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", timeUs: 2_000_000, value: 100, curve: "EaseOut" },
    ]);
  });

  it("returns null when nothing is active, or when both durations clamp the same", () => {
    expect(
      retimeActiveAnimationPresets(fakeClip(secondsToUs(5)), ANIMATION_PRESETS, 1, 2),
    ).toBeNull();
    expect(
      retimeActiveAnimationPresets(fakeClip(secondsToUs(5)), ANIMATION_PRESETS, 1, 1),
    ).toBeNull();
    // A 0.4 s clip clamps both the 1 s and 2 s spans to the clip length.
    const zoomIn = animationPresetById("zoom-in")!;
    const short = fakeClip(
      secondsToUs(0.4),
      resolveAnimationPresetKeyframes(zoomIn, secondsToUs(0.4), 1),
    );
    expect(retimeActiveAnimationPresets(short, ANIMATION_PRESETS, 1, 2)).toBeNull();
  });

  it("preserves unrelated same-channel keyframes inside the span", () => {
    const zoomIn = animationPresetById("zoom-in")!;
    const clip = fakeClip(secondsToUs(5), [
      ...resolveAnimationPresetKeyframes(zoomIn, secondsToUs(5), 1),
      // A hand-made scale keyframe at 1.5 s — inside the NEW span,
      // same channel: the span replace would delete it unless the
      // re-time carries it over.
      { property: "transform.scale", timeUs: 1_500_000, value: 90, curve: "Linear" },
    ]);
    const retimed = retimeActiveAnimationPresets(clip, ANIMATION_PRESETS, 1, 2);
    expect(retimed).not.toBeNull();
    expect(retimed?.keyframes).toContainEqual({
      property: "transform.scale",
      timeUs: 1_500_000,
      value: 90,
      curve: "Linear",
    });
    // A rotation keyframe in the span needs no carrying: the command
    // only replaces the scale channel, so rotation is untouched.
    const rotated = fakeClip(secondsToUs(5), [
      ...resolveAnimationPresetKeyframes(zoomIn, secondsToUs(5), 1),
      { property: "transform.rotation", timeUs: 500_000, value: 30, curve: "Linear" },
    ]);
    const retimedRotated = retimeActiveAnimationPresets(rotated, ANIMATION_PRESETS, 1, 2);
    expect(retimedRotated?.properties).toEqual(["transform.scale"]);
    expect(
      retimedRotated?.keyframes.some((k) => k.property === "transform.rotation"),
    ).toBe(false);
  });
});
