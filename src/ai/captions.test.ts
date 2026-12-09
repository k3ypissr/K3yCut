import { describe, expect, it } from "vitest";
import {
  mixToMono,
  placeCaptionClips,
  resampleMono,
  transcriptToSegments,
} from "./captions";
import type { CaptionSegment } from "./subtitles";

const SEGMENTS: CaptionSegment[] = [
  { startUs: 1_000_000, endUs: 3_000_000, text: "Hello world" },
  { startUs: 3_500_000, endUs: 5_000_000, text: "Second cue" },
  { startUs: 6_000_000, endUs: 9_000_000, text: "Third cue here" },
];

describe("placeCaptionClips", () => {
  it("places one text clip per segment on the timeline", () => {
    let n = 0;
    const { placed, dropped } = placeCaptionClips(SEGMENTS, [], 0, () => `cap-${n++}`);
    expect(dropped).toHaveLength(0);
    expect(placed).toHaveLength(3);
    expect(placed[0]?.clip.timelineStartUs).toBe(1_000_000);
    expect(placed[0]?.clip.timelineDurationUs).toBe(2_000_000);
    expect(placed[0]?.clip.caption).toBe(true);
    expect(placed[0]?.clip.text?.text).toBe("Hello world");
    expect(placed[0]?.clip.assetId).toBeNull();
    expect(placed[0]?.clip.name).toBe("Caption: Hello world");
  });
  it("shifts segments by the offset", () => {
    let n = 0;
    const { placed } = placeCaptionClips(SEGMENTS, [], 2_000_000, () => `cap-${n++}`);
    expect(placed[0]?.clip.timelineStartUs).toBe(3_000_000);
    expect(placed[2]?.clip.timelineStartUs).toBe(8_000_000);
  });
  it("shifts a segment past an existing clip instead of overlapping", () => {
    let n = 0;
    const { placed, dropped } = placeCaptionClips(
      SEGMENTS,
      [{ startUs: 1_500_000, endUs: 4_500_000 }],
      0,
      () => `cap-${n++}`,
    );
    // The first cue (1–3 s) is fully covered by the existing clip, so
    // it cannot fit a frame after shifting and is dropped, reported.
    expect(dropped).toHaveLength(1);
    expect(dropped[0]?.text).toBe("Hello world");
    expect(placed).toHaveLength(2);
    // Second cue starts inside the existing clip: shifted to its end.
    expect(placed[0]?.clip.text?.text).toBe("Second cue");
    expect(placed[0]?.clip.timelineStartUs).toBe(4_500_000);
    expect(placed[0]?.clip.timelineDurationUs).toBe(500_000);
    // No placed clip overlaps another.
    const windows = placed.map((p) => [p.clip.timelineStartUs, p.clip.timelineStartUs + p.clip.timelineDurationUs]);
    for (let i = 0; i < windows.length; i += 1) {
      for (let j = i + 1; j < windows.length; j += 1) {
        expect(windows[i]?.[1]).toBeLessThanOrEqual(windows[j]?.[0] ?? 0);
      }
    }
  });
  it("drops a segment that cannot fit a full frame after shifting", () => {
    let n = 0;
    const { placed, dropped } = placeCaptionClips(
      [{ startUs: 1_000_000, endUs: 1_020_000, text: "Too short" }],
      [{ startUs: 0, endUs: 5_000_000 }],
      0,
      () => `cap-${n++}`,
    );
    expect(placed).toHaveLength(0);
    expect(dropped).toHaveLength(1);
  });
  it("joins multi-line cue text with spaces for the text engine", () => {
    let n = 0;
    const { placed } = placeCaptionClips(
      [{ startUs: 0, endUs: 2_000_000, text: "Line one\nLine two" }],
      [],
      0,
      () => `cap-${n++}`,
    );
    expect(placed[0]?.clip.text?.text).toBe("Line one Line two");
  });
});

describe("transcriptToSegments", () => {
  it("splits sentences proportional to word count", () => {
    const segments = transcriptToSegments(
      "Short one. This is a much longer second sentence here.",
      0,
      10_000_000,
    );
    expect(segments).toHaveLength(2);
    expect(segments[0]?.text).toBe("Short one");
    expect(segments[1]?.text).toBe("This is a much longer second sentence here");
    // 2 words vs 8 words of 10 total: first ends at 2 s.
    expect(segments[0]?.endUs).toBe(2_000_000);
    expect(segments[1]?.startUs).toBe(2_000_000);
    expect(segments[1]?.endUs).toBe(10_000_000);
  });
  it("returns no segments for empty text", () => {
    expect(transcriptToSegments("   \n\n", 0, 5_000_000)).toEqual([]);
    expect(transcriptToSegments("", 0, 5_000_000)).toEqual([]);
  });
  it("drops sentences too short to hold a frame", () => {
    const segments = transcriptToSegments("A. B.", 0, 40_000);
    expect(segments).toHaveLength(0);
  });
});

describe("resampleMono", () => {
  it("downsamples 48 kHz to 16 kHz by linear interpolation", () => {
    const input = new Float32Array([0, 1, 0, -1, 0, 1]);
    const out = resampleMono(input, 48000, 16000);
    expect(out.length).toBe(2);
    expect(out[0]).toBeCloseTo(0);
    // Position 3 of the input is -1, so the second output sample is -1.
    expect(out[1]).toBeCloseTo(-1);
  });
  it("is the identity at equal rates and empty on empty input", () => {
    const input = new Float32Array([0.5, -0.5]);
    expect(resampleMono(input, 16000, 16000)).toEqual(input);
    expect(resampleMono(new Float32Array(0), 48000, 16000).length).toBe(0);
    expect(resampleMono(input, 0, 16000).length).toBe(0);
  });
  it("upsamples by holding the shape", () => {
    const input = new Float32Array([0, 1]);
    const out = resampleMono(input, 8000, 16000);
    expect(out.length).toBe(4);
    expect(out[0]).toBeCloseTo(0);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(1);
    expect(out[3]).toBeCloseTo(1);
  });
});

describe("mixToMono", () => {
  it("means the channels", () => {
    const out = mixToMono([
      new Float32Array([1, 0]),
      new Float32Array([0, 1]),
    ]);
    expect(out[0]).toBeCloseTo(0.5);
    expect(out[1]).toBeCloseTo(0.5);
  });
  it("passes a single channel through", () => {
    const input = new Float32Array([0.25, -0.25]);
    expect(mixToMono([input])).toEqual(input);
    expect(mixToMono([]).length).toBe(0);
  });
});
