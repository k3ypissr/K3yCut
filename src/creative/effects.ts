/**
 * Clip effects (Step 10, web-only).
 *
 * The model already had `ClipEffect { id, shaderId, params }`
 * (spec §4). Step 10 gives it two shader ids:
 *
 * - `"adjust"` — exposure / contrast / saturation, each −100..100,
 *   applied in the compositor with a canvas `ctx.filter` string.
 * - `"lut"` — a `.cube` 3D LUT, stored as the raw cube text in
 *   `params.cubeText` (so it survives save/open in the `.k3y` file)
 *   with `params.lutName` / `params.lutSize` for display. Parsed on
 *   demand by the compositor and cached per effect id.
 */

import type { Clip, ClipEffect } from "../project/types";

export const ADJUST_SHADER_ID = "adjust";
export const LUT_SHADER_ID = "lut";
/**
 * Step 11: background removal (experimental). The effect carries no
 * params — the ONNX mask is computed from the frame by
 * `src/ai/background.ts` and cached per source frame. Present on
 * the clip means "remove the background when a mask is available".
 */
export const BG_REMOVE_SHADER_ID = "bg-remove";

/**
 * Fix round 3: vignette. A radial darkening of the frame corners,
 * rendered by the compositor as a gradient overlay on the layer
 * (not a canvas filter — there is no filter primitive for it).
 * Params: `{ strength: 0..100 }`.
 */
export const VIGNETTE_SHADER_ID = "vignette";

export interface AdjustmentParams {
  exposure: number;
  contrast: number;
  saturation: number;
  /**
   * Fix round 3: extra canvas-filter channels for the effect
   * presets. All optional so older `.k3y` files and tests that
   * build `{ exposure, contrast, saturation }` still type-check;
   * missing means 0. Sepia 0..100, hue-rotate in degrees,
   * blur in CSS pixels (0..20).
   */
  sepia?: number;
  hueRotate?: number;
  blurPx?: number;
}

export const DEFAULT_ADJUSTMENT: AdjustmentParams = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  sepia: 0,
  hueRotate: 0,
  blurPx: 0,
};

/** A full adjustment param set with every channel present (0 when unset). */
export function fullAdjustmentParams(
  adjustment: AdjustmentParams,
): Required<AdjustmentParams> {
  return {
    exposure: adjustment.exposure,
    contrast: adjustment.contrast,
    saturation: adjustment.saturation,
    sepia: adjustment.sepia ?? 0,
    hueRotate: adjustment.hueRotate ?? 0,
    blurPx: adjustment.blurPx ?? 0,
  };
}

export function findEffect(clip: Clip, shaderId: string): ClipEffect | null {
  return clip.effects.find((e) => e.shaderId === shaderId) ?? null;
}

export function adjustmentFromEffects(effects: ClipEffect[]): AdjustmentParams {
  const effect = effects.find((e) => e.shaderId === ADJUST_SHADER_ID);
  if (effect === undefined) return { ...DEFAULT_ADJUSTMENT };
  const params = effect.params;
  const numberOr = (key: string): number =>
    typeof params[key] === "number" ? (params[key] as number) : 0;
  return {
    exposure: numberOr("exposure"),
    contrast: numberOr("contrast"),
    saturation: numberOr("saturation"),
    sepia: numberOr("sepia"),
    hueRotate: numberOr("hueRotate"),
    blurPx: numberOr("blurPx"),
  };
}

export function adjustmentOf(clip: Clip): AdjustmentParams {
  return adjustmentFromEffects(clip.effects);
}

export function lutEffectOf(clip: Clip): ClipEffect | null {
  return findEffect(clip, LUT_SHADER_ID);
}

/** Step 11: the background-removal effect on a clip, if any. */
export function bgRemoveEffectOf(clip: Clip): ClipEffect | null {
  return findEffect(clip, BG_REMOVE_SHADER_ID);
}

/**
 * Canvas `filter` string for an adjustment (-100..100 each for the
 * three classic channels; sepia 0..100, hue-rotate in degrees,
 * blur in px). Empty string when nothing is adjusted — the
 * compositor leaves `ctx.filter` alone in that case.
 */
export function adjustmentFilterString(adjustment: AdjustmentParams): string {
  const parts: string[] = [];
  if (adjustment.exposure !== 0) {
    parts.push(`brightness(${(1 + adjustment.exposure / 100).toFixed(3)})`);
  }
  if (adjustment.contrast !== 0) {
    parts.push(`contrast(${(1 + adjustment.contrast / 100).toFixed(3)})`);
  }
  if (adjustment.saturation !== 0) {
    parts.push(`saturate(${(1 + adjustment.saturation / 100).toFixed(3)})`);
  }
  const sepia = adjustment.sepia ?? 0;
  if (sepia !== 0) {
    parts.push(`sepia(${(Math.min(100, Math.max(0, sepia)) / 100).toFixed(3)})`);
  }
  const hueRotate = adjustment.hueRotate ?? 0;
  if (hueRotate !== 0) {
    parts.push(`hue-rotate(${Math.round(hueRotate)}deg)`);
  }
  const blurPx = adjustment.blurPx ?? 0;
  if (blurPx > 0) {
    parts.push(`blur(${Math.min(20, blurPx).toFixed(1)}px)`);
  }
  return parts.join(" ");
}

/** True when an adjustment actually changes the image. */
export function hasAdjustment(adjustment: AdjustmentParams): boolean {
  return (
    adjustment.exposure !== 0 ||
    adjustment.contrast !== 0 ||
    adjustment.saturation !== 0 ||
    (adjustment.sepia ?? 0) !== 0 ||
    (adjustment.hueRotate ?? 0) !== 0 ||
    (adjustment.blurPx ?? 0) > 0
  );
}

/** The vignette effect on a clip, if any. */
export function vignetteEffectOf(clip: Clip): ClipEffect | null {
  return findEffect(clip, VIGNETTE_SHADER_ID);
}

/** Vignette strength 0..100 on a clip (0 when no vignette effect). */
export function vignetteStrengthOf(clip: Clip): number {
  const effect = vignetteEffectOf(clip);
  if (effect === null) return 0;
  const strength = effect.params.strength;
  return typeof strength === "number" ? Math.min(100, Math.max(0, strength)) : 0;
}

// ---- Fix round 3: default effect presets (CapCut-style starter set) ----

/**
 * One preset tile in the Project panel's Effects tab. A preset is
 * just a named parameter set for an existing shader — `"adjust"`
 * (canvas-filter channels) or `"vignette"` (compositor gradient
 * overlay) — so every preset is rendered by the real engine, never
 * faked. Params are complete: applying a preset replaces the whole
 * effect params, so the tile's active state is a plain equality
 * check against the clip's current effect.
 *
 * Deliberately NOT included (the engine cannot render them):
 * Sharpen (no Canvas 2D sharpen primitive), Chromatic Aberration
 * (needs per-channel displacement), Noise/Grain (no grain pass in
 * the compositor), Glow (no bloom pass — brightness/saturation
 * would be a misleading lookalike).
 */
export interface EffectPreset {
  id: string;
  name: string;
  description: string;
  shaderId: string;
  /** Complete params for the shader (see fullAdjustmentParams for adjust). */
  params: Record<string, number>;
}

export const EFFECT_PRESETS: EffectPreset[] = [
  { id: "vivid", name: "Vivid", description: "Punchy colour and contrast", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 12, saturation: 45, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "faded", name: "Faded", description: "Soft, washed-out film look", shaderId: ADJUST_SHADER_ID, params: { exposure: 8, contrast: -25, saturation: -25, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "bw", name: "Black & White", description: "Classic monochrome", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 0, saturation: -100, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "noir", name: "Noir", description: "High-contrast monochrome", shaderId: ADJUST_SHADER_ID, params: { exposure: -5, contrast: 30, saturation: -100, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "sepia", name: "Sepia", description: "Warm aged-photo tone", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 5, saturation: 0, sepia: 70, hueRotate: 0, blurPx: 0 } },
  { id: "vintage", name: "Vintage", description: "Faded 70s film", shaderId: ADJUST_SHADER_ID, params: { exposure: 5, contrast: -10, saturation: -15, sepia: 45, hueRotate: 0, blurPx: 0 } },
  { id: "warm", name: "Warm", description: "Golden-hour warmth", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 0, saturation: 15, sepia: 25, hueRotate: 0, blurPx: 0 } },
  { id: "cool", name: "Cool", description: "Cold blue evening tone", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 0, saturation: 10, sepia: 0, hueRotate: 18, blurPx: 0 } },
  { id: "high-contrast", name: "High Contrast", description: "Crisp, punchy contrast", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 45, saturation: 10, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "soft-focus", name: "Soft Focus", description: "Dreamy gentle blur", shaderId: ADJUST_SHADER_ID, params: { exposure: 0, contrast: 0, saturation: 0, sepia: 0, hueRotate: 0, blurPx: 4 } },
  { id: "matte", name: "Matte", description: "Low-contrast matte finish", shaderId: ADJUST_SHADER_ID, params: { exposure: 6, contrast: -20, saturation: -10, sepia: 0, hueRotate: 0, blurPx: 0 } },
  { id: "vignette", name: "Vignette", description: "Darkened corners, focus in the middle", shaderId: VIGNETTE_SHADER_ID, params: { strength: 60 } },
];

export function effectPresetById(id: string): EffectPreset | null {
  return EFFECT_PRESETS.find((p) => p.id === id) ?? null;
}

/** True when a clip's effect with this preset's shader has exactly the preset's params. */
export function isPresetActiveOnClip(preset: EffectPreset, clip: Clip): boolean {
  const effect = clip.effects.find((e) => e.shaderId === preset.shaderId);
  if (effect === undefined) return false;
  // Fix round 5: applied presets carry their id (and a strength)
  // in the params, so a preset stays active when its strength is
  // tuned below 100%. When a preset id is present it is
  // authoritative — the exact-equality check below is only the
  // fallback for effects applied before this change and hand-built
  // ones (which carry no preset id).
  const presetId = effect.params.presetId;
  if (typeof presetId === "string") return presetId === preset.id;
  for (const [key, value] of Object.entries(preset.params)) {
    if (effect.params[key] !== value) return false;
  }
  return true;
}

/**
 * Fix round 5: LUT strength 0..100 on a LUT effect (100 when none
 * set). The compositor blends the LUT pass over the unprocessed
 * frame by this amount — 0% is the plain frame, 100% the full LUT.
 */
export function lutIntensityOfEffect(
  effect: ClipEffect | null | undefined,
): number {
  if (effect === null || effect === undefined) return 100;
  const intensity = effect.params.intensity;
  return typeof intensity === "number"
    ? Math.min(100, Math.max(0, Math.round(intensity)))
    : 100;
}

/** The preset currently active on a clip, if any (adjust presets checked first). */
export function activePresetOnClip(clip: Clip): EffectPreset | null {
  for (const preset of EFFECT_PRESETS) {
    if (isPresetActiveOnClip(preset, clip)) return preset;
  }
  return null;
}
