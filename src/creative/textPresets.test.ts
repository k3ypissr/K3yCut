/**
 * Text animation preset tests (Step 10).
 *
 * JSON parsing (valid / invalid), and the draw state each preset
 * produces at the start, middle, and end of its entrance.
 */

import { describe, expect, it } from "vitest";
import {
  TEXT_ANIMATION_PRESETS,
  TEXT_ANIMATION_PRESETS_JSON,
  parseTextPreset,
  parseTextPresetsJson,
  textAnimationState,
} from "./textPresets";

describe("parseTextPresetsJson", () => {
  it("parses the built-in preset JSON", () => {
    expect(TEXT_ANIMATION_PRESETS).toHaveLength(5);
    expect(TEXT_ANIMATION_PRESETS.map((p) => p.id)).toEqual([
      "none",
      "typewriter",
      "pop",
      "slide",
      "bounce",
    ]);
    expect(TEXT_ANIMATION_PRESETS_JSON).toContain("Typewriter");
  });

  it("accepts a well-formed preset", () => {
    const preset = parseTextPreset({
      id: "custom",
      label: "Custom",
      kind: "pop",
      durationUs: 400_000,
      params: { overshoot: 1.2 },
    });
    expect(preset).not.toBeNull();
    expect(preset?.kind).toBe("pop");
    expect(preset?.params.overshoot).toBe(1.2);
  });

  it("rejects presets with a bad kind, negative duration, or bad params", () => {
    expect(
      parseTextPreset({ id: "x", label: "X", kind: "spin", durationUs: 100, params: {} }),
    ).toBeNull();
    expect(
      parseTextPreset({ id: "x", label: "X", kind: "pop", durationUs: -1, params: {} }),
    ).toBeNull();
    expect(
      parseTextPreset({
        id: "x",
        label: "X",
        kind: "pop",
        durationUs: 100,
        params: { overshoot: "high" },
      }),
    ).toBeNull();
    expect(parseTextPreset({ id: "", label: "X", kind: "pop", durationUs: 100, params: {} })).toBeNull();
  });

  it("returns [] for malformed JSON and drops invalid entries", () => {
    expect(parseTextPresetsJson("{not json")).toEqual([]);
    expect(parseTextPresetsJson("[1, 2]")).toEqual([]);
    const mixed = parseTextPresetsJson(
      `[{"id":"ok","label":"OK","kind":"pop","durationUs":100,"params":{}},
        {"id":"bad","label":"Bad","kind":"spin","durationUs":100,"params":{}}]`,
    );
    expect(mixed.map((p) => p.id)).toEqual(["ok"]);
  });
});

describe("textAnimationState", () => {
  const text = "Hello";

  it("unknown preset ids and 'none' render static text", () => {
    const state = textAnimationState("nope", text, 0, 5_000_000);
    expect(state).toEqual({ visibleText: text, scale: 1, offsetX: 0, offsetY: 0, opacity: 1 });
    expect(textAnimationState("none", text, 0, 5_000_000).visibleText).toBe(text);
  });

  it("typewriter reveals characters at the preset rate", () => {
    // 12 chars/s: at 0.25 s -> 3 chars, at 1 s -> the whole word.
    expect(textAnimationState("typewriter", text, 0, 5_000_000).visibleText).toBe("");
    expect(textAnimationState("typewriter", text, 250_000, 5_000_000).visibleText).toBe("Hel");
    expect(textAnimationState("typewriter", text, 1_000_000, 5_000_000).visibleText).toBe("Hello");
  });

  it("pop starts small, overshoots, and settles at scale 1", () => {
    const start = textAnimationState("pop", text, 0, 5_000_000);
    const mid = textAnimationState("pop", text, 250_000, 5_000_000);
    const end = textAnimationState("pop", text, 500_000, 5_000_000);
    expect(start.scale).toBeCloseTo(0, 6);
    expect(mid.scale).toBeGreaterThan(1);
    expect(end.scale).toBeCloseTo(1, 6);
  });

  it("slide starts offset and ends at zero", () => {
    const start = textAnimationState("slide", text, 0, 5_000_000);
    const mid = textAnimationState("slide", text, 300_000, 5_000_000);
    const end = textAnimationState("slide", text, 600_000, 5_000_000);
    expect(start.offsetX).toBe(-240);
    expect(mid.offsetX).toBeGreaterThan(-240);
    expect(mid.offsetX).toBeLessThan(0);
    expect(end.offsetX).toBeCloseTo(0, 6);
  });

  it("bounce lifts the text and settles at zero offset", () => {
    const start = textAnimationState("bounce", text, 0, 5_000_000);
    const mid = textAnimationState("bounce", text, 250_000, 5_000_000);
    const end = textAnimationState("bounce", text, 1_000_000, 5_000_000);
    expect(start.offsetY).toBeCloseTo(0, 6);
    expect(mid.offsetY).toBeLessThan(0);
    expect(end.offsetY).toBeCloseTo(0, 6);
  });

  it("every preset is settled after its entrance duration", () => {
    for (const preset of TEXT_ANIMATION_PRESETS) {
      const state = textAnimationState(preset.id, text, 4_000_000, 5_000_000);
      expect(state.visibleText).toBe(text);
      expect(state.scale).toBeCloseTo(1, 6);
      expect(state.offsetX).toBeCloseTo(0, 6);
      expect(state.offsetY).toBeCloseTo(0, 6);
    }
  });
});
