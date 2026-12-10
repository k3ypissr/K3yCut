/**
 * Export pre-flight checks (Step 9, web-only).
 *
 * Pure checks over the project + the export options: the timeline
 * must not be empty, every real asset a clip references must have
 * its file available (sample clips render as generated frames, so
 * they never fail), and the range / preset must make sense. Errors
 * block the export; warnings are shown but do not block it.
 */

import { projectDurationUs } from "../project/types";
import type { Project } from "../project/types";
import type { ExportPreset, ExportQuality } from "./presets";
import { videoBitrateFor } from "./presets";
import { rangeHasAudio, rangeHasVideo, resolveExportRange } from "./renderLoop";
import type { ExportRangeKind } from "./renderLoop";

export interface PreflightIssue {
  level: "error" | "warning";
  message: string;
}

export interface PreflightInput {
  project: Project;
  preset: ExportPreset;
  rangeKind: ExportRangeKind;
  inUs: number | null;
  outUs: number | null;
  /** True when the asset's source file is held in this session. */
  hasFile: (assetId: string) => boolean;
  /** Quality level, for the estimated-file-size warning. */
  quality?: ExportQuality;
}

const LONG_EXPORT_US = 10 * 60 * 1_000_000;
/** Estimated file size (MB) above which the export warns about
 * memory — the finished file is assembled in memory (see
 * webcodecs.ts), so a huge file on a phone is a crash risk. */
export const LARGE_EXPORT_MB = 150;

/** Estimated output size in bytes: video bitrate × range seconds
 * (+ audio bitrate × seconds). Pure, so tests can drive it. */
export function estimateExportBytes(
  preset: ExportPreset,
  quality: ExportQuality,
  rangeSeconds: number,
): number {
  const bits =
    (videoBitrateFor(preset, quality) + preset.audioBitsPerSecond) *
    Math.max(0, rangeSeconds);
  return Math.round(bits / 8);
}

export function runPreflight(input: PreflightInput): PreflightIssue[] {
  const { project, preset, rangeKind, inUs, outUs, hasFile } = input;
  const issues: PreflightIssue[] = [];

  if (preset.kind === "gif") {
    issues.push({
      level: "error",
      message: "GIF export has no encoder yet — pick a video or audio preset.",
    });
    return issues;
  }

  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) {
    issues.push({
      level: "error",
      message: "Timeline is empty — add a clip before exporting.",
    });
    return issues;
  }

  const range = resolveExportRange(project, rangeKind, inUs, outUs);
  if (range === null) {
    issues.push({
      level: "error",
      message:
        rangeKind === "in-out"
          ? "In/out range is not set or is invalid — set both points (I / O) with Out after In, or export the full timeline."
          : "Export range could not be resolved.",
    });
    return issues;
  }

  // Every real asset a clip in range references must be available.
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const missing = new Set<string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const endUs = clip.timelineStartUs + clip.timelineDurationUs;
      if (clip.timelineStartUs >= range.endUs || endUs <= range.startUs)
        continue;
      if (clip.assetId === null) continue;
      const asset = assets.get(clip.assetId);
      if (asset === undefined) {
        missing.add(clip.name);
        continue;
      }
      // Sample clips have no file by design — they render as
      // deterministic generated frames.
      if (asset.isSample === true) continue;
      if (!hasFile(asset.id)) missing.add(asset.sourcePath);
    }
  }
  for (const name of [...missing].sort()) {
    issues.push({
      level: "error",
      message: `"${name}" is offline — relink it before exporting.`,
    });
  }

  if (preset.kind === "audio-only") {
    if (!rangeHasAudio(project, range)) {
      issues.push({
        level: "error",
        message:
          "Audio-only export needs at least one audible clip in the range.",
      });
    }
  } else if (!rangeHasVideo(project, range)) {
    issues.push({
      level: "warning",
      message:
        "No video clip in this range — the export will be black frames with audio only.",
    });
  }

  if (range.endUs - range.startUs > LONG_EXPORT_US) {
    issues.push({
      level: "warning",
      message:
        "Export is longer than 10 minutes — it renders in real time, so this will take a while. Consider the in/out range for a shorter export.",
    });
  }

  if (preset.kind === "video") {
    const estimatedMb =
      estimateExportBytes(
        preset,
        input.quality ?? "medium",
        (range.endUs - range.startUs) / 1_000_000,
      ) /
      (1024 * 1024);
    if (estimatedMb > LARGE_EXPORT_MB) {
      issues.push({
        level: "warning",
        message: `Estimated file ~${Math.round(estimatedMb)} MB — the export is assembled in memory, so on a phone this can run out of memory. The Draft 720p preset keeps it small.`,
      });
    }
  }

  return issues;
}
