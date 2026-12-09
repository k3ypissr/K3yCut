/**
 * Mock data for Step 2 only.
 *
 * Every item here is static, hand-written placeholder content so the
 * editor shell reads as a real editor. Nothing is imported, probed, or
 * played back — real media arrives in Step 6, real playback in Step 8.
 * All types are explicit; no `any`.
 */

export type MockMediaKind = "video" | "image";

export interface MockMediaItem {
  id: string;
  name: string;
  kind: MockMediaKind;
  /** Display duration, e.g. "00:12". */
  durationLabel: string;
  /** Duration in whole seconds (display only). */
  durationSeconds: number;
  /** CSS gradient used as the generated thumbnail. */
  gradient: string;
}

export const MOCK_MEDIA: MockMediaItem[] = [
  {
    id: "media-clip-01",
    name: "clip-01.mp4",
    kind: "video",
    durationLabel: "00:12",
    durationSeconds: 12,
    gradient: "linear-gradient(135deg, #1d4ed8 0%, #00d4ff 100%)",
  },
  {
    id: "media-clip-02",
    name: "clip-02.mp4",
    kind: "video",
    durationLabel: "00:08",
    durationSeconds: 8,
    gradient: "linear-gradient(135deg, #7c3aed 0%, #ff4d5e 100%)",
  },
  {
    id: "media-broll-city",
    name: "b-roll-city.mp4",
    kind: "video",
    durationLabel: "00:21",
    durationSeconds: 21,
    gradient: "linear-gradient(135deg, #0f766e 0%, #2dd4a0 100%)",
  },
  {
    id: "media-interview-a",
    name: "interview-a.mp4",
    kind: "video",
    durationLabel: "00:45",
    durationSeconds: 45,
    gradient: "linear-gradient(135deg, #b45309 0%, #ffb020 100%)",
  },
  {
    id: "media-drone-sunset",
    name: "drone-sunset.mp4",
    kind: "video",
    durationLabel: "00:17",
    durationSeconds: 17,
    gradient: "linear-gradient(135deg, #be185d 0%, #f59e0b 100%)",
  },
  {
    id: "media-title-card",
    name: "title-card.png",
    kind: "image",
    durationLabel: "00:05",
    durationSeconds: 5,
    gradient: "linear-gradient(135deg, #334155 0%, #94a3b8 100%)",
  },
];

export type MockTrackKind = "video" | "audio" | "text";

export interface MockTrack {
  id: string;
  label: string;
  kind: MockTrackKind;
}

/** Track order matches spec §3: text on top, then video, then audio. */
export const MOCK_TRACKS: MockTrack[] = [
  { id: "T1", label: "T1", kind: "text" },
  { id: "V2", label: "V2", kind: "video" },
  { id: "V1", label: "V1", kind: "video" },
  { id: "A1", label: "A1", kind: "audio" },
];
