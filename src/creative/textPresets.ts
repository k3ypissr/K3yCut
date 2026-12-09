/**
 * Text animation presets (Step 10, web-only).
 *
 * Presets are plain JSON so a user can share or edit them: each one
 * is `{ id, label, kind, durationUs, params }`. `parseTextPreset`
 * validates a JSON string (or an unknown value) and rejects anything
 * that does not match the schema — the UI never trusts preset JSON
 * it did not parse itself.
 *
 * `textAnimationState` turns a preset + clip-local time into the
 * draw state the compositor needs: how much of the text is visible,
 * and the scale / offset / opacity to draw it with.
 */

export type TextAnimationKind = "typewriter" | "pop" | "slide" | "bounce";

export interface TextAnimationPreset {
  id: string;
  label: string;
  kind: TextAnimationKind;
  /** How long the entrance animation runs, integer microseconds. */
  durationUs: number;
  params: Record<string, number>;
}

/**
 * The built-in presets, as JSON text — the canonical form. The app
 * parses this at startup (and the test asserts it parses cleanly),
 * so the JSON is the source of truth, not a TS literal.
 */
export const TEXT_ANIMATION_PRESETS_JSON = JSON.stringify([
  {
    id: "none",
    label: "None (static)",
    kind: "pop",
    durationUs: 0,
    params: {},
  },
  {
    id: "typewriter",
    label: "Typewriter",
    kind: "typewriter",
    durationUs: 2_000_000,
    params: { charsPerSecond: 12 },
  },
  {
    id: "pop",
    label: "Pop",
    kind: "pop",
    durationUs: 500_000,
    params: { overshoot: 2.70158 },
  },
  {
    id: "slide",
    label: "Slide in",
    kind: "slide",
    durationUs: 600_000,
    params: { distancePx: 240 },
  },
  {
    id: "bounce",
    label: "Bounce",
    kind: "bounce",
    durationUs: 1_000_000,
    params: { heightPx: 120, bounces: 2 },
  },
]);

const KINDS: TextAnimationKind[] = ["typewriter", "pop", "slide", "bounce"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate one preset object; null when it is not a preset. */
export function parseTextPreset(value: unknown): TextAnimationPreset | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id === "") return null;
  if (typeof value.label !== "string" || value.label === "") return null;
  if (typeof value.kind !== "string" || !KINDS.includes(value.kind as TextAnimationKind)) {
    return null;
  }
  if (typeof value.durationUs !== "number" || !Number.isInteger(value.durationUs)) return null;
  if (value.durationUs < 0) return null;
  if (!isRecord(value.params)) return null;
  for (const param of Object.values(value.params)) {
    if (typeof param !== "number" || !Number.isFinite(param)) return null;
  }
  return {
    id: value.id,
    label: value.label,
    kind: value.kind as TextAnimationKind,
    durationUs: value.durationUs,
    params: value.params as Record<string, number>,
  };
}

/** Parse a JSON string holding an array of presets; invalid entries are dropped. */
export function parseTextPresetsJson(json: string): TextAnimationPreset[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const presets: TextAnimationPreset[] = [];
  for (const entry of parsed) {
    const preset = parseTextPreset(entry);
    if (preset !== null) presets.push(preset);
  }
  return presets;
}

/** The built-in presets, parsed from their JSON form. */
export const TEXT_ANIMATION_PRESETS: TextAnimationPreset[] =
  parseTextPresetsJson(TEXT_ANIMATION_PRESETS_JSON);

export function textPresetById(id: string): TextAnimationPreset | null {
  return TEXT_ANIMATION_PRESETS.find((p) => p.id === id) ?? null;
}

export interface TextAnimationState {
  /** Text to draw (typewriter reveals a prefix). */
  visibleText: string;
  scale: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Ease-out-back: overshoots past 1, then settles — the "pop". */
function easeOutBack(t: number, overshoot: number): number {
  const c1 = overshoot - 1;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Draw state for a text clip at `localTimeUs` within the clip.
 * After the entrance duration the text is fully visible and static
 * (scale 1, no offset, opacity 1) for every preset.
 */
export function textAnimationState(
  presetId: string,
  text: string,
  localTimeUs: number,
  clipDurationUs: number,
): TextAnimationState {
  const settled: TextAnimationState = {
    visibleText: text,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
  };
  const preset = textPresetById(presetId);
  if (preset === null || preset.id === "none" || preset.durationUs <= 0) {
    return settled;
  }
  const durationUs = Math.min(preset.durationUs, Math.max(1, clipDurationUs));
  const t = Math.min(1, Math.max(0, localTimeUs / durationUs));
  switch (preset.kind) {
    case "typewriter": {
      const charsPerSecond = preset.params.charsPerSecond ?? 12;
      const chars = Math.floor((localTimeUs / 1_000_000) * charsPerSecond);
      return { ...settled, visibleText: text.slice(0, Math.max(0, chars)) };
    }
    case "pop": {
      return { ...settled, scale: easeOutBack(t, preset.params.overshoot ?? 2.70158) };
    }
    case "slide": {
      const distance = preset.params.distancePx ?? 240;
      return { ...settled, offsetX: -(1 - easeOutCubic(t)) * distance };
    }
    case "bounce": {
      const height = preset.params.heightPx ?? 120;
      const bounces = Math.max(1, Math.round(preset.params.bounces ?? 2));
      // Decaying sine: |sin| bounces, amplitude shrinking with t.
      const offsetY = -Math.abs(Math.sin(t * Math.PI * bounces)) * height * (1 - t);
      return { ...settled, offsetY };
    }
  }
}
