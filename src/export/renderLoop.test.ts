import { describe, expect, it } from "vitest";
import {
  exportFrameCount,
  exportFrameTimes,
  frameTimeUs,
  rangeHasAudio,
  rangeHasVideo,
  resolveExportRange,
} from "./renderLoop";
import { buildEmptyProject } from "../project/seed";
import type { Project } from "../project/types";

function projectWithClips(): Project {
  const project = buildEmptyProject();
  // V1: video clip 0–10 s (sample asset — renders as a mock frame).
  const v1 = project.tracks.find((t) => t.id === "V1");
  if (v1 !== undefined) {
    v1.clips.push({
      id: "clip-v1",
      assetId: "media-clip-01",
      name: "Video",
      timelineStartUs: 0,
      timelineDurationUs: 10_000_000,
      sourceInUs: 0,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 1,
    });
  }
  const a1 = project.tracks.find((t) => t.id === "A1");
  if (a1 !== undefined) {
    a1.clips.push({
      id: "clip-a1",
      assetId: "media-clip-01",
      name: "Audio",
      timelineStartUs: 2_000_000,
      timelineDurationUs: 4_000_000,
      sourceInUs: 0,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 2,
    });
  }
  // The sample asset must exist for audioSegments to resolve it.
  project.assets.push({
    id: "media-clip-01",
    sourcePath: "clip-01.mp4",
    sha256: null,
    mediaType: "video",
    durationUs: 12_000_000,
    width: 1920,
    height: 1080,
    proxyPath: null,
    waveformCacheKey: null,
    isSample: true,
  });
  return project;
}

describe("resolveExportRange", () => {
  it("full range is the whole timeline", () => {
    const project = projectWithClips();
    expect(resolveExportRange(project, "full", null, null)).toEqual({
      startUs: 0,
      endUs: 10_000_000,
    });
  });

  it("in/out range is honoured and clamped to the timeline", () => {
    const project = projectWithClips();
    expect(resolveExportRange(project, "in-out", 1_000_000, 5_000_000)).toEqual(
      {
        startUs: 1_000_000,
        endUs: 5_000_000,
      },
    );
    expect(resolveExportRange(project, "in-out", 0, 99_000_000)).toEqual({
      startUs: 0,
      endUs: 10_000_000,
    });
  });

  it("returns null for a missing or inverted in/out range", () => {
    const project = projectWithClips();
    expect(resolveExportRange(project, "in-out", null, 5_000_000)).toBeNull();
    expect(
      resolveExportRange(project, "in-out", 5_000_000, 5_000_000),
    ).toBeNull();
    expect(
      resolveExportRange(project, "in-out", 6_000_000, 5_000_000),
    ).toBeNull();
  });
});

describe("export frame sequencing", () => {
  it("frame times are deterministic, ascending, and start at the range start", () => {
    const range = { startUs: 1_000_000, endUs: 2_000_000 };
    const times = exportFrameTimes(range, 30);
    expect(times).toHaveLength(30);
    expect(times[0]).toBe(1_000_000);
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i]).toBeGreaterThan(times[i - 1] ?? 0);
    }
    // Re-running gives the identical sequence.
    expect(exportFrameTimes(range, 30)).toEqual(times);
  });

  it("frame count is exact for whole-second ranges at several fps", () => {
    const range = { startUs: 0, endUs: 3_000_000 };
    expect(exportFrameCount(range, 30)).toBe(90);
    expect(exportFrameCount(range, 24)).toBe(72);
    expect(exportFrameCount(range, 60)).toBe(180);
  });

  it("frame times never drift: frame 900 at 30 fps is exactly 30 s in", () => {
    expect(frameTimeUs(0, 900, 30)).toBe(30_000_000);
    expect(frameTimeUs(1_000_000, 900, 30)).toBe(31_000_000);
  });

  it("a range shorter than one frame holds no frames", () => {
    expect(exportFrameCount({ startUs: 0, endUs: 10_000 }, 30)).toBe(0);
    expect(exportFrameTimes({ startUs: 0, endUs: 10_000 }, 30)).toEqual([]);
  });

  it("in/out range restricts the frames to the range", () => {
    const project = projectWithClips();
    const range = resolveExportRange(project, "in-out", 2_000_000, 3_000_000);
    if (range === null) throw new Error("range should resolve");
    const times = exportFrameTimes(range, 30);
    expect(times).toHaveLength(30);
    expect(times[0]).toBe(2_000_000);
    expect(times[times.length - 1]).toBeLessThan(3_000_000);
  });
});

describe("range content", () => {
  it("rangeHasVideo is true inside the video clip, false after it", () => {
    const project = projectWithClips();
    expect(rangeHasVideo(project, { startUs: 0, endUs: 5_000_000 })).toBe(true);
    expect(
      rangeHasVideo(project, { startUs: 11_000_000, endUs: 12_000_000 }),
    ).toBe(false);
  });

  it("rangeHasAudio follows the audible clips' span", () => {
    const project = projectWithClips();
    // The V1 video clip (0–10 s) carries audio too, so 0–1 s is audible.
    expect(rangeHasAudio(project, { startUs: 0, endUs: 1_000_000 })).toBe(true);
    expect(
      rangeHasAudio(project, { startUs: 3_000_000, endUs: 4_000_000 }),
    ).toBe(true);
    expect(
      rangeHasAudio(project, { startUs: 11_000_000, endUs: 12_000_000 }),
    ).toBe(false);
  });
});

describe("empty project", () => {
  it("has no frames and no range content", () => {
    const project = buildEmptyProject();
    expect(resolveExportRange(project, "full", null, null)).toEqual({
      startUs: 0,
      endUs: 0,
    });
    expect(exportFrameCount({ startUs: 0, endUs: 0 }, 30)).toBe(0);
  });
});
