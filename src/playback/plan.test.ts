import { describe, expect, it } from "vitest";
import { buildEmptyProject, buildSeedProject } from "../project/seed";
import { audioSegments, clipSourceTimeUs, evaluateFrame, segmentPlaybackOffsets } from "./plan";
import type { Clip } from "../project/types";
import { DEFAULT_TRANSFORM } from "../project/types";

function testClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "clip-test",
    assetId: "asset-test",
    name: "Test clip",
    timelineStartUs: 1_000_000,
    timelineDurationUs: 5_000_000,
    sourceInUs: 2_000_000,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed: 7,
    ...overrides,
  };
}

describe("clipSourceTimeUs", () => {
  it("maps timeline time to source time with no speed curve", () => {
    const clip = testClip();
    expect(clipSourceTimeUs(clip, 1_000_000)).toBe(2_000_000);
    expect(clipSourceTimeUs(clip, 3_500_000)).toBe(4_500_000);
    expect(clipSourceTimeUs(clip, 500_000)).toBe(2_000_000); // before start clamps
  });

  it("integrates a constant 2x speed point", () => {
    const clip = testClip({ speedCurve: [{ timeUs: 0, rate: 200 }] });
    expect(clipSourceTimeUs(clip, 2_000_000)).toBe(4_000_000);
  });

  it("integrates a mid-clip rate change", () => {
    const clip = testClip({
      speedCurve: [
        { timeUs: 0, rate: 100 },
        { timeUs: 2_000_000, rate: 50 },
      ],
    });
    // 2 s at 1x + 1 s at 0.5x = 2.5 s of source.
    expect(clipSourceTimeUs(clip, 4_000_000)).toBe(4_500_000);
  });
});

describe("evaluateFrame (seed project)", () => {
  const project = buildSeedProject();

  it("shows V1 + A1-adjacent layers at 2 s (Interview A + Voiceover is audio)", () => {
    const plan = evaluateFrame(project, 2_000_000);
    // Video/Text layers only: V1 Interview A. A1 is audio, T1 starts
    // at 10.8 s, V2 at 20.4 s.
    expect(plan.layers.map((l) => l.clipId)).toEqual(["clip-v1-1"]);
    expect(plan.layers[0]?.sourceTimeUs).toBe(800_000);
    expect(plan.hasVideo).toBe(true);
  });

  it("shows T1 + V1 + V2 stacked by zIndex at 22 s", () => {
    const plan = evaluateFrame(project, 22_000_000);
    expect(plan.layers.map((l) => l.clipId)).toEqual([
      "clip-v1-2", // V1 zIndex 1
      "clip-v2-1", // V2 zIndex 2
      "clip-t1-1", // T1 zIndex 3
    ]);
    const zIndexes = plan.layers.map((l) => l.zIndex);
    expect(zIndexes).toEqual([...zIndexes].sort((a, b) => a - b));
  });

  it("text composites above video at equal zIndex (V3 ties T1)", () => {
    // Fix round 11: the first imported clip lands on V3 (zIndex 3),
    // tying T1 (zIndex 3) — the title must still draw on top.
    const tied = buildEmptyProject();
    const t1 = tied.tracks.find((t) => t.id === "T1");
    if (t1 === undefined) throw new Error("seed tracks missing");
    t1.clips.push(
      testClip({
        id: "clip-title",
        assetId: null,
        timelineStartUs: 0,
        timelineDurationUs: 3_000_000,
        sourceInUs: 0,
      }),
    );
    tied.tracks.push({
      id: "V3",
      kind: "Video",
      label: "V3",
      zIndex: t1.zIndex,
      muted: false,
      locked: false,
      visible: true,
      clips: [
        testClip({
          id: "clip-imported",
          timelineStartUs: 0,
          timelineDurationUs: 3_000_000,
          sourceInUs: 0,
        }),
      ],
    });
    const plan = evaluateFrame(tied, 1_000_000);
    expect(plan.layers.map((l) => l.clipId)).toEqual([
      "clip-imported",
      "clip-title",
    ]);
  });

  it("has no layers after the last clip ends", () => {
    const plan = evaluateFrame(project, 50_000_000);
    expect(plan.layers).toEqual([]);
    expect(plan.hasVideo).toBe(false);
  });

  it("clips are half-open: a clip is gone at its exact end", () => {
    // Interview A: 1.2 s + 15.6 s = 16.8 s.
    expect(evaluateFrame(project, 16_799_999).layers.map((l) => l.clipId)).toContain("clip-v1-1");
    expect(evaluateFrame(project, 16_800_000).layers.map((l) => l.clipId)).not.toContain("clip-v1-1");
  });

  it("resolves transform / opacity / blend from the clip", () => {
    const projectWithBlend = buildSeedProject();
    const v1 = projectWithBlend.tracks.find((t) => t.id === "V1");
    if (v1 !== undefined && v1.clips[0] !== undefined) {
      v1.clips[0].opacity = 50;
      v1.clips[0].blendMode = "Multiply";
      v1.clips[0].transform = { ...DEFAULT_TRANSFORM, scale: 150, x: 40 };
    }
    const plan = evaluateFrame(projectWithBlend, 2_000_000);
    expect(plan.layers[0]?.opacity).toBe(50);
    expect(plan.layers[0]?.blendMode).toBe("Multiply");
    expect(plan.layers[0]?.transform.scale).toBe(150);
    expect(plan.layers[0]?.transform.x).toBe(40);
  });

  it("hidden tracks contribute no layers", () => {
    const hidden = buildSeedProject();
    const v1 = hidden.tracks.find((t) => t.id === "V1");
    if (v1 !== undefined) v1.visible = false;
    expect(evaluateFrame(hidden, 2_000_000).layers).toEqual([]);
  });

  it("empty project has no layers and zero duration", () => {
    const plan = evaluateFrame(buildEmptyProject(), 0);
    expect(plan.layers).toEqual([]);
    expect(plan.durationUs).toBe(0);
  });
});

describe("audioSegments", () => {
  it("returns the A1 voiceover slice for the seed project", () => {
    const project = buildSeedProject();
    const segments = audioSegments(project, 0, 60_000_000);
    // A1 Voiceover (1.2–30 s) + V1 video clips carry audio too.
    const voiceover = segments.find((s) => s.clipId === "clip-a1-1");
    expect(voiceover).toBeDefined();
    expect(voiceover?.startUs).toBe(1_200_000);
    expect(voiceover?.endUs).toBe(30_000_000);
    expect(voiceover?.sourceStartUs).toBe(0);
  });

  it("clips segments to the requested window", () => {
    const project = buildSeedProject();
    const segments = audioSegments(project, 5_000_000, 10_000_000);
    const voiceover = segments.find((s) => s.clipId === "clip-a1-1");
    expect(voiceover?.startUs).toBe(5_000_000);
    expect(voiceover?.endUs).toBe(10_000_000);
    expect(voiceover?.sourceStartUs).toBe(3_800_000);
  });

  it("skips muted tracks", () => {
    const project = buildSeedProject();
    const a1 = project.tracks.find((t) => t.id === "A1");
    if (a1 !== undefined) a1.muted = true;
    const segments = audioSegments(project, 0, 60_000_000);
    expect(segments.find((s) => s.clipId === "clip-a1-1")).toBeUndefined();
  });

  it("skips clips without an asset", () => {
    const project = buildSeedProject();
    const a1 = project.tracks.find((t) => t.id === "A1");
    if (a1 !== undefined && a1.clips[0] !== undefined) a1.clips[0].assetId = null;
    expect(audioSegments(project, 0, 60_000_000).find((s) => s.clipId === "clip-a1-1")).toBeUndefined();
  });

  it("marks reversed clips and reports the falling source time", () => {
    const project = buildSeedProject();
    const v1 = project.tracks.find((t) => t.id === "V1");
    if (v1 !== undefined && v1.clips[0] !== undefined) v1.clips[0].reverse = true;
    // clip-v1-1: 1.2–16.8 s, sourceIn 0. At 2.5 s (1.3 s in) the
    // reversed source time is 15.6 - 1.3 = 14.3 s.
    const segment = audioSegments(project, 2_500_000, 60_000_000).find((s) => s.clipId === "clip-v1-1");
    expect(segment?.reverse).toBe(true);
    expect(segment?.sourceStartUs).toBe(14_300_000);
  });

  it("marks forward clips as not reversed", () => {
    const project = buildSeedProject();
    const segment = audioSegments(project, 0, 60_000_000).find((s) => s.clipId === "clip-a1-1");
    expect(segment?.reverse).toBe(false);
  });
});

describe("segmentPlaybackOffsets", () => {
  it("forward clips play from the source start for the slice span", () => {
    const { offsetSec, durationSec } = segmentPlaybackOffsets(1_000_000, 7_008_000, false, 8.008);
    expect(offsetSec).toBe(1);
    expect(durationSec).toBeCloseTo(7.008, 9);
  });

  it("reversed clips play the reversed buffer from duration minus source start", () => {
    // Audit run 20: reversed 8 s clip at 2.5 s — source time 7.008 s.
    // The reversed buffer must start at 8.008 - 7.008 = 1.0 s and run
    // the full 7.008 s; the old forward scheduling played 1 s, then
    // silence (the buffer ran out at 8.008 s).
    const { offsetSec, durationSec } = segmentPlaybackOffsets(7_008_000, 7_008_000, true, 8.008);
    expect(offsetSec).toBeCloseTo(1, 9);
    expect(durationSec).toBeCloseTo(7.008, 9);
  });

  it("clamps the duration to what is left in the buffer", () => {
    expect(segmentPlaybackOffsets(7_500_000, 2_000_000, false, 8)).toEqual({
      offsetSec: 7.5,
      durationSec: 0.5,
    });
    expect(segmentPlaybackOffsets(7_500_000, 7_000_000, true, 8)).toEqual({
      offsetSec: 0.5,
      durationSec: 7,
    });
  });

  it("yields zero duration when the offset is past the buffer end", () => {
    expect(segmentPlaybackOffsets(9_000_000, 1_000_000, false, 8)).toEqual({
      offsetSec: 9,
      durationSec: 0,
    });
  });
});

describe("clipSourceTimeUs (Step 10: reverse / freeze)", () => {
  it("reverse runs the source backwards: start shows the end frame", () => {
    const clip = testClip({ reverse: true });
    // Clip: 1–6 s timeline, 5 s duration, sourceIn 2 s.
    // At the clip start the source is at its end (2 s + 5 s = 7 s);
    // at the clip end it is back at the start (2 s).
    expect(clipSourceTimeUs(clip, 1_000_000)).toBe(7_000_000);
    expect(clipSourceTimeUs(clip, 3_500_000)).toBe(4_500_000);
    expect(clipSourceTimeUs(clip, 6_000_000)).toBe(2_000_000);
  });

  it("reverse honours the speed curve (2x reverses twice as fast)", () => {
    const clip = testClip({
      reverse: true,
      speedCurve: [{ timeUs: 0, rate: 200 }],
    });
    // Total source span is 10 s (5 s at 2x); at 1 s in, 2 s of
    // source have passed backwards from 12 s.
    expect(clipSourceTimeUs(clip, 1_000_000)).toBe(12_000_000);
    expect(clipSourceTimeUs(clip, 2_000_000)).toBe(10_000_000);
    expect(clipSourceTimeUs(clip, 6_000_000)).toBe(2_000_000);
  });

  it("freeze frame holds the first source frame for the whole clip", () => {
    const clip = testClip({
      freezeFrame: true,
      speedCurve: [{ timeUs: 0, rate: 200 }],
    });
    expect(clipSourceTimeUs(clip, 1_000_000)).toBe(2_000_000);
    expect(clipSourceTimeUs(clip, 3_500_000)).toBe(2_000_000);
    expect(clipSourceTimeUs(clip, 5_999_999)).toBe(2_000_000);
  });

  it("freeze wins over reverse", () => {
    const clip = testClip({ freezeFrame: true, reverse: true });
    expect(clipSourceTimeUs(clip, 4_000_000)).toBe(2_000_000);
  });
});

describe("evaluateFrame (Step 10: keyframes, text, transitions)", () => {
  it("resolves keyframed opacity / transform at the playhead", () => {
    const project = buildSeedProject();
    const v1 = project.tracks.find((t) => t.id === "V1");
    const clip = v1?.clips[0];
    if (clip === undefined) throw new Error("seed clip missing");
    clip.keyframes = [
      { property: "opacity", timeUs: 0, value: 100, curve: "Linear" },
      { property: "opacity", timeUs: 10_000_000, value: 0, curve: "Linear" },
      { property: "transform.x", timeUs: 0, value: 0, curve: "Linear" },
      { property: "transform.x", timeUs: 10_000_000, value: 200, curve: "Linear" },
    ];
    // 2 s into the clip (local 0.8 s): opacity 92, x 16.
    const plan = evaluateFrame(project, 2_000_000);
    expect(plan.layers[0]?.opacity).toBeCloseTo(92, 6);
    expect(plan.layers[0]?.transform.x).toBeCloseTo(16, 6);
  });

  it("exposes the text style on Text-track clips that have one", () => {
    const project = buildSeedProject();
    const t1 = project.tracks.find((t) => t.id === "T1");
    const clip = t1?.clips[0];
    if (clip === undefined) throw new Error("seed clip missing");
    clip.text = {
      text: "Hello",
      fontFamily: "Inter, sans-serif",
      fontSize: 96,
      color: "#FFFFFF",
      strokeColor: null,
      strokeWidth: 0,
      shadowColor: null,
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      backgroundColor: null,
      backgroundPadding: 24,
      align: "center",
      animationPresetId: "none",
    };
    const plan = evaluateFrame(project, 12_000_000);
    const layer = plan.layers.find((l) => l.clipId === "clip-t1-1");
    expect(layer?.text?.text).toBe("Hello");
  });

  it("shows both clips during a Dissolve window, with progress and roles", () => {
    const project = buildSeedProject();
    project.transitions = [
      {
        id: "tr-1",
        leftClipId: "clip-v1-1",
        rightClipId: "clip-v1-2",
        durationUs: 2_000_000,
        shaderId: "dissolve",
        params: {},
      },
    ];
    // Interview A ends at 16.8 s; the 2 s window is 15.8–17.8 s.
    // At 16.8 s both clips are present; outside the window only one is.
    const mid = evaluateFrame(project, 16_800_000);
    expect(mid.layers.map((l) => l.clipId)).toContain("clip-v1-1");
    expect(mid.layers.map((l) => l.clipId)).toContain("clip-v1-2");
    const outgoing = mid.layers.find((l) => l.clipId === "clip-v1-1");
    const incoming = mid.layers.find((l) => l.clipId === "clip-v1-2");
    expect(outgoing?.transition).toEqual({
      typeId: "dissolve",
      progress: 0.5,
      role: "outgoing",
    });
    expect(incoming?.transition).toEqual({
      typeId: "dissolve",
      progress: 0.5,
      role: "incoming",
    });
    // The incoming clip holds its first frame during the overlap.
    expect(incoming?.sourceTimeUs).toBe(0);
    // Outside the window the transition is gone.
    const before = evaluateFrame(project, 15_000_000);
    expect(before.layers.find((l) => l.clipId === "clip-v1-1")?.transition).toBeUndefined();
    expect(before.layers.map((l) => l.clipId)).not.toContain("clip-v1-2");
    const after = evaluateFrame(project, 18_500_000);
    expect(after.layers.map((l) => l.clipId)).not.toContain("clip-v1-1");
  });

  it("reports flashAlpha for an active Flash transition", () => {
    const project = buildSeedProject();
    project.transitions = [
      {
        id: "tr-1",
        leftClipId: "clip-v1-1",
        rightClipId: "clip-v1-2",
        durationUs: 2_000_000,
        shaderId: "flash",
        params: {},
      },
    ];
    expect(evaluateFrame(project, 16_800_000).flashAlpha).toBeCloseTo(0.85, 6);
    expect(evaluateFrame(project, 15_000_000).flashAlpha).toBe(0);
  });

  it("reports dipAlpha for an active Fade to Black transition (fix round 3)", () => {
    const project = buildSeedProject();
    project.transitions = [
      {
        id: "tr-1",
        leftClipId: "clip-v1-1",
        rightClipId: "clip-v1-2",
        durationUs: 2_000_000,
        shaderId: "fade-black",
        params: {},
      },
    ];
    // Interview A ends at 16.8 s; the 2 s window is 15.8–17.8 s.
    expect(evaluateFrame(project, 16_800_000).dipAlpha).toBeCloseTo(1, 6);
    expect(evaluateFrame(project, 15_800_000).dipAlpha).toBe(0);
    expect(evaluateFrame(project, 17_800_000).dipAlpha).toBe(0);
    expect(evaluateFrame(project, 15_000_000).dipAlpha).toBe(0);
  });

  it("resolves the new transition types on both layers (fix round 3)", () => {
    for (const shaderId of ["push", "cross-zoom", "iris"]) {
      const project = buildSeedProject();
      project.transitions = [
        {
          id: "tr-1",
          leftClipId: "clip-v1-1",
          rightClipId: "clip-v1-2",
          durationUs: 2_000_000,
          shaderId,
          params: {},
        },
      ];
      const mid = evaluateFrame(project, 16_800_000);
      expect(mid.layers.find((l) => l.clipId === "clip-v1-1")?.transition).toEqual({
        typeId: shaderId,
        progress: 0.5,
        role: "outgoing",
      });
      expect(mid.layers.find((l) => l.clipId === "clip-v1-2")?.transition).toEqual({
        typeId: shaderId,
        progress: 0.5,
        role: "incoming",
      });
    }
  });

  it("resolves a 1 s Push at the B-roll -> Drone boundary (fix round 3)", () => {
    // The UI's default transition duration is 1 s; the window is
    // [30.7, 31.7] s around the 31.2 s boundary. At 31.5 s the
    // V2 Overlay (20.4–31.2 s) has ended, so only the two
    // transition layers are visible in the compositor.
    const project = buildSeedProject();
    project.transitions = [
      {
        id: "tr-1",
        leftClipId: "clip-v1-2",
        rightClipId: "clip-v1-3",
        durationUs: 1_000_000,
        shaderId: "push",
        params: {},
      },
    ];
    const plan = evaluateFrame(project, 31_500_000);
    expect(plan.layers.find((l) => l.clipId === "clip-v1-2")?.transition).toEqual({
      typeId: "push",
      progress: 0.8,
      role: "outgoing",
    });
    expect(plan.layers.find((l) => l.clipId === "clip-v1-3")?.transition).toEqual({
      typeId: "push",
      progress: 0.8,
      role: "incoming",
    });
    expect(plan.layers.map((l) => l.clipId)).not.toContain("clip-v2-1");
  });
});
