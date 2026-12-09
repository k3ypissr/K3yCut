/**
 * Drag asset → timeline (Step 7).
 *
 * Pure placement for dropping a Project panel asset onto a timeline
 * track: builds the `Clip` for the asset and finds the first free
 * slot at or after the drop time on a suitable track. The caller
 * (Timeline.tsx) dispatches the result as one undoable
 * `addClipCommand` — the drop itself is one undo step, and Ctrl+Z
 * removes the dropped clip.
 *
 * Placement rules:
 * - Video / image assets go on a Video track, audio on an Audio
 *   track. Dropping on the wrong kind falls back to the first
 *   unlocked track of the right kind (V1 for video, A1 for audio);
 *   dropping on a locked track of the right kind does the same.
 * - The clip starts at the drop time, or at the end of the clip it
 *   would overlap — it never overlaps and never starts before 0.
 * - Duration is the asset's full duration (images: the 5 s still
 *   default from `metadata.ts`), never below one frame.
 * - Text tracks (T1) never take media drops; there is no suitable
 *   track at all only when every track of the right kind is locked.
 */

import { MIN_CLIP_DURATION_US } from "../project/types";
import { DEFAULT_TRANSFORM } from "../project/types";
import type { Asset, Clip, TrackKind } from "../project/types";
import { IMAGE_DEFAULT_DURATION_US } from "./metadata";

/** The drag payload type for dragging an asset onto the timeline. */
export const ASSET_DRAG_TYPE = "application/x-k3ycut-asset";

/**
 * Start an asset drag (sets the asset id as the drop payload).
 * The timeline canvas reads `ASSET_DRAG_TYPE` on drop.
 */
export function startAssetDrag(
  event: React.DragEvent<HTMLElement>,
  asset: Asset,
): void {
  event.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id);
  event.dataTransfer.setData("text/plain", asset.sourcePath);
  event.dataTransfer.effectAllowed = "copy";
}

export interface DropTrack {
  id: string;
  kind: TrackKind;
  locked: boolean;
  clips: Array<{ startUs: number; durationUs: number }>;
}

export interface DropPlacement {
  clip: Clip;
  trackId: string;
}

/** Deterministic seed from a string (stable pseudo filmstrip for the asset's clips). */
export function seedFromString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash % 1_000_000);
}

/** Build the clip for an asset at a start time (no placement logic). */
export function buildClipFromAsset(
  asset: Asset,
  startUs: number,
  clipId: string,
): Clip {
  const durationUs =
    asset.mediaType === "image"
      ? IMAGE_DEFAULT_DURATION_US
      : Math.max(MIN_CLIP_DURATION_US, asset.durationUs);
  return {
    id: clipId,
    assetId: asset.id,
    name: asset.sourcePath,
    timelineStartUs: Math.max(0, startUs),
    timelineDurationUs: durationUs,
    sourceInUs: 0,
    speedCurve: [],
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    effects: [],
    keyframes: [],
    seed: seedFromString(asset.id),
  };
}

function wantedKind(asset: Asset): "Video" | "Audio" {
  return asset.mediaType === "audio" ? "Audio" : "Video";
}

/** First free slot at or after `fromUs` on a track (never overlaps). */
export function firstFreeSlotUs(
  clips: Array<{ startUs: number; durationUs: number }>,
  fromUs: number,
  durationUs: number,
): number {
  let cursor = Math.max(0, fromUs);
  const sorted = [...clips].sort((a, b) => a.startUs - b.startUs);
  for (const clip of sorted) {
    const clipEnd = clip.startUs + clip.durationUs;
    if (clipEnd <= cursor) continue;
    if (clip.startUs >= cursor + durationUs) break;
    cursor = clipEnd;
  }
  return cursor;
}

export function placeClipForDrop(
  asset: Asset,
  dropTrackId: string,
  dropTimeUs: number,
  tracks: DropTrack[],
  clipId: string,
): { placement: DropPlacement | null; reason?: string } {
  const kind = wantedKind(asset);
  const durationUs =
    asset.mediaType === "image"
      ? IMAGE_DEFAULT_DURATION_US
      : Math.max(MIN_CLIP_DURATION_US, asset.durationUs);

  // Prefer the dropped track when it is the right kind and unlocked;
  // otherwise the first unlocked track of the right kind (V1 first
  // for video — the track list is already in z-order).
  const dropTrack = tracks.find((t) => t.id === dropTrackId);
  let target: DropTrack | undefined;
  if (
    dropTrack !== undefined &&
    dropTrack.kind === kind &&
    !dropTrack.locked
  ) {
    target = dropTrack;
  } else {
    target = tracks.find((t) => t.kind === kind && !t.locked);
  }
  if (target === undefined) {
    return {
      placement: null,
      reason:
        kind === "Audio"
          ? "No unlocked audio track to drop onto"
          : "No unlocked video track to drop onto",
    };
  }
  const startUs = firstFreeSlotUs(target.clips, dropTimeUs, durationUs);
  return {
    placement: {
      clip: buildClipFromAsset(asset, startUs, clipId),
      trackId: target.id,
    },
  };
}
