/**
 * Adapter between the project model and the Step 3 canvas timeline.
 *
 * The canvas still draws `TimelineClip`s (`src/timeline/model.ts`);
 * this adapter derives them from the store's project so the timeline
 * renders the real model. Every project track is drawn (unlimited
 * tracks — the old four-track filter is gone); Effect tracks draw
 * as video-kind lanes until the canvas learns to draw them.
 */

import type { TimelineClip, TimelineTrack, TimelineTrackKind } from "../timeline/model";
import type { Project, TrackKind } from "./types";

function trackKindToTimelineKind(kind: TrackKind): TimelineTrackKind {
  switch (kind) {
    case "Audio":
      return "audio";
    case "Text":
      return "text";
    case "Video":
    case "Effect":
    default:
      return "video";
  }
}

/** Display order: text tracks on top, then video, then audio. */
const KIND_RANK: Record<TrackKind, number> = {
  Text: 0,
  Video: 1,
  Audio: 2,
  Effect: 3,
};

/** All project tracks, as canvas timeline tracks, in display order. */
export function projectToTimelineTracks(project: Project): TimelineTrack[] {
  return [...project.tracks]
    .sort(
      (a, b) =>
        KIND_RANK[a.kind] - KIND_RANK[b.kind] || b.zIndex - a.zIndex,
    )
    .map((track) => ({
      id: track.id,
      label: track.label,
      kind: trackKindToTimelineKind(track.kind),
      heightPx: track.kind === "Text" ? 36 : 48,
    }));
}

/** All clips of the project, as canvas timeline clips, sorted by track. */
export function projectToTimelineClips(project: Project): TimelineClip[] {
  const clips: TimelineClip[] = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      clips.push({
        id: clip.id,
        trackId: track.id,
        name: clip.name,
        kind: trackKindToTimelineKind(track.kind),
        startUs: clip.timelineStartUs,
        durationUs: clip.timelineDurationUs,
        sourceInUs: clip.sourceInUs,
        seed: clip.seed,
        assetId: clip.assetId,
        keyframes: clip.keyframes.map((k) => ({ property: k.property, timeUs: k.timeUs })),
      });
    }
  }
  return clips;
}
