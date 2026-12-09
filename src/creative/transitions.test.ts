/**
 * Transition progress math tests (Step 10).
 */

import { describe, expect, it } from "vitest";
import {
  TRANSITION_TYPES,
  dipToBlackAlphaAt,
  flashAlphaAt,
  transitionProgressAt,
  transitionWindowUs,
} from "./transitions";
import { DEFAULT_TRANSFORM } from "../project/types";
import type { Clip, Transition } from "../project/types";

function clip(id: string, startUs: number, durationUs: number): Clip {
  return {
    id,
    assetId: null,
    name: id,
    timelineStartUs: startUs,
    timelineDurationUs: durationUs,
    sourceInUs: 0,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed: 1,
  };
}

function transition(shaderId = "dissolve", durationUs = 1_000_000): Transition {
  return {
    id: "tr-1",
    leftClipId: "a",
    rightClipId: "b",
    durationUs,
    shaderId,
    params: {},
  };
}

describe("transitionWindowUs", () => {
  it("centres the window on the left clip's end", () => {
    const left = clip("a", 1_000_000, 5_000_000); // ends at 6 s
    const window = transitionWindowUs(transition("dissolve", 2_000_000), left);
    expect(window).toEqual({ startUs: 5_000_000, endUs: 7_000_000 });
  });

  it("progress is 0 at the window start, 0.5 at the boundary, 1 at the end", () => {
    const left = clip("a", 1_000_000, 5_000_000);
    const tr = transition("dissolve", 2_000_000);
    expect(transitionProgressAt(tr, left, 4_999_999)).toBeNull();
    expect(transitionProgressAt(tr, left, 5_000_000)).toBeCloseTo(0, 6);
    expect(transitionProgressAt(tr, left, 6_000_000)).toBeCloseTo(0.5, 6);
    expect(transitionProgressAt(tr, left, 6_999_999)).toBeCloseTo(1, 6);
    expect(transitionProgressAt(tr, left, 7_000_000)).toBeNull();
  });
});

describe("flashAlphaAt", () => {
  it("peaks at the midpoint and is 0 at the window ends", () => {
    const left = clip("a", 0, 5_000_000);
    const tr = transition("flash", 2_000_000);
    expect(flashAlphaAt(tr, left, 4_000_000)).toBe(0);
    expect(flashAlphaAt(tr, left, 5_000_000)).toBeCloseTo(0.85, 6);
    expect(flashAlphaAt(tr, left, 6_000_000)).toBe(0);
    expect(flashAlphaAt(tr, left, 4_500_000)).toBeCloseTo(0.425, 6);
  });

  it("is 0 for non-flash transitions", () => {
    const left = clip("a", 0, 5_000_000);
    expect(flashAlphaAt(transition("dissolve", 2_000_000), left, 5_000_000)).toBe(0);
  });
});

describe("dipToBlackAlphaAt (fix round 3)", () => {
  it("is fully black at the midpoint and 0 at the window ends", () => {
    const left = clip("a", 0, 5_000_000);
    const tr = transition("fade-black", 2_000_000);
    expect(dipToBlackAlphaAt(tr, left, 4_000_000)).toBe(0);
    expect(dipToBlackAlphaAt(tr, left, 5_000_000)).toBeCloseTo(1, 6);
    expect(dipToBlackAlphaAt(tr, left, 6_000_000)).toBe(0);
    expect(dipToBlackAlphaAt(tr, left, 4_500_000)).toBeCloseTo(0.5, 6);
  });

  it("is 0 for non-fade-black transitions", () => {
    const left = clip("a", 0, 5_000_000);
    expect(dipToBlackAlphaAt(transition("dissolve", 2_000_000), left, 5_000_000)).toBe(0);
    expect(dipToBlackAlphaAt(transition("flash", 2_000_000), left, 5_000_000)).toBe(0);
  });
});

describe("TRANSITION_TYPES registry", () => {
  it("marks Dissolve, Wipe, Slide, Flash and Zoom Blur implemented and Glitch disabled with a reason", () => {
    const implemented = TRANSITION_TYPES.filter((t) => t.implemented).map((t) => t.id);
    expect(implemented).toEqual([
      "dissolve",
      "wipe",
      "slide",
      "flash",
      "zoom-blur",
      "push",
      "cross-zoom",
      "iris",
      "fade-black",
    ]);
    const glitch = TRANSITION_TYPES.find((t) => t.id === "glitch");
    expect(glitch?.implemented).toBe(false);
    expect(glitch?.disabledReason ?? "").toContain("per-slice");
  });

  it("gives every type a description", () => {
    for (const type of TRANSITION_TYPES) {
      expect(type.description.length).toBeGreaterThan(0);
    }
  });
});
