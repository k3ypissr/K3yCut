import { describe, expect, it } from "vitest";
import {
  ANIMATION_PRESETS,
  WHOLE_CLIP_SPEED_MULTIPLIERS,
  animationPresetById,
  findActiveAnimationPreset,
  isAnimationPresetActive,
  isWholeClipPresetActive,
  resolveAnimationPresetKeyframes,
  resolveWholeClipPresetKeyframes,
  retimeActiveAnimationPresets,
  retimeWholeClipPreset,
  validateAnimationPresets,
  wholeClipPresetKind,
} from "./animationPresets";
import type { Clip } from "../project/types";
import { secondsToUs } from "../timeline/time";
import { TRENDING_PRESETS, trendingPresetById } from "./trendingPresets";

const ALL_PRESETS = [...ANIMATION_PRESETS, ...TRENDING_PRESETS];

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

describe("whole-clip speed multiplier (fix round 6)", () => {
  it("offers 0.5× / 1× / 2× / 3× and classifies loops vs drifts", () => {
    expect([...WHOLE_CLIP_SPEED_MULTIPLIERS]).toEqual([0.5, 1, 2, 3]);
    expect(wholeClipPresetKind(animationPresetById("pulse")!)).toBe("loop");
    expect(wholeClipPresetKind(animationPresetById("float")!)).toBe("loop");
    expect(wholeClipPresetKind(animationPresetById("shake")!)).toBe("loop");
    expect(wholeClipPresetKind(trendingPresetById("ken-burns")!)).toBe("drift");
    expect(wholeClipPresetKind(trendingPresetById("beat-zoom")!)).toBe("loop");
  });

  it("tiles a loop pattern at 2× and 3×, stretches it at 0.5×", () => {
    const beatZoom = trendingPresetById("beat-zoom")!;
    // 8 s clip, 2×: one pulse every 2 s (9 keyframes).
    const two = resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 2);
    expect(two.map((k) => k.timeUs)).toEqual([
      0, 1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000, 6_000_000, 7_000_000,
      8_000_000,
    ]);
    expect(two.map((k) => k.value)).toEqual([100, 125, 100, 125, 100, 125, 100, 125, 100]);
    // 3×: one pulse every ~1.33 s (13 keyframes).
    const three = resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 3);
    expect(three.length).toBe(13);
    expect(three[0]?.timeUs).toBe(0);
    expect(three[three.length - 1]?.timeUs).toBe(secondsToUs(8));
    expect(three.map((k) => k.value)).toEqual([
      100, 125, 100, 125, 100, 125, 100, 125, 100, 125, 100, 125, 100,
    ]);
    // 0.5×: one pulse over the whole clip.
    const half = resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 0.5);
    expect(half.map((k) => k.timeUs)).toEqual([0, 4_000_000, 8_000_000]);
    expect(half.map((k) => k.value)).toEqual([100, 125, 100]);
    // 1× is exactly the un-multiplied resolution.
    expect(resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 1)).toEqual(
      resolveAnimationPresetKeyframes(beatZoom, secondsToUs(8), 1),
    );
  });

  it("a drift compresses and holds at 2×, and never finishes at 0.5×", () => {
    // Slow Zoom lives in the Trending registry; its shape is the
    // same, so exercise the drift path with a local drift preset.
    const drift: (typeof ANIMATION_PRESETS)[number] = {
      id: "drift-test",
      name: "Drift",
      description: "Test drift.",
      span: "whole",
      defaultDurationSec: 0,
      points: [
        { property: "transform.scale", at: 0, value: 100, curve: "Linear" },
        { property: "transform.scale", at: 1, value: 115, curve: "Linear" },
      ],
    };
    expect(wholeClipPresetKind(drift)).toBe("drift");
    const two = resolveWholeClipPresetKeyframes(drift, secondsToUs(8), 2);
    expect(two).toEqual([
      { property: "transform.scale", timeUs: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 4_000_000, value: 115, curve: "Linear" },
      { property: "transform.scale", timeUs: 8_000_000, value: 115, curve: "Linear" },
    ]);
    const half = resolveWholeClipPresetKeyframes(drift, secondsToUs(8), 0.5);
    expect(half).toEqual([
      { property: "transform.scale", timeUs: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 8_000_000, value: 107.5, curve: "Linear" },
    ]);
  });

  it("detection picks the right multiplier, even with a hand-made keyframe", () => {
    const beatZoom = trendingPresetById("beat-zoom")!;
    const one = resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 1);
    const two = resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 2);
    const clipOne = fakeClip(secondsToUs(8), one);
    expect(isWholeClipPresetActive(beatZoom, clipOne, 1)).toBe(true);
    expect(isWholeClipPresetActive(beatZoom, clipOne, 2)).toBe(false);
    expect(isWholeClipPresetActive(beatZoom, clipOne, 0.5)).toBe(false);
    const clipTwo = fakeClip(secondsToUs(8), two);
    expect(isWholeClipPresetActive(beatZoom, clipTwo, 2)).toBe(true);
    expect(isWholeClipPresetActive(beatZoom, clipTwo, 1)).toBe(false);
    // findActive reports the multiplier it matched at.
    const found = findActiveAnimationPreset(clipTwo, ALL_PRESETS);
    expect(found?.preset.id).toBe("beat-zoom");
    expect(found?.multiplier).toBe(2);
    expect(findActiveAnimationPreset(clipOne, ALL_PRESETS)?.multiplier).toBe(1);
    // A hand-made keyframe on the same channel does not break
    // detection — the preset is still the motion on the clip.
    const handTweaked = fakeClip(secondsToUs(8), [
      ...one,
      { property: "transform.scale", timeUs: 3_000_000, value: 90, curve: "Linear" },
    ]);
    expect(findActiveAnimationPreset(handTweaked, ALL_PRESETS)?.multiplier).toBe(1);
  });

  it("re-times a whole-clip preset between multipliers and back", () => {
    const beatZoom = trendingPresetById("beat-zoom")!;
    const clip = fakeClip(
      secondsToUs(8),
      resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 1),
    );
    const retimed = retimeWholeClipPreset(clip, beatZoom, 1, 2);
    expect(retimed).not.toBeNull();
    expect(retimed?.properties).toEqual(["transform.scale"]);
    expect(retimed?.spanStartUs).toBe(0);
    expect(retimed?.spanEndUs).toBe(secondsToUs(8));
    expect(retimed?.keyframes).toEqual(
      resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 2),
    );
    // And back again: 2× -> 1× restores the exact 1× set.
    const clipTwo = fakeClip(secondsToUs(8), retimed!.keyframes);
    expect(retimeWholeClipPreset(clipTwo, beatZoom, 2, 1)?.keyframes).toEqual(
      resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 1),
    );
    expect(retimeWholeClipPreset(clip, beatZoom, 1, 1)).toBeNull();
    expect(retimeWholeClipPreset(fakeClip(secondsToUs(8)), beatZoom, 1, 2)).toBeNull();
    // Entrance presets are not whole-clip presets.
    const zoomIn = animationPresetById("zoom-in")!;
    expect(retimeWholeClipPreset(clip, zoomIn, 1, 2)).toBeNull();
  });

  it("preserves a hand-made keyframe on the same channel when re-timing", () => {
    const beatZoom = trendingPresetById("beat-zoom")!;
    const clip = fakeClip(secondsToUs(8), [
      ...resolveWholeClipPresetKeyframes(beatZoom, secondsToUs(8), 1),
      { property: "transform.scale", timeUs: 3_000_000, value: 90, curve: "Linear" },
    ]);
    const retimed = retimeWholeClipPreset(clip, beatZoom, 1, 2);
    expect(retimed?.keyframes).toContainEqual({
      property: "transform.scale",
      timeUs: 3_000_000,
      value: 90,
      curve: "Linear",
    });
  });
});
