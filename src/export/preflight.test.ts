import { describe, expect, it } from "vitest";
import { runPreflight } from "./preflight";
import { buildEmptyProject } from "../project/seed";
import { presetById } from "./presets";
import type { Asset, Project } from "../project/types";

function baseProject(): Project {
  const project = buildEmptyProject();
  const asset: Asset = {
    id: "asset-video",
    sourcePath: "clip.mp4",
    sha256: null,
    mediaType: "video",
    durationUs: 10_000_000,
    width: 1920,
    height: 1080,
    proxyPath: null,
    waveformCacheKey: null,
  };
  project.assets.push(asset);
  const v1 = project.tracks.find((t) => t.id === "V1");
  v1?.clips.push({
    id: "clip-v1",
    assetId: "asset-video",
    name: "Video clip",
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
  return project;
}

describe("runPreflight", () => {
  it("passes a valid project with all media available", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const issues = runPreflight({
      project: baseProject(),
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => true,
    });
    expect(issues).toEqual([]);
  });

  it("errors on an empty timeline", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const issues = runPreflight({
      project: buildEmptyProject(),
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => true,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.level).toBe("error");
    expect(issues[0]?.message).toMatch(/empty/i);
  });

  it("errors when a referenced asset is offline, naming it", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const issues = runPreflight({
      project: baseProject(),
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => false,
    });
    expect(
      issues.some((i) => i.level === "error" && i.message.includes("clip.mp4")),
    ).toBe(true);
  });

  it("does not fail sample clips — they render as generated frames", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const project = baseProject();
    const asset = project.assets[0];
    if (asset !== undefined) asset.isSample = true;
    const issues = runPreflight({
      project,
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => false,
    });
    expect(issues).toEqual([]);
  });

  it("errors on the GIF preset (no encoder)", () => {
    const preset = presetById("gif");
    if (preset === undefined) throw new Error("preset missing");
    const issues = runPreflight({
      project: baseProject(),
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => true,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.level).toBe("error");
  });

  it("errors on an invalid in/out range", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const issues = runPreflight({
      project: baseProject(),
      preset,
      rangeKind: "in-out",
      inUs: 5_000_000,
      outUs: 5_000_000,
      hasFile: () => true,
    });
    expect(
      issues.some((i) => i.level === "error" && /in\/out/i.test(i.message)),
    ).toBe(true);
  });

  it("errors on audio-only with no audible clip in range", () => {
    const preset = presetById("audio-only");
    if (preset === undefined) throw new Error("preset missing");
    // In/out range past the end of the only clip: nothing audible there.
    // (The V1 video clip itself carries audio, so the full range would pass.)
    const issues = runPreflight({
      project: baseProject(),
      preset,
      rangeKind: "in-out",
      inUs: 20_000_000,
      outUs: 25_000_000,
      hasFile: () => true,
    });
    expect(
      issues.some((i) => i.level === "error" && /audio/i.test(i.message)),
    ).toBe(true);
  });

  it("warns (does not error) on a video preset with no video in range", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    const project = baseProject();
    // Move the only video clip out of the exported range.
    const clip = project.tracks.find((t) => t.id === "V1")?.clips[0];
    if (clip !== undefined) clip.timelineStartUs = 20_000_000;
    const issues = runPreflight({
      project,
      preset,
      rangeKind: "in-out",
      inUs: 0,
      outUs: 5_000_000,
      hasFile: () => true,
    });
    // The range holds no clip at all — but the timeline is not empty,
    // so the issue is the black-frames warning, not an error.
    expect(
      issues.some(
        (i) => i.level === "warning" && /black frames/i.test(i.message),
      ),
    ).toBe(true);
    expect(issues.every((i) => i.level !== "error")).toBe(true);
  });

  it("warns when the estimated file is over the memory budget, and not for a short export", () => {
    const preset = presetById("youtube-4k");
    if (preset === undefined) throw new Error("preset missing");
    const project = baseProject();
    // Stretch the clip to 10 minutes: 4K high quality ≈ 35 Mbps × 2 = 70 Mbps.
    const clip = project.tracks.find((t) => t.id === "V1")?.clips[0];
    if (clip !== undefined) {
      clip.timelineDurationUs = 600_000_000;
      const asset = project.assets[0];
      if (asset !== undefined) asset.durationUs = 600_000_000;
    }
    const issues = runPreflight({
      project,
      preset,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => true,
      quality: "high",
    });
    expect(
      issues.some(
        (i) => i.level === "warning" && /assembled in memory/i.test(i.message),
      ),
    ).toBe(true);
    // The same project at 1080p medium for 10 s stays under budget.
    const short = baseProject();
    const shortIssues = runPreflight({
      project: short,
      preset: presetById("youtube-1080p")!,
      rangeKind: "full",
      inUs: null,
      outUs: null,
      hasFile: () => true,
      quality: "medium",
    });
    expect(
      shortIssues.some((i) => /assembled in memory/i.test(i.message)),
    ).toBe(false);
  });
});
