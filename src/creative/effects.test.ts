/**
 * Adjustment filter-string tests (Step 10).
 */

import { describe, expect, it } from "vitest";
import {
  ADJUST_SHADER_ID,
  adjustmentFilterString,
  adjustmentOf,
  hasAdjustment,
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
});

describe("adjustmentOf", () => {
  it("reads the adjust effect params, defaulting missing fields to 0", () => {
    const clip = clipWithEffect({ exposure: 20 });
    expect(adjustmentOf(clip)).toEqual({ exposure: 20, contrast: 0, saturation: 0 });
  });

  it("returns all zeros with no adjust effect", () => {
    const clip = clipWithEffect({});
    clip.effects = [];
    expect(adjustmentOf(clip)).toEqual({ exposure: 0, contrast: 0, saturation: 0 });
  });
});
