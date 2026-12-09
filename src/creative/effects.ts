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

export interface AdjustmentParams {
  exposure: number;
  contrast: number;
  saturation: number;
}

export const DEFAULT_ADJUSTMENT: AdjustmentParams = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
};

export function findEffect(clip: Clip, shaderId: string): ClipEffect | null {
  return clip.effects.find((e) => e.shaderId === shaderId) ?? null;
}

export function adjustmentFromEffects(effects: ClipEffect[]): AdjustmentParams {
  const effect = effects.find((e) => e.shaderId === ADJUST_SHADER_ID);
  if (effect === undefined) return { ...DEFAULT_ADJUSTMENT };
  const params = effect.params;
  return {
    exposure: typeof params.exposure === "number" ? params.exposure : 0,
    contrast: typeof params.contrast === "number" ? params.contrast : 0,
    saturation: typeof params.saturation === "number" ? params.saturation : 0,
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
 * Canvas `filter` string for an adjustment (-100..100 each).
 * Empty string when nothing is adjusted — the compositor leaves
 * `ctx.filter` alone in that case.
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
  return parts.join(" ");
}

/** True when an adjustment actually changes the image. */
export function hasAdjustment(adjustment: AdjustmentParams): boolean {
  return (
    adjustment.exposure !== 0 || adjustment.contrast !== 0 || adjustment.saturation !== 0
  );
}
