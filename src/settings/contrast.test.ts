/**
 * Accessibility audit — contrast (Step 12).
 *
 * WCAG 2.1 contrast ratios for every text colour the themes use,
 * computed from the exact token values in src/index.css. The rule
 * is 4.5:1 for normal text on its usual background (panel for UI
 * text, workspace for the app background, raised for controls).
 * Disabled text is the one exception: WCAG 1.4.3 exempts inactive
 * controls, and the dark disabled token is 2.9:1 on the panel — it
 * is asserted here only so a future token change cannot silently
 * make it worse, and the exemption is documented, not hidden.
 * Track colours are graphical (clip headers / filmstrips), not
 * text, so they are checked at 3:1 for non-text contrast instead.
 */

import { describe, expect, it } from "vitest";

function channelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(rgb: [number, number, number]): number {
  return (
    0.2126 * channelToLinear(rgb[0]) +
    0.7152 * channelToLinear(rgb[1]) +
    0.0722 * channelToLinear(rgb[2])
  );
}

export function contrastRatio(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [lighter, darker] = la >= lb ? [la, lb] : [lb, la];
  return (lighter + 0.05) / (darker + 0.05);
}

const DARK = {
  workspace: [11, 12, 16] as [number, number, number],
  panel: [20, 22, 28] as [number, number, number],
  raised: [27, 30, 38] as [number, number, number],
  ink: [232, 234, 240] as [number, number, number],
  inkSecondary: [154, 160, 176] as [number, number, number],
  inkDisabled: [90, 96, 112] as [number, number, number],
  accent: [0, 212, 255] as [number, number, number],
  accentDim: [0, 153, 187] as [number, number, number],
  danger: [255, 77, 94] as [number, number, number],
  success: [45, 212, 160] as [number, number, number],
  warning: [255, 176, 32] as [number, number, number],
  trackVideo: [59, 130, 246] as [number, number, number],
  trackAudio: [20, 184, 166] as [number, number, number],
  trackText: [245, 158, 11] as [number, number, number],
  trackEffect: [168, 85, 247] as [number, number, number],
};

const LIGHT = {
  workspace: [242, 243, 245] as [number, number, number],
  panel: [255, 255, 255] as [number, number, number],
  raised: [233, 235, 238] as [number, number, number],
  ink: [23, 25, 29] as [number, number, number],
  inkSecondary: [90, 96, 112] as [number, number, number],
  inkDisabled: [107, 114, 128] as [number, number, number],
  accent: [0, 112, 143] as [number, number, number],
  accentDim: [0, 95, 115] as [number, number, number],
  danger: [220, 38, 38] as [number, number, number],
  success: [4, 120, 87] as [number, number, number],
  warning: [180, 83, 9] as [number, number, number],
  trackVideo: [37, 99, 235] as [number, number, number],
  trackAudio: [15, 118, 110] as [number, number, number],
  trackText: [180, 83, 9] as [number, number, number],
  trackEffect: [126, 34, 206] as [number, number, number],
};

describe("theme contrast (WCAG 4.5:1 for text)", () => {
  for (const [name, theme] of [
    ["dark", DARK],
    ["light", LIGHT],
  ] as const) {
    it(`${name}: primary, secondary, accent, status text pass 4.5:1 on panel`, () => {
      expect(contrastRatio(theme.ink, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.inkSecondary, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.accent, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.accentDim, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.danger, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.success, theme.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.warning, theme.panel)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${name}: text passes 4.5:1 on workspace and raised backgrounds too`, () => {
      expect(contrastRatio(theme.ink, theme.workspace)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.inkSecondary, theme.workspace)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.ink, theme.raised)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.inkSecondary, theme.raised)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.accent, theme.raised)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${name}: track colours pass 3:1 (non-text) on the lane background`, () => {
      expect(contrastRatio(theme.trackVideo, theme.panel)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(theme.trackAudio, theme.panel)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(theme.trackText, theme.panel)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(theme.trackEffect, theme.panel)).toBeGreaterThanOrEqual(3);
    });
  }

  it("dark disabled text is below 4.5:1 and documented as WCAG-exempt (inactive controls)", () => {
    const ratio = contrastRatio(DARK.inkDisabled, DARK.panel);
    expect(ratio).toBeGreaterThanOrEqual(2.5);
    expect(ratio).toBeLessThan(4.5);
  });

  it("light disabled text passes 4.5:1 on panel", () => {
    expect(contrastRatio(LIGHT.inkDisabled, LIGHT.panel)).toBeGreaterThanOrEqual(4.5);
  });
});
