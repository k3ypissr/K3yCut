/**
 * Adjustment filter-string tests (Step 10).
 */

import { describe, expect, it } from "vitest";
import {
  ADJUST_SHADER_ID,
  EFFECT_PRESETS,
  LUT_SHADER_ID,
  VIGNETTE_SHADER_ID,
  activePresetOnClip,
  adjustmentFilterString,
  adjustmentOf,
  fullAdjustmentParams,
  hasAdjustment,
  isPresetActiveOnClip,
  lutIntensityOfEffect,
  vignetteStrengthOf,
} from "./effects";
import { DEFAULT_TRANSFORM } from "../project/types";
import type { Clip } from "../project/types";

function clipWithEffect(params: Record<string, number | string | boolean>): Clip {
  return {
    id: "clip-1",
    assetId: null,
    name: "Clip",
    timelineStartUs: 0,
    timelineDurationUs: 1_000_000,
    sourceInUs: 0,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [{ id: "fx-1", shaderId: ADJUST_SHADER_ID, params }],
    keyframes: [],
    seed: 1,
  };
}

describe("adjustmentFilterString", () => {
  it("is empty when nothing is adjusted", () => {
    expect(adjustmentFilterString({ exposure: 0, contrast: 0, saturation: 0 })).toBe("");
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 0 })).toBe(false);
  });

  it("maps +100 exposure to brightness(2) and -50 contrast to contrast(0.5)", () => {
    expect(adjustmentFilterString({ exposure: 100, contrast: 0, saturation: 0 })).toBe(
      "brightness(2.000)",
    );
    expect(adjustmentFilterString({ exposure: 0, contrast: -50, saturation: 0 })).toBe(
      "contrast(0.500)",
    );
    expect(adjustmentFilterString({ exposure: 0, contrast: 0, saturation: 25 })).toBe(
      "saturate(1.250)",
    );
  });

  it("combines all three in one filter string", () => {
    expect(adjustmentFilterString({ exposure: 10, contrast: -20, saturation: 30 })).toBe(
      "brightness(1.100) contrast(0.800) saturate(1.300)",
    );
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 5 })).toBe(true);
  });

  it("emits the fix-round-3 channels: sepia, hue-rotate and blur", () => {
    expect(adjustmentFilterString({ exposure: 0, contrast: 0, saturation: 0, sepia: 70 })).toBe(
      "sepia(0.700)",
    );
    expect(
      adjustmentFilterString({ exposure: 0, contrast: 0, saturation: 0, hueRotate: 18 }),
    ).toBe("hue-rotate(18deg)");
    expect(
      adjustmentFilterString({ exposure: 0, contrast: 0, saturation: 0, blurPx: 4 }),
    ).toBe("blur(4.0px)");
    expect(
      adjustmentFilterString({ exposure: 0, contrast: 5, saturation: 0, sepia: 70, hueRotate: 0, blurPx: 0 }),
    ).toBe("contrast(1.050) sepia(0.700)");
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 0, sepia: 1 })).toBe(true);
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 0, hueRotate: -10 })).toBe(true);
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 0, blurPx: 2 })).toBe(true);
    expect(hasAdjustment({ exposure: 0, contrast: 0, saturation: 0, sepia: 0, hueRotate: 0, blurPx: 0 })).toBe(false);
  });
});

describe("adjustmentOf", () => {
  it("reads the adjust effect params, defaulting missing fields to 0", () => {
    const clip = clipWithEffect({ exposure: 20 });
    expect(adjustmentOf(clip)).toEqual({ exposure: 20, contrast: 0, saturation: 0, sepia: 0, hueRotate: 0, blurPx: 0 });
  });

  it("returns all zeros with no adjust effect", () => {
    const clip = clipWithEffect({});
    clip.effects = [];
    expect(adjustmentOf(clip)).toEqual({ exposure: 0, contrast: 0, saturation: 0, sepia: 0, hueRotate: 0, blurPx: 0 });
  });

  it("reads the new channels from the effect params", () => {
    const clip = clipWithEffect({ sepia: 45, hueRotate: -12, blurPx: 3 });
    expect(adjustmentOf(clip)).toEqual({ exposure: 0, contrast: 0, saturation: 0, sepia: 45, hueRotate: -12, blurPx: 3 });
  });
});

describe("EFFECT_PRESETS (fix round 3)", () => {
  it("has unique ids and every preset has a name and description", () => {
    const ids = EFFECT_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(EFFECT_PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const preset of EFFECT_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
    }
  });

  it("every preset actually renders something (non-empty filter or vignette strength)", () => {
    for (const preset of EFFECT_PRESETS) {
      if (preset.shaderId === VIGNETTE_SHADER_ID) {
        const strength = preset.params.strength ?? 0;
        expect(strength).toBeGreaterThan(0);
        expect(strength).toBeLessThanOrEqual(100);
      } else {
        const filter = adjustmentFilterString(
          fullAdjustmentParams({
            exposure: preset.params.exposure ?? 0,
            contrast: preset.params.contrast ?? 0,
            saturation: preset.params.saturation ?? 0,
            sepia: preset.params.sepia ?? 0,
            hueRotate: preset.params.hueRotate ?? 0,
            blurPx: preset.params.blurPx ?? 0,
          }),
        );
        expect(filter).not.toBe("");
      }
    }
  });

  it("preset params stay in renderable ranges", () => {
    for (const preset of EFFECT_PRESETS) {
      if (preset.shaderId !== ADJUST_SHADER_ID) continue;
      const p = fullAdjustmentParams({
        exposure: preset.params.exposure ?? 0,
        contrast: preset.params.contrast ?? 0,
        saturation: preset.params.saturation ?? 0,
        sepia: preset.params.sepia ?? 0,
        hueRotate: preset.params.hueRotate ?? 0,
        blurPx: preset.params.blurPx ?? 0,
      });
      expect(p.exposure).toBeGreaterThanOrEqual(-100);
      expect(p.exposure).toBeLessThanOrEqual(100);
      expect(p.contrast).toBeGreaterThanOrEqual(-100);
      expect(p.contrast).toBeLessThanOrEqual(100);
      expect(p.saturation).toBeGreaterThanOrEqual(-100);
      expect(p.saturation).toBeLessThanOrEqual(100);
      expect(p.sepia).toBeGreaterThanOrEqual(0);
      expect(p.sepia).toBeLessThanOrEqual(100);
      expect(p.blurPx).toBeGreaterThanOrEqual(0);
      expect(p.blurPx).toBeLessThanOrEqual(20);
    }
  });

  it("detects the active preset on a clip and the vignette strength", () => {
    const vivid = EFFECT_PRESETS.find((p) => p.id === "vivid");
    expect(vivid).not.toBeUndefined();
    if (vivid === undefined) return;
    const clip = clipWithEffect({ ...vivid.params });
    expect(isPresetActiveOnClip(vivid, clip)).toBe(true);
    expect(activePresetOnClip(clip)?.id).toBe("vivid");
    const plain = clipWithEffect({ exposure: 0, contrast: 0, saturation: 0 });
    plain.effects = [];
    expect(activePresetOnClip(plain)).toBeNull();
    const vignetteClip = clipWithEffect({});
    vignetteClip.effects = [
      { id: "fx-v", shaderId: VIGNETTE_SHADER_ID, params: { strength: 60 } },
    ];
    expect(vignetteStrengthOf(vignetteClip)).toBe(60);
    expect(activePresetOnClip(vignetteClip)?.id).toBe("vignette");
  });

  it("a preset stays active when its strength is tuned (fix round 5)", () => {
    const vivid = EFFECT_PRESETS.find((p) => p.id === "vivid");
    expect(vivid).not.toBeUndefined();
    if (vivid === undefined) return;
    // Applied with the preset id + a tuned strength: the scaled
    // values no longer equal the base params, but the tile must
    // still read as active.
    const tuned = clipWithEffect({
      exposure: 0,
      contrast: 6,
      saturation: 23,
      sepia: 0,
      hueRotate: 0,
      blurPx: 0,
      presetId: "vivid",
      strength: 50,
    });
    expect(isPresetActiveOnClip(vivid, tuned)).toBe(true);
    expect(activePresetOnClip(tuned)?.id).toBe("vivid");
    // A different preset's id does not match.
    const wrongId = clipWithEffect({
      ...vivid.params,
      presetId: "faded",
      strength: 100,
    });
    expect(isPresetActiveOnClip(vivid, wrongId)).toBe(false);
  });

  it("reads LUT intensity, defaulting to 100 (fix round 5)", () => {
    expect(lutIntensityOfEffect(null)).toBe(100);
    expect(lutIntensityOfEffect(undefined)).toBe(100);
    expect(
      lutIntensityOfEffect({
        id: "fx-l",
        shaderId: LUT_SHADER_ID,
        params: { lutName: "X", lutSize: 2, cubeText: "" },
      }),
    ).toBe(100);
    expect(
      lutIntensityOfEffect({
        id: "fx-l",
        shaderId: LUT_SHADER_ID,
        params: { lutName: "X", lutSize: 2, cubeText: "", intensity: 40 },
      }),
    ).toBe(40);
    expect(
      lutIntensityOfEffect({
        id: "fx-l",
        shaderId: LUT_SHADER_ID,
        params: { lutName: "X", lutSize: 2, cubeText: "", intensity: 150 },
      }),
    ).toBe(100);
    expect(
      lutIntensityOfEffect({
        id: "fx-l",
        shaderId: LUT_SHADER_ID,
        params: { lutName: "X", lutSize: 2, cubeText: "", intensity: -5 },
      }),
    ).toBe(0);
  });
});
