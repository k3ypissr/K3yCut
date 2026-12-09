/**
 * Drag-to-timeline placement tests (Step 7).
 *
 * `placeClipForDrop` is pure: given an asset, the drop track/time,
 * and the track list, it picks the track and the first free slot.
 * The drop-built clip then goes through the ordinary undoable
 * `addClipCommand` — tested here for the round-trip (drop → undo
 * removes the clip) because that is the Step 7 contract.
 */

import { describe, expect, it } from "vitest";
import { buildEmptyProject } from "../project/seed";
import { addClipCommand, deleteClipCommand } from "../project/commands";
import type { Asset } from "../project/types";
import {
  buildClipFromAsset,
  firstFreeSlotUs,
  placeClipForDrop,
  seedFromString,
} from "./dragdrop";
import type { DropTrack } from "./dragdrop";

function asset(partial: Partial<Asset> = {}): Asset {
  return {
    id: "asset-1",
    sourcePath: "clip.mp4",
    sha256: null,
    mediaType: "video",
    durationUs: 5_000_000,
    width: 1920,
    height: 1080,
    proxyPath: null,
    waveformCacheKey: null,
    codec: "H.264",
    fps: null,
    audioChannels: null,
    sampleRate: null,
    fileSizeBytes: null,
    offline: false,
    isSample: false,
    ...partial,
  };
}

function tracks(): DropTrack[] {
  return [
    { id: "T1", kind: "Text", locked: false, clips: [] },
    { id: "V2", kind: "Video", locked: false, clips: [] },
    {
      id: "V1",
      kind: "Video",
      locked: false,
      clips: [{ startUs: 1_000_000, durationUs: 4_000_000 }],
    },
    { id: "A1", kind: "Audio", locked: false, clips: [] },
  ];
}

describe("seedFromString", () => {
  it("is deterministic and differs per asset", () => {
    expect(seedFromString("asset-1")).toBe(seedFromString("asset-1"));
    expect(seedFromString("asset-1")).not.toBe(seedFromString("asset-2"));
  });
});

describe("buildClipFromAsset", () => {
  it("builds a video clip with the asset's full duration", () => {
    const clip = buildClipFromAsset(asset(), 2_000_000, "clip-drop-1");
    expect(clip.id).toBe("clip-drop-1");
    expect(clip.assetId).toBe("asset-1");
    expect(clip.name).toBe("clip.mp4");
    expect(clip.timelineStartUs).toBe(2_000_000);
    expect(clip.timelineDurationUs).toBe(5_000_000);
    expect(clip.sourceInUs).toBe(0);
    expect(clip.opacity).toBe(100);
  });

  it("images get the 5 s still duration", () => {
    const clip = buildClipFromAsset(
      asset({ mediaType: "image", durationUs: 5_000_000 }),
      0,
      "clip-drop-2",
    );
    expect(clip.timelineDurationUs).toBe(5_000_000);
  });

  it("never builds a sub-frame clip", () => {
    const clip = buildClipFromAsset(asset({ durationUs: 100 }), 0, "clip-drop-3");
    expect(clip.timelineDurationUs).toBeGreaterThanOrEqual(33_333);
  });
});

describe("firstFreeSlotUs", () => {
  it("returns the drop time when the slot is free", () => {
    expect(firstFreeSlotUs([], 2_000_000, 5_000_000)).toBe(2_000_000);
  });

  it("shifts past an overlapping clip", () => {
    const clips = [{ startUs: 1_000_000, durationUs: 4_000_000 }];
    expect(firstFreeSlotUs(clips, 2_000_000, 5_000_000)).toBe(5_000_000);
  });

  it("fits into a gap between clips", () => {
    const clips = [
      { startUs: 0, durationUs: 1_000_000 },
      { startUs: 6_000_000, durationUs: 1_000_000 },
    ];
    expect(firstFreeSlotUs(clips, 1_000_000, 4_000_000)).toBe(1_000_000);
    expect(firstFreeSlotUs(clips, 2_000_000, 5_000_000)).toBe(7_000_000);
  });

  it("never starts before 0", () => {
    expect(firstFreeSlotUs([], -500_000, 1_000_000)).toBe(0);
  });
});

describe("placeClipForDrop", () => {
  it("video dropped on V1 lands on V1 at the drop time", () => {
    const { placement } = placeClipForDrop(asset(), "V1", 10_000_000, tracks(), "c1");
    expect(placement?.trackId).toBe("V1");
    expect(placement?.clip.timelineStartUs).toBe(10_000_000);
  });

  it("video dropped inside an occupied slot shifts to the end of it", () => {
    const { placement } = placeClipForDrop(asset(), "V1", 2_000_000, tracks(), "c1");
    expect(placement?.trackId).toBe("V1");
    expect(placement?.clip.timelineStartUs).toBe(5_000_000);
  });

  it("video dropped on V2 lands on V2 (the dropped track wins)", () => {
    const { placement } = placeClipForDrop(asset(), "V2", 0, tracks(), "c1");
    expect(placement?.trackId).toBe("V2");
  });

  it("audio dropped on a video track falls back to A1", () => {
    const audio = asset({ mediaType: "audio", durationUs: 3_000_000 });
    const { placement } = placeClipForDrop(audio, "V1", 0, tracks(), "c1");
    expect(placement?.trackId).toBe("A1");
    expect(placement?.clip.timelineDurationUs).toBe(3_000_000);
  });

  it("a locked drop track falls back to the next unlocked track of the kind", () => {
    const locked = tracks().map((t) => (t.id === "V1" ? { ...t, locked: true } : t));
    const { placement } = placeClipForDrop(asset(), "V1", 0, locked, "c1");
    expect(placement?.trackId).toBe("V2");
  });

  it("returns a reason when every track of the kind is locked", () => {
    const locked = tracks().map((t) =>
      t.kind === "Video" ? { ...t, locked: true } : t,
    );
    const { placement, reason } = placeClipForDrop(asset(), "V1", 0, locked, "c1");
    expect(placement).toBeNull();
    expect(reason).toMatch(/No unlocked video track/);
  });

  it("media dropped on the text track falls back to a video track", () => {
    const { placement } = placeClipForDrop(asset(), "T1", 0, tracks(), "c1");
    expect(placement?.trackId).toBe("V2");
  });
});

describe("drop → undoable AddClip", () => {
  it("a dropped clip is added by one command and removed by its inverse", () => {
    const project = buildEmptyProject();
    const { placement } = placeClipForDrop(asset(), "V1", 0, tracks(), "clip-drop-9");
    expect(placement).not.toBeNull();
    if (placement === null) return;
    const command = addClipCommand(placement.trackId, placement.clip);
    const afterAdd = command.apply(project);
    expect(afterAdd.tracks.find((t) => t.id === "V1")?.clips).toHaveLength(1);
    const afterUndo = command.invert().apply(afterAdd);
    expect(afterUndo.tracks.find((t) => t.id === "V1")?.clips).toHaveLength(0);
    // The inverse is exactly DeleteClip for the dropped clip.
    expect(command.invert().kind).toBe("DeleteClip");
    expect(deleteClipCommand(placement.clip.id).apply(afterAdd)).toEqual(afterUndo);
  });
});
