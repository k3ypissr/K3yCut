import { describe, expect, it } from "vitest";
import { addCaptionClipsCommand } from "../project/commands";
import { buildEmptyProject } from "../project/seed";
import { CAPTION_TEXT_STYLE } from "./captions";
import type { Clip } from "../project/types";

function captionClip(id: string, startUs: number, durationUs: number, text: string): Clip {
  return {
    id,
    assetId: null,
    name: `Caption: ${text}`,
    timelineStartUs: startUs,
    timelineDurationUs: durationUs,
    sourceInUs: 0,
    speedCurve: [],
    transform: { x: 0, y: 360, scale: 100, rotation: 0, anchorX: 960, anchorY: 540 },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed: 0,
    text: { ...CAPTION_TEXT_STYLE, text },
    caption: true,
  };
}

describe("addCaptionClipsCommand", () => {
  it("adds several clips in one command and inverts them all", () => {
    const project = buildEmptyProject();
    const clips = [
      captionClip("cap-1", 1_000_000, 2_000_000, "Hello"),
      captionClip("cap-2", 4_000_000, 2_000_000, "World"),
    ];
    const command = addCaptionClipsCommand("T1", clips);
    const next = command.apply(project);
    const t1 = next.tracks.find((t) => t.id === "T1");
    expect(t1?.clips).toHaveLength(2);
    expect(t1?.clips.map((c) => c.id)).toEqual(["cap-1", "cap-2"]);
    const restored = command.invert().apply(next);
    expect(restored.tracks.find((t) => t.id === "T1")?.clips).toHaveLength(0);
    // Apply-then-invert returns the original project.
    expect(restored).toEqual(project);
  });
  it("skips a clip that would overlap an existing clip", () => {
    const project = buildEmptyProject();
    const first = addCaptionClipsCommand("T1", [
      captionClip("cap-1", 1_000_000, 4_000_000, "First"),
    ]).apply(project);
    const second = addCaptionClipsCommand("T1", [
      captionClip("cap-2", 3_000_000, 2_000_000, "Overlap"),
      captionClip("cap-3", 6_000_000, 2_000_000, "Fits"),
    ]).apply(first);
    const t1 = second.tracks.find((t) => t.id === "T1");
    expect(t1?.clips.map((c) => c.id)).toEqual(["cap-1", "cap-3"]);
  });
  it("is a no-op for an empty batch or a missing track", () => {
    const project = buildEmptyProject();
    expect(addCaptionClipsCommand("T1", []).apply(project)).toBe(project);
    expect(
      addCaptionClipsCommand("no-such-track", [captionClip("cap-1", 0, 2_000_000, "X")]).apply(project),
    ).toBe(project);
  });
});
