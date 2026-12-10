/**
 * Effect strength / intensity (fix round 5, web-only).
 *
 * Pure helpers for making applied effects tunable instead of
 * all-or-nothing:
 *
 * - Adjust presets (Vivid, Sepia, Soft Focus, …) are applied with
 *   their preset id + a `strength` (0–100) stored in the effect
 *   params, so the Strength slider can re-scale the preset's base
 *   values at any time. The values written to the params are the
 *   SCALED values, so the compositor, the Inspector Color sliders
 *   and save/open all see the real numbers — nothing is scaled a
 *   second time at render.
 * - Vignette's `strength` param already IS its intensity (0–100),
 *   so the same slider edits it directly.
 * - Hand-tuned adjustments (no preset id) have no Strength slider —
 *   their channels are tuned directly by the Color sliders.
 *
 * LUT intensity lives in `src/creative/effects.ts`
 * (`lutIntensityOfEffect`); the compositor blends the LUT pass
 * over the unprocessed frame by that amount.
 */

import type { Clip, ClipEffect } from "../project/types";
import { ADJUST_SHADER_ID, VIGNETTE_SHADER_ID, effectPresetById } from "./effects";
import type { EffectPreset } from "./effects";

/** Scale a preset's adjust channels by strength 0..100. */
export function scaledAdjustParams(
  preset: EffectPreset,
  strength: number,
): Record<string, number> {
  const s = Math.min(100, Math.max(0, strength)) / 100;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(preset.params)) {
    out[key] =
      key === "blurPx" ? Math.round(value * s * 10) / 10 : Math.round(value * s);
  }
  return out;
}

/**
 * Current strength of an applied effect, or null when the effect
 * has no strength to tune (LUTs, bg-remove, hand-tuned adjusts).
 */
export function effectStrengthOf(clip: Clip, effect: ClipEffect): number | null {
  void clip;
  if (effect.shaderId === VIGNETTE_SHADER_ID) {
    const strength = effect.params.strength;
    return typeof strength === "number"
      ? Math.min(100, Math.max(0, strength))
      : null;
  }
  if (effect.shaderId !== ADJUST_SHADER_ID) return null;
  const presetId = effect.params.presetId;
  if (typeof presetId !== "string") return null;
  const strength = effect.params.strength;
  return typeof strength === "number"
    ? Math.min(100, Math.max(0, Math.round(strength)))
    : 100;
}

/**
 * Params for writing a new strength on an effect — the full new
 * param set (spread over the old params), or null when the effect
 * has no strength to tune.
 */
export function effectParamsWithStrength(
  effect: ClipEffect,
  strength: number,
): Record<string, number | string | boolean> | null {
  const clamped = Math.min(100, Math.max(0, Math.round(strength)));
  if (effect.shaderId === VIGNETTE_SHADER_ID) {
    return { ...effect.params, strength: clamped };
  }
  if (effect.shaderId !== ADJUST_SHADER_ID) return null;
  const presetId = effect.params.presetId;
  if (typeof presetId !== "string") return null;
  const preset = effectPresetById(presetId);
  if (preset === null) return null;
  return { ...scaledAdjustParams(preset, clamped), presetId, strength: clamped };
}
