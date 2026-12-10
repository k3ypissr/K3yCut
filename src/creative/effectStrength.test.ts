import { describe, expect, it } from "vitest";
import {
  effectParamsWithStrength,
  effectStrengthOf,
  scaledAdjustParams,
} from "./effectStrength";
import {
  ADJUST_SHADER_ID,
  EFFECT_PRESETS,
  LUT_SHADER_ID,
  VIGNETTE_SHADER_ID,
  effectPresetById,
} from "./effects";
import type { Clip, ClipEffect } from "../project/types";

function fakeClip(effects: ClipEffect[] = []): Clip {
  return {
    id: "clip-test",
    assetId: null,
    name: "Test",
    timelineStartUs: 0,
    timelineDurationUs: 10_000_000,
    sourceInUs: 0,
    speedCurve: [],
    transform: { x: 0, y: 0, scale: 100, rotation: 0, anchorX: 960, anchorY: 540 },
    opacity: 100,
    blendMode: "Normal",
    effects,
    keyframes: [],
    seed: 1,
  };
}

describe("effect strength (fix round 5)", () => {
  it("scales a preset's channels by strength", () => {
    const vivid = effectPresetById("vivid")!;
    expect(scaledAdjustParams(vivid, 100)).toEqual(vivid.params);
    expect(scaledAdjustParams(vivid, 50)).toEqual({
      exposure: 0,
      contrast: 6,
      saturation: 23,
      sepia: 0,
      hueRotate: 0,
      blurPx: 0,
    });
    expect(scaledAdjustParams(vivid, 0)).toEqual({
      exposure: 0,
      contrast: 0,
      saturation: 0,
      sepia: 0,
      hueRotate: 0,
      blurPx: 0,
    });
    const softFocus = effectPresetById("soft-focus")!;
    expect(scaledAdjustParams(softFocus, 50).blurPx).toBe(2);
    expect(scaledAdjustParams(effectPresetById("bw")!, 50).saturation).toBe(-50);
  });

  it("reads strength from applied effects, null when there is none", () => {
    const clip = fakeClip();
    const presetEffect: ClipEffect = {
      id: "fx-a",
      shaderId: ADJUST_SHADER_ID,
      params: { ...EFFECT_PRESETS[0]!.params, presetId: "vivid", strength: 60 },
    };
    expect(effectStrengthOf(clip, presetEffect)).toBe(60);
    const legacyEffect: ClipEffect = {
      id: "fx-b",
      shaderId: ADJUST_SHADER_ID,
      params: { ...EFFECT_PRESETS[0]!.params },
    };
    expect(effectStrengthOf(clip, legacyEffect)).toBe(null);
    const vignette: ClipEffect = {
      id: "fx-v",
      shaderId: VIGNETTE_SHADER_ID,
      params: { strength: 40, presetId: "vignette" },
    };
    expect(effectStrengthOf(clip, vignette)).toBe(40);
    const lut: ClipEffect = {
      id: "fx-l",
      shaderId: LUT_SHADER_ID,
      params: { lutName: "X", lutSize: 2, cubeText: "" },
    };
    expect(effectStrengthOf(clip, lut)).toBe(null);
  });

  it("writes scaled params back with the preset id and strength kept", () => {
    const presetEffect: ClipEffect = {
      id: "fx-a",
      shaderId: ADJUST_SHADER_ID,
      params: { ...effectPresetById("vivid")!.params, presetId: "vivid", strength: 100 },
    };
    const params = effectParamsWithStrength(presetEffect, 50);
    expect(params).toEqual({
      exposure: 0,
      contrast: 6,
      saturation: 23,
      sepia: 0,
      hueRotate: 0,
      blurPx: 0,
      presetId: "vivid",
      strength: 50,
    });
    const vignette: ClipEffect = {
      id: "fx-v",
      shaderId: VIGNETTE_SHADER_ID,
      params: { strength: 60, presetId: "vignette" },
    };
    expect(effectParamsWithStrength(vignette, 25)).toEqual({
      strength: 25,
      presetId: "vignette",
    });
    const legacy: ClipEffect = {
      id: "fx-b",
      shaderId: ADJUST_SHADER_ID,
      params: { exposure: 10, contrast: 0, saturation: 0 },
    };
    expect(effectParamsWithStrength(legacy, 50)).toBe(null);
  });
});
