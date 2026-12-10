/**
 * Deterministic export frame sequencing (Step 9, web-only).
 *
 * The render loop walks these frame times in order — the same
 * evaluation the preview uses (`evaluateFrame`), at fixed frame
 * boundaries, so preview and export match frame for frame.
 * Times are integer microseconds (spec rule 1); frame times use
 * exact rational math (frame k = start + floor(k * 1e6 / fps)) so
 * 30 fps never drifts a frame over a long export.
 */

import { projectDurationUs } from "../project/types";
import type { Project } from "../project/types";
import { audioSegments } from "../playback/plan";

export type ExportRangeKind = "full" | "in-out";

export interface ExportRange {
  startUs: number;
  endUs: number;
}

/**
 * Resolve the range to export: the whole timeline, or the in/out
 * range when both points are set and valid. Returns null when the
 * in/out range is unusable (the pre-flight check reports it).
 */
export function resolveExportRange(
  project: Project,
  rangeKind: ExportRangeKind,
  inUs: number | null,
  outUs: number | null,
): ExportRange | null {
  const durationUs = projectDurationUs(project);
  if (rangeKind === "in-out") {
    if (inUs === null || outUs === null) return null;
    if (outUs <= inUs) return null;
    return { startUs: Math.max(0, inUs), endUs: Math.min(durationUs, outUs) };
  }
  return { startUs: 0, endUs: durationUs };
}

/** Frame time of frame index k at `fps`, relative to `startUs`. */
export function frameTimeUs(
  startUs: number,
  frameIndex: number,
  fps: number,
): number {
  return startUs + Math.floor((frameIndex * 1_000_000) / fps);
}

/** How many frames the range holds at `fps`. */
export function exportFrameCount(range: ExportRange, fps: number): number {
  if (range.endUs <= range.startUs || fps <= 0) return 0;
  return Math.floor(((range.endUs - range.startUs) * fps) / 1_000_000);
}

/**
 * Every frame time in the range, ascending, each strictly inside
 * [startUs, endUs). Empty when the range holds no frame.
 */
export function exportFrameTimes(range: ExportRange, fps: number): number[] {
  const count = exportFrameCount(range, fps);
  const times: number[] = [];
  for (let k = 0; k < count; k += 1) {
    times.push(frameTimeUs(range.startUs, k, fps));
  }
  return times;
}

/** True when the range overlaps at least one audible segment. */
export function rangeHasAudio(project: Project, range: ExportRange): boolean {
  return audioSegments(project, range.startUs, range.endUs).length > 0;
}

/** True when the range overlaps at least one video/text clip. */
export function rangeHasVideo(project: Project, range: ExportRange): boolean {
  for (const track of project.tracks) {
    if (track.kind !== "Video" && track.kind !== "Text") continue;
    for (const clip of track.clips) {
      const endUs = clip.timelineStartUs + clip.timelineDurationUs;
      if (clip.timelineStartUs < range.endUs && endUs > range.startUs)
        return true;
    }
  }
  return false;
}
