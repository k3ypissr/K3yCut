/**
 * Seed project (Step 4).
 *
 * The store starts with the same 6 mock clips and mock assets as Steps
 * 2–3, so the UI looks identical on first load — only now the clips
 * live in the real project model instead of local component state.
 * Mock assets mirror `src/mock/data.ts` (real media arrives in Step 6).
 */

import { secondsToUs } from "../timeline/time";
import { DEFAULT_TRANSFORM } from "./types";
import type { Clip, Project, Track } from "./types";

function mockClip(
  id: string,
  assetId: string | null,
  name: string,
  startSeconds: number,
  durationSeconds: number,
  seed: number,
): Clip {
  return {
    id,
    assetId,
    name,
    timelineStartUs: secondsToUs(startSeconds),
    timelineDurationUs: secondsToUs(durationSeconds),
    sourceInUs: 0,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed,
  };
}

export function buildEmptyProject(): Project {
  const emptyTracks: Track[] = [
    { id: "T1", kind: "Text", label: "T1", zIndex: 3, muted: false, locked: false, visible: true, clips: [] },
    { id: "V2", kind: "Video", label: "V2", zIndex: 2, muted: false, locked: false, visible: true, clips: [] },
    { id: "V1", kind: "Video", label: "V1", zIndex: 1, muted: false, locked: false, visible: true, clips: [] },
    { id: "A1", kind: "Audio", label: "A1", zIndex: 0, muted: false, locked: false, visible: true, clips: [] },
  ];
  return {
    id: `project-${Date.now().toString(36)}`,
    schemaVersion: 1,
    name: "Untitled Project",
    canvas: { width: 1920, height: 1080, fps: 30 },
    assets: [],
    tracks: emptyTracks,
  };
}

export function buildSeedProject(): Project {
  const tracks: Track[] = [
    {
      id: "T1",
      kind: "Text",
      label: "T1",
      zIndex: 3,
      muted: false,
      locked: false,
      visible: true,
      clips: [mockClip("clip-t1-1", "media-title-card", "Title card", 10.8, 13.2, 11)],
    },
    {
      id: "V2",
      kind: "Video",
      label: "V2",
      zIndex: 2,
      muted: false,
      locked: false,
      visible: true,
      clips: [mockClip("clip-v2-1", "media-clip-02", "Overlay / PiP", 20.4, 10.8, 22)],
    },
    {
      id: "V1",
      kind: "Video",
      label: "V1",
      zIndex: 1,
      muted: false,
      locked: false,
      visible: true,
      clips: [
        mockClip("clip-v1-1", "media-interview-a", "Interview A", 1.2, 15.6, 33),
        mockClip("clip-v1-2", "media-broll-city", "B-roll city", 18, 13.2, 44),
        mockClip("clip-v1-3", "media-drone-sunset", "Drone sunset", 32.4, 12, 55),
      ],
    },
    {
      id: "A1",
      kind: "Audio",
      label: "A1",
      zIndex: 0,
      muted: false,
      locked: false,
      visible: true,
      clips: [mockClip("clip-a1-1", "media-clip-01", "Voiceover", 1.2, 28.8, 66)],
    },
  ];
  return {
    id: "project-seed",
    schemaVersion: 1,
    name: "Untitled Project",
    canvas: { width: 1920, height: 1080, fps: 30 },
    assets: [
      { id: "media-clip-01", sourcePath: "clip-01.mp4", sha256: null, mediaType: "video", durationUs: secondsToUs(12), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
      { id: "media-clip-02", sourcePath: "clip-02.mp4", sha256: null, mediaType: "video", durationUs: secondsToUs(8), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
      { id: "media-broll-city", sourcePath: "b-roll-city.mp4", sha256: null, mediaType: "video", durationUs: secondsToUs(21), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
      { id: "media-interview-a", sourcePath: "interview-a.mp4", sha256: null, mediaType: "video", durationUs: secondsToUs(45), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
      { id: "media-drone-sunset", sourcePath: "drone-sunset.mp4", sha256: null, mediaType: "video", durationUs: secondsToUs(17), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
      { id: "media-title-card", sourcePath: "title-card.png", sha256: null, mediaType: "image", durationUs: secondsToUs(5), width: 1920, height: 1080, proxyPath: null, waveformCacheKey: null, codec: null, fps: null, audioChannels: null, sampleRate: null, fileSizeBytes: null, offline: false, isSample: true },
    ],
    tracks,
  };
}
