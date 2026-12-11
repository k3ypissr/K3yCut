import { describe, expect, it } from "vitest";
import {
  FPS,
  US_PER_FRAME,
  US_PER_SECOND,
  chooseTickIntervalUs,
  clampZoom,
  formatTimecode,
  framesToUs,
  pxPerSecond,
  pxToUs,
  secondsToUs,
  snapToFrameUs,
  usToFrames,
  usToPx,
} from "./time";

describe("timeline time math (Step 3)", () => {
  it("uses integer microseconds, never float seconds", () => {
    expect(secondsToUs(1)).toBe(1_000_000);
    expect(secondsToUs(0.5)).toBe(500_000);
    expect(secondsToUs(12)).toBe(12_000_000);
    expect(Number.isInteger(secondsToUs(1.234))).toBe(true);
  });

  it("converts frames ↔ microseconds at 30 fps", () => {
    expect(FPS).toBe(30);
    expect(US_PER_FRAME).toBe(33_333);
    expect(framesToUs(30)).toBe(1_000_000);
    expect(framesToUs(1)).toBe(33_334); // frame 1 starts at 33,333.33 µs
    expect(usToFrames(framesToUs(1))).toBe(1);
    expect(usToFrames(1_000_000)).toBe(30);
    expect(usToFrames(33_333)).toBe(0);
    expect(usToFrames(33_334)).toBe(1);
  });

  it("formats timecode HH:MM:SS:FF", () => {
    expect(formatTimecode(0)).toBe("00:00:00:00");
    expect(formatTimecode(1_000_000)).toBe("00:00:01:00");
    expect(formatTimecode(framesToUs(30) + framesToUs(15))).toBe("00:00:01:15");
    expect(formatTimecode(secondsToUs(61) + framesToUs(5))).toBe("00:01:01:05");
    expect(formatTimecode(secondsToUs(3661))).toBe("01:01:01:00");
    expect(formatTimecode(-100)).toBe("00:00:00:00");
  });

  it("converts us ↔ px round-trip at several zooms", () => {
    for (const zoom of [25, 50, 100, 200, 400]) {
      expect(pxPerSecond(zoom)).toBeCloseTo(16 * (zoom / 100), 10);
      const us = secondsToUs(10);
      const px = usToPx(us, zoom);
      // Round-trip within one frame of error (px rounding).
      expect(Math.abs(pxToUs(px, zoom) - us)).toBeLessThanOrEqual(US_PER_FRAME);
      expect(usToPx(0, zoom)).toBe(0);
      expect(pxToUs(0, zoom)).toBe(0);
    }
    expect(usToPx(US_PER_SECOND, 100)).toBe(16);
    expect(usToPx(US_PER_SECOND, 200)).toBe(32);
  });

  it("clamps zoom to 25–400%", () => {
    expect(clampZoom(0)).toBe(25);
    expect(clampZoom(24)).toBe(25);
    expect(clampZoom(100)).toBe(100);
    expect(clampZoom(401)).toBe(400);
    expect(clampZoom(9999)).toBe(400);
  });

  it("snaps times to the nearest frame boundary (fix round 10)", () => {
    expect(snapToFrameUs(0)).toBe(0);
    expect(snapToFrameUs(-5)).toBe(0);
    expect(snapToFrameUs(1_000_000)).toBe(1_000_000); // frame 30 exactly
    expect(snapToFrameUs(1_010_000)).toBe(framesToUs(30)); // nearer frame 30
    expect(snapToFrameUs(1_020_000)).toBe(framesToUs(31)); // nearer frame 31
    // Every snapped value sits exactly on its frame boundary.
    for (const us of [123_456, 5_432_100, 16_666_667]) {
      const snapped = snapToFrameUs(us);
      expect(snapped).toBe(framesToUs(usToFrames(snapped)));
    }
  });

  it("picks ruler tick intervals that stay readable", () => {
    // At 100% (16 px/s) a 5 s interval is the first >= 64 px.
    expect(chooseTickIntervalUs(100)).toBe(5 * US_PER_SECOND);
    // At 400% (64 px/s) 1 s is enough.
    expect(chooseTickIntervalUs(400)).toBe(1 * US_PER_SECOND);
    // At 25% (4 px/s) it needs 15 s (60 px is < 64, 15 s = 60 px… check).
    const interval = chooseTickIntervalUs(25);
    expect(interval * pxPerSecond(25)).toBeGreaterThanOrEqual(64 * US_PER_SECOND - 1);
  });
});
