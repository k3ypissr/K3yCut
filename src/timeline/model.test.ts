import { describe, expect, it } from "vitest";
import {
  MIN_CLIP_DURATION_US,
  baseTimelineDurationUs,
  buildBaseClips,
  buildDebugClips,
  clipEndUs,
  generatePeaks,
  moveClip,
  snapTimeUs,
  splitDurations,
  timelineDurationUs,
  trackEdgeTimesUs,
  trimClip,
  visibleClips,
} from "./model";
import { secondsToUs } from "./time";

describe("timeline model (Step 3)", () => {
  it("base clips are the Step 2 clips in integer microseconds", () => {
    const clips = buildBaseClips();
    expect(clips).toHaveLength(6);
    for (const clip of clips) {
      expect(Number.isInteger(clip.startUs)).toBe(true);
      expect(Number.isInteger(clip.durationUs)).toBe(true);
      expect(clip.durationUs).toBeGreaterThan(0);
    }
    const interview = clips.find((c) => c.id === "clip-v1-1");
    expect(interview?.startUs).toBe(secondsToUs(1.2));
    expect(interview?.durationUs).toBe(secondsToUs(15.6));
    expect(timelineDurationUs(clips)).toBe(secondsToUs(44.4)); // Drone sunset ends last
    expect(baseTimelineDurationUs()).toBe(secondsToUs(60)); // ruler span
  });

  it("debug dataset is deterministic and has 500 non-overlapping clips", () => {
    const a = buildDebugClips();
    const b = buildDebugClips();
    expect(a).toEqual(b);
    expect(a).toHaveLength(500);
    // No overlap on any one track.
    for (const trackId of ["T1", "V2", "V1", "A1"]) {
      const onTrack = a
        .filter((c) => c.trackId === trackId)
        .sort((x, y) => x.startUs - y.startUs);
      for (let i = 1; i < onTrack.length; i += 1) {
        expect(onTrack[i].startUs).toBeGreaterThanOrEqual(
          clipEndUs(onTrack[i - 1]),
        );
      }
    }
  });

  it("virtualization returns only clips intersecting the view", () => {
    const clips = buildDebugClips();
    const viewStart = secondsToUs(10);
    const viewEnd = secondsToUs(20);
    const visible = visibleClips(clips, viewStart, viewEnd);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(clips.length);
    for (const clip of visible) {
      expect(clip.startUs).toBeLessThan(viewEnd);
      expect(clipEndUs(clip)).toBeGreaterThan(viewStart);
    }
    // A 10 s window of the ~180 s debug set draws only a small slice.
    expect(visible.length).toBeLessThan(60);
    // Empty view draws nothing.
    expect(visibleClips(clips, secondsToUs(1000), secondsToUs(1010))).toHaveLength(0);
  });

  it("trim never produces negative or sub-frame durations", () => {
    const clips = buildBaseClips();
    // Trim the left edge way past the clip's end.
    const over = trimClip(clips, "clip-v1-1", "left", secondsToUs(100));
    const trimmed = over.find((c) => c.id === "clip-v1-1");
    expect(trimmed?.durationUs).toBe(MIN_CLIP_DURATION_US);
    expect(trimmed?.durationUs).toBeGreaterThan(0);
    // Trim the right edge way past the next clip: stops at the neighbour.
    const right = trimClip(clips, "clip-v1-1", "right", secondsToUs(100));
    const rightClip = right.find((c) => c.id === "clip-v1-1");
    expect(clipEndUs(rightClip!)).toBe(secondsToUs(18)); // B-roll starts at 18 s
    // A normal trim moves the edge by exactly the delta.
    const small = trimClip(clips, "clip-v1-1", "right", secondsToUs(1));
    expect(small.find((c) => c.id === "clip-v1-1")?.durationUs).toBe(
      secondsToUs(16.6),
    );
  });

  it("move clamps between neighbours and never before zero", () => {
    const clips = buildBaseClips();
    const moved = moveClip(clips, "clip-v1-2", 0);
    expect(moved).toEqual(clips);
    const farLeft = moveClip(clips, "clip-v1-2", -secondsToUs(100));
    const bRoll = farLeft.find((c) => c.id === "clip-v1-2");
    // B-roll cannot pass Interview A (ends 16.8 s).
    expect(bRoll?.startUs).toBe(secondsToUs(16.8));
    const farRight = moveClip(clips, "clip-v1-1", secondsToUs(100));
    const interview = farRight.find((c) => c.id === "clip-v1-1");
    // Interview cannot pass B-roll (starts 18 s): 18 s − 15.6 s = 2.4 s.
    expect(interview?.startUs).toBe(secondsToUs(2.4));
  });

  it("split preserves total duration", () => {
    const duration = secondsToUs(10);
    for (const at of [0, secondsToUs(3), secondsToUs(10)]) {
      const [left, right] = splitDurations(duration, at);
      expect(left + right).toBe(duration);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeGreaterThanOrEqual(0);
    }
  });

  it("snapping picks the nearest edge within threshold", () => {
    expect(snapTimeUs(1000, [0, 5000, 10000], 2000)).toBe(0);
    expect(snapTimeUs(4800, [0, 5000, 10000], 2000)).toBe(5000);
    expect(snapTimeUs(4800, [0, 5000, 10000], 100)).toBe(4800);
    expect(snapTimeUs(1000, [], 2000)).toBe(1000);
  });

  it("waveform peaks are deterministic per clip seed", () => {
    expect(generatePeaks(66, 48)).toEqual(generatePeaks(66, 48));
    expect(generatePeaks(66, 48)).not.toEqual(generatePeaks(67, 48));
    for (const peak of generatePeaks(66, 48)) {
      expect(peak).toBeGreaterThanOrEqual(0.15);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it("track edges list clip starts and ends", () => {
    const edges = trackEdgeTimesUs(buildBaseClips(), "V1");
    expect(edges).toContain(secondsToUs(1.2));
    expect(edges).toContain(secondsToUs(16.8));
    expect(edges).toContain(secondsToUs(44.4));
  });
});
