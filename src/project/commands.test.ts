import { describe, expect, it } from "vitest";
import {
  addClipCommand,
  addClipOnNewTrackCommand,
  addEffectCommand,
  addTrackCommand,
  addTransitionCommand,
  deleteClipCommand,
  moveClipCommand,
  moveKeyframeCommand,
  removeEffectCommand,
  removeKeyframeCommand,
  removeTrackCommand,
  removeTransitionCommand,
  replaceClipKeyframesCommand,
  replaceProjectCommand,
  rippleDeleteCommand,
  setClipPropertyCommand,
  setKeyframeCommand,
  splitClipCommand,
  trimClipCommand,
  updateEffectCommand,
  updateTransitionCommand,
} from "./commands";
import { buildSeedProject } from "./seed";
import { createTrackForKind } from "./tracks";
import { MIN_CLIP_DURATION_US, clipEndUs, findClipLocation } from "./types";
import type { Clip, Project, Track } from "./types";
import { isValidProject, validateProject } from "./validate";
import { secondsToUs } from "../timeline/time";

function freshProject(): Project {
  return buildSeedProject();
}

function clipOf(project: Project, clipId: string): Clip {
  const found = findClipLocation(project, clipId);
  if (found === null) throw new Error(`clip ${clipId} not found`);
  return found.clip;
}

function newClip(id: string, startUs: number, durationUs: number): Clip {
  return {
    id,
    assetId: null,
    name: id,
    timelineStartUs: startUs,
    timelineDurationUs: durationUs,
    sourceInUs: 0,
    speedCurve: [],
    transform: { x: 0, y: 0, scale: 100, rotation: 0, anchorX: 960, anchorY: 540 },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed: 1,
  };
}

describe("project model (Step 4)", () => {
  it("seed project matches the Step 3 mock timeline and is valid", () => {
    const project = freshProject();
    expect(project.schemaVersion).toBe(1);
    expect(project.name).toBe("Untitled Project");
    expect(project.canvas).toEqual({ width: 1920, height: 1080, fps: 30 });
    expect(project.tracks).toHaveLength(4);
    expect(project.tracks.map((t) => t.id)).toEqual(["T1", "V2", "V1", "A1"]);
    const clipCount = project.tracks.reduce((sum, t) => sum + t.clips.length, 0);
    expect(clipCount).toBe(6);
    expect(validateProject(project)).toEqual([]);
    expect(isValidProject(project)).toBe(true);
  });

  it("AddTrack / RemoveTrack round-trip", () => {
    const project = freshProject();
    const track: Track = {
      id: "V3", kind: "Video", label: "V3", zIndex: 4,
      muted: false, locked: false, visible: true, clips: [],
    };
    const add = addTrackCommand(track);
    const added = add.apply(project);
    expect(added.tracks).toHaveLength(5);
    expect(add.invert().apply(added)).toEqual(project);
    expect(isValidProject(added)).toBe(true);

    const remove = removeTrackCommand("V1");
    const removed = remove.apply(project);
    expect(removed.tracks.map((t) => t.id)).not.toContain("V1");
    expect(remove.invert().apply(removed)).toEqual(project);
  });

  it("AddClip / DeleteClip round-trip", () => {
    const project = freshProject();
    const clip = newClip("clip-new", secondsToUs(50), secondsToUs(5));
    const add = addClipCommand("V1", clip);
    const added = add.apply(project);
    expect(clipOf(added, "clip-new").name).toBe("clip-new");
    expect(add.invert().apply(added)).toEqual(project);

    const del = deleteClipCommand("clip-v1-2");
    const deleted = del.apply(project);
    expect(findClipLocation(deleted, "clip-v1-2")).toBeNull();
    expect(del.invert().apply(deleted)).toEqual(project);
    expect(isValidProject(deleted)).toBe(true);
  });

  it("MoveClip clamps between neighbours and round-trips", () => {
    const project = freshProject();
    // B-roll (18–31.2 s) cannot pass Interview A (ends 16.8 s).
    const farLeft = moveClipCommand("clip-v1-2", -secondsToUs(100));
    const movedLeft = farLeft.apply(project);
    expect(clipOf(movedLeft, "clip-v1-2").timelineStartUs).toBe(secondsToUs(16.8));
    expect(farLeft.invert().apply(movedLeft)).toEqual(project);

    // Interview A cannot pass B-roll (starts 18 s): 18 − 15.6 = 2.4 s.
    const farRight = moveClipCommand("clip-v1-1", secondsToUs(100));
    const movedRight = farRight.apply(project);
    expect(clipOf(movedRight, "clip-v1-1").timelineStartUs).toBe(secondsToUs(2.4));
    expect(farRight.invert().apply(movedRight)).toEqual(project);

    // A normal move shifts by exactly the delta.
    const small = moveClipCommand("clip-v1-3", secondsToUs(1));
    const moved = small.apply(project);
    expect(clipOf(moved, "clip-v1-3").timelineStartUs).toBe(secondsToUs(33.4));
    expect(small.invert().apply(moved)).toEqual(project);
    expect(isValidProject(moved)).toBe(true);

    // Moving before 0 clamps to the previous neighbour (0 here).
    const beforeZero = moveClipCommand("clip-v1-1", -secondsToUs(100));
    expect(clipOf(beforeZero.apply(project), "clip-v1-1").timelineStartUs).toBe(0);
  });

  it("TrimClip clamps to one frame and neighbours, and round-trips", () => {
    const project = freshProject();
    // Left edge way past the end: one frame remains.
    const over = trimClipCommand("clip-v1-1", "left", secondsToUs(100));
    const overApplied = over.apply(project);
    expect(clipOf(overApplied, "clip-v1-1").timelineDurationUs).toBe(MIN_CLIP_DURATION_US);
    expect(over.invert().apply(overApplied)).toEqual(project);

    // Right edge way past the next clip: stops at B-roll (18 s).
    const right = trimClipCommand("clip-v1-1", "right", secondsToUs(100));
    const rightApplied = right.apply(project);
    expect(clipEndUs(clipOf(rightApplied, "clip-v1-1"))).toBe(secondsToUs(18));
    expect(right.invert().apply(rightApplied)).toEqual(project);

    // Normal right trim moves the edge by exactly the delta.
    const small = trimClipCommand("clip-v1-1", "right", secondsToUs(1));
    const smallApplied = small.apply(project);
    expect(clipOf(smallApplied, "clip-v1-1").timelineDurationUs).toBe(secondsToUs(16.6));
    expect(small.invert().apply(smallApplied)).toEqual(project);
    expect(isValidProject(smallApplied)).toBe(true);

    // Left trim earlier than the source start is clamped: sourceInUs
    // is 0, so the start cannot move earlier at all (and the trim
    // stays exactly invertible).
    const early = trimClipCommand("clip-v1-1", "left", -secondsToUs(5));
    expect(early.apply(project)).toBe(project);
  });

  it("SplitClip preserves total duration and round-trips; bad splits are no-ops", () => {
    const project = freshProject();
    const original = clipOf(project, "clip-v1-1");
    const atUs = secondsToUs(10);
    const split = splitClipCommand("clip-v1-1", atUs, "clip-v1-1b");
    const splitProject = split.apply(project);
    const left = clipOf(splitProject, "clip-v1-1");
    const right = clipOf(splitProject, "clip-v1-1b");
    expect(left.timelineDurationUs + right.timelineDurationUs).toBe(
      original.timelineDurationUs,
    );
    expect(left.timelineStartUs).toBe(original.timelineStartUs);
    expect(right.timelineStartUs).toBe(atUs);
    expect(right.sourceInUs).toBe(atUs - original.timelineStartUs);
    expect(split.invert().apply(splitProject)).toEqual(project);
    expect(isValidProject(splitProject)).toBe(true);

    // Split at the very start / end is a no-op (no one-frame half).
    const bad = splitClipCommand("clip-v1-1", original.timelineStartUs, "clip-x");
    expect(bad.apply(project)).toBe(project);
    expect(bad.invert().apply(project)).toBe(project);
  });

  it("RippleDelete closes the gap on the same track only, and round-trips", () => {
    const project = freshProject();
    const ripple = rippleDeleteCommand("clip-v1-2"); // B-roll, 18–31.2 s
    const applied = ripple.apply(project);
    expect(findClipLocation(applied, "clip-v1-2")).toBeNull();
    // Drone sunset (was 32.4 s) shifts left by B-roll's 13.2 s.
    expect(clipOf(applied, "clip-v1-3").timelineStartUs).toBe(secondsToUs(19.2));
    // Other tracks are untouched.
    expect(clipOf(applied, "clip-a1-1").timelineStartUs).toBe(secondsToUs(1.2));
    expect(ripple.invert().apply(applied)).toEqual(project);
    expect(isValidProject(applied)).toBe(true);
  });

  it("SetClipProperty patches transform/opacity/blend and round-trips", () => {
    const project = freshProject();
    const set = setClipPropertyCommand("clip-v1-1", {
      transform: { x: 120, scale: 150 },
      opacity: 80,
      blendMode: "Screen",
    });
    const applied = set.apply(project);
    const clip = clipOf(applied, "clip-v1-1");
    expect(clip.transform.x).toBe(120);
    expect(clip.transform.scale).toBe(150);
    expect(clip.transform.y).toBe(0); // Untouched fields survive.
    expect(clip.opacity).toBe(80);
    expect(clip.blendMode).toBe("Screen");
    expect(set.invert().apply(applied)).toEqual(project);
    expect(isValidProject(applied)).toBe(true);
  });

  it("SetKeyframe adds and replaces; AddEffect appends; both round-trip", () => {
    const project = freshProject();
    const key = setKeyframeCommand("clip-v1-1", {
      property: "opacity",
      timeUs: secondsToUs(2),
      value: 50,
      curve: "Linear",
    });
    const keyed = key.apply(project);
    expect(clipOf(keyed, "clip-v1-1").keyframes).toHaveLength(1);
    const replaced = setKeyframeCommand("clip-v1-1", {
      property: "opacity",
      timeUs: secondsToUs(2),
      value: 75,
      curve: "EaseIn",
    }).apply(keyed);
    expect(clipOf(replaced, "clip-v1-1").keyframes).toHaveLength(1);
    expect(clipOf(replaced, "clip-v1-1").keyframes[0].value).toBe(75);
    expect(key.invert().apply(keyed)).toEqual(project);

    const effect = addEffectCommand("clip-v1-1", {
      id: "effect-1",
      shaderId: "blur",
      params: { radius: 4 },
    });
    const effected = effect.apply(project);
    expect(clipOf(effected, "clip-v1-1").effects).toHaveLength(1);
    expect(effect.invert().apply(effected)).toEqual(project);
    expect(isValidProject(effected)).toBe(true);
  });

  it("commands never mutate the input project", () => {
    const project = freshProject();
    const snapshot = JSON.parse(JSON.stringify(project)) as Project;
    moveClipCommand("clip-v1-1", secondsToUs(1)).apply(project);
    trimClipCommand("clip-v1-1", "right", secondsToUs(1)).apply(project);
    splitClipCommand("clip-v1-1", secondsToUs(5), "clip-x").apply(project);
    deleteClipCommand("clip-v1-2").apply(project);
    setClipPropertyCommand("clip-v1-1", { opacity: 10 }).apply(project);
    expect(project).toEqual(snapshot);
  });
});

describe("Step 10 commands", () => {
  it("SetClipProperty patches speedCurve / reverse / freezeFrame / text and round-trips", () => {
    const project = freshProject();
    const set = setClipPropertyCommand("clip-v1-1", {
      speedCurve: [
        { timeUs: 0, rate: 200 },
        { timeUs: secondsToUs(2), rate: 50 },
      ],
      reverse: true,
      freezeFrame: false,
    });
    const applied = set.apply(project);
    const clip = clipOf(applied, "clip-v1-1");
    expect(clip.speedCurve).toHaveLength(2);
    expect(clip.reverse).toBe(true);
    expect(clip.freezeFrame).toBe(false);
    expect(set.invert().apply(applied)).toEqual(project);

    // Adding text to a clip that had none, then undoing, removes it.
    const texted = setClipPropertyCommand("clip-t1-1", {
      text: {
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
      },
    });
    const withText = texted.apply(project);
    expect(clipOf(withText, "clip-t1-1").text?.text).toBe("Hello");
    const undone = texted.invert().apply(withText);
    expect(clipOf(undone, "clip-t1-1").text).toBeUndefined();
    expect(undone).toEqual(project);
    expect(isValidProject(withText)).toBe(true);
  });

  it("RemoveKeyframe / MoveKeyframe round-trip", () => {
    const project = freshProject();
    const keyed = setKeyframeCommand("clip-v1-1", {
      property: "opacity",
      timeUs: secondsToUs(2),
      value: 50,
      curve: "EaseIn",
    }).apply(project);
    const move = moveKeyframeCommand(
      "clip-v1-1",
      "opacity",
      secondsToUs(2),
      secondsToUs(4),
    );
    const moved = move.apply(keyed);
    expect(clipOf(moved, "clip-v1-1").keyframes).toHaveLength(1);
    expect(clipOf(moved, "clip-v1-1").keyframes[0].timeUs).toBe(secondsToUs(4));
    expect(clipOf(moved, "clip-v1-1").keyframes[0].value).toBe(50);
    expect(move.invert().apply(moved)).toEqual(keyed);
    const remove = removeKeyframeCommand("clip-v1-1", "opacity", secondsToUs(2));
    const removed = remove.apply(keyed);
    expect(clipOf(removed, "clip-v1-1").keyframes).toHaveLength(0);
    expect(remove.invert().apply(removed)).toEqual(keyed);
  });

  it("UpdateEffect / RemoveEffect round-trip", () => {
    const project = freshProject();
    const added = addEffectCommand("clip-v1-1", {
      id: "fx-adjust",
      shaderId: "adjust",
      params: { exposure: 0, contrast: 0, saturation: 0 },
    }).apply(project);
    const update = updateEffectCommand("clip-v1-1", "fx-adjust", {
      exposure: 25,
      contrast: -10,
      saturation: 30,
    });
    const updated = update.apply(added);
    expect(clipOf(updated, "clip-v1-1").effects[0]?.params.exposure).toBe(25);
    expect(update.invert().apply(updated)).toEqual(added);
    const remove = removeEffectCommand("clip-v1-1", "fx-adjust");
    const removed = remove.apply(added);
    expect(clipOf(removed, "clip-v1-1").effects).toHaveLength(0);
    expect(remove.invert().apply(removed)).toEqual(added);
  });

  it("AddTransition / UpdateTransition / RemoveTransition round-trip", () => {
    const project = freshProject();
    const transition = {
      id: "tr-1",
      leftClipId: "clip-v1-1",
      rightClipId: "clip-v1-2",
      durationUs: secondsToUs(1),
      shaderId: "dissolve",
      params: {},
    };
    const add = addTransitionCommand(transition);
    const added = add.apply(project);
    expect(added.transitions).toHaveLength(1);
    const update = updateTransitionCommand("tr-1", secondsToUs(2));
    const updated = update.apply(added);
    expect(updated.transitions?.[0]?.durationUs).toBe(secondsToUs(2));
    expect(update.invert().apply(updated)).toEqual(added);
    const remove = removeTransitionCommand("tr-1");
    const removed = remove.apply(added);
    expect(removed.transitions).toHaveLength(0);
    expect(remove.invert().apply(removed)).toEqual(added);
    expect(add.invert().apply(added)).toEqual(project);

    // A transition between clips on different tracks is rejected.
    const bad = addTransitionCommand({
      ...transition,
      id: "tr-2",
      rightClipId: "clip-v2-1",
    }).apply(project);
    expect(bad.transitions ?? []).toHaveLength(0);
  });
});

describe("ReplaceProject command (Step 5)", () => {
  it("replaces the whole project and inverts back to the original", () => {
    const before = freshProject();
    const replacement = moveClipCommand("clip-v1-3", secondsToUs(1)).apply(freshProject());
    const command = replaceProjectCommand(replacement);
    const applied = command.apply(before);
    expect(applied).toEqual(replacement);
    expect(command.invert().apply(applied)).toEqual(before);
    expect(isValidProject(applied)).toBe(true);
  });

  it("does not mutate the project being replaced", () => {
    const before = freshProject();
    const snapshot = JSON.parse(JSON.stringify(before)) as Project;
    const replacement = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(freshProject());
    replaceProjectCommand(replacement).apply(before);
    expect(before).toEqual(snapshot);
  });
});

describe("AddClipOnNewTrack command (unlimited tracks)", () => {
  it("adds the clip on its own new track, and one undo removes the track again", () => {
    const before = freshProject();
    const track = createTrackForKind(before, "Video");
    const clip = newClip("clip-drop-1", 0, secondsToUs(5));
    const command = addClipOnNewTrackCommand(track, clip);
    const applied = command.apply(before);
    expect(applied.tracks.length).toBe(before.tracks.length + 1);
    const added = applied.tracks.find((t) => t.id === track.id)!;
    expect(added.label).toBe("V3");
    expect(added.clips.map((c) => c.id)).toEqual(["clip-drop-1"]);
    expect(isValidProject(applied)).toBe(true);
    // One undo restores the exact prior state (track + clip gone).
    const undo = command.invert();
    const undone = undo.apply(applied);
    expect(undone).toEqual(before);
    // Redo re-adds the track with its clip (RemoveTrack's inverse
    // snapshots the track — captured when the undo above applied).
    const redo = undo.invert();
    expect(redo.apply(undone)).toEqual(applied);
    expect(before.tracks.length).toBe(4);
  });

  it("two drops create two new tracks, each clip on its own track", () => {
    const before = freshProject();
    const track1 = createTrackForKind(before, "Video");
    const after1 = addClipOnNewTrackCommand(track1, newClip("clip-drop-1", 0, secondsToUs(5))).apply(before);
    const track2 = createTrackForKind(after1, "Video");
    const after2 = addClipOnNewTrackCommand(track2, newClip("clip-drop-2", 0, secondsToUs(5))).apply(after1);
    expect(track2.label).toBe("V4");
    expect(after2.tracks.length).toBe(6);
    expect(after2.tracks.find((t) => t.id === track1.id)!.clips.map((c) => c.id)).toEqual(["clip-drop-1"]);
    expect(after2.tracks.find((t) => t.id === track2.id)!.clips.map((c) => c.id)).toEqual(["clip-drop-2"]);
  });
});

describe("ReplaceClipKeyframes command (animation presets, fix round 4)", () => {
  it("applies a preset's keyframes in one step and one undo restores the exact prior state", () => {
    const before = freshProject();
    // Seed an unrelated opacity keyframe outside the span — it must survive.
    const seeded = setKeyframeCommand("clip-v1-1", {
      property: "opacity",
      timeUs: secondsToUs(10),
      value: 50,
      curve: "Linear",
    }).apply(before);
    const preset = [
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" as const },
      { property: "transform.scale", timeUs: secondsToUs(1), value: 100, curve: "EaseOut" as const },
    ];
    const command = replaceClipKeyframesCommand(
      "clip-v1-1",
      "Apply Zoom In animation",
      ["transform.scale"],
      0,
      secondsToUs(1),
      preset,
    );
    const applied = command.apply(seeded);
    const clip = clipOf(applied, "clip-v1-1");
    expect(clip.keyframes).toEqual([
      ...preset,
      { property: "opacity", timeUs: secondsToUs(10), value: 50, curve: "Linear" },
    ]);
    expect(isValidProject(applied)).toBe(true);
    const undone = command.invert().apply(applied);
    expect(undone).toEqual(seeded);
    // Toggling off (empty next) removes exactly the preset's keyframes.
    const removed = replaceClipKeyframesCommand(
      "clip-v1-1",
      "Remove Zoom In animation",
      ["transform.scale"],
      0,
      secondsToUs(1),
      [],
    ).apply(applied);
    expect(clipOf(removed, "clip-v1-1").keyframes).toEqual([
      { property: "opacity", timeUs: secondsToUs(10), value: 50, curve: "Linear" },
    ]);
    // Replacing keeps a pre-existing keyframe in the span (undo restores it).
    const withOld = setKeyframeCommand("clip-v1-1", {
      property: "transform.scale",
      timeUs: secondsToUs(1),
      value: 80,
      curve: "Linear",
    }).apply(seeded);
    const replaced = replaceClipKeyframesCommand(
      "clip-v1-1",
      "Apply Zoom In animation",
      ["transform.scale"],
      0,
      secondsToUs(1),
      preset,
    );
    const applied2 = replaced.apply(withOld);
    expect(clipOf(applied2, "clip-v1-1").keyframes).toEqual([
      ...preset,
      { property: "opacity", timeUs: secondsToUs(10), value: 50, curve: "Linear" },
    ]);
    // The inverse restores the old keyframe; compare time-sorted,
    // because replace sorts keyframes by time.
    const sorted = (kfs: Clip["keyframes"]) =>
      [...kfs].sort((a, b) => a.timeUs - b.timeUs || a.property.localeCompare(b.property));
    expect(
      sorted(clipOf(replaced.invert().apply(applied2), "clip-v1-1").keyframes),
    ).toEqual(sorted(clipOf(withOld, "clip-v1-1").keyframes));
  });
});
