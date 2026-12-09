/**
 * Invariants (spec §4) + validation.
 *
 * - No overlapping clips on one track.
 * - No negative (or sub-frame) durations; all times are integers.
 * - No clip starts before 0.
 * - Split preserves total duration (checked by the split command test,
 *   not by this validator — a split is two clips, so the validator
 *   cannot tell a split pair from any other two clips).
 *
 * `validateProject` returns a list of human-readable violations; an
 * empty list means the project satisfies every invariant the validator
 * can check structurally. Commands are written so they can never
 * produce a violation (move/trim clamp to neighbours); the tests assert
 * `validateProject` stays empty after every command and every fuzz run.
 */

import {
  MIN_CLIP_DURATION_US,
  clipEndUs,
} from "./types";
import type { Clip, Project } from "./types";

function isIntegerUs(value: number): boolean {
  return Number.isInteger(value);
}

export function validateClip(clip: Clip, trackId: string): string[] {
  const problems: string[] = [];
  if (!isIntegerUs(clip.timelineStartUs)) {
    problems.push(`clip ${clip.id} on ${trackId}: start is not an integer`);
  }
  if (!isIntegerUs(clip.timelineDurationUs)) {
    problems.push(`clip ${clip.id} on ${trackId}: duration is not an integer`);
  }
  if (!isIntegerUs(clip.sourceInUs)) {
    problems.push(`clip ${clip.id} on ${trackId}: sourceIn is not an integer`);
  }
  if (clip.timelineStartUs < 0) {
    problems.push(`clip ${clip.id} on ${trackId}: starts before 0`);
  }
  if (clip.timelineDurationUs < MIN_CLIP_DURATION_US) {
    problems.push(
      `clip ${clip.id} on ${trackId}: duration ${clip.timelineDurationUs}µs is below one frame`,
    );
  }
  if (clip.opacity < 0 || clip.opacity > 100) {
    problems.push(`clip ${clip.id} on ${trackId}: opacity ${clip.opacity} out of range`);
  }
  if (clip.transform.scale < 1) {
    problems.push(`clip ${clip.id} on ${trackId}: scale below 1%`);
  }
  for (const keyframe of clip.keyframes) {
    if (!isIntegerUs(keyframe.timeUs) || keyframe.timeUs < 0) {
      problems.push(`clip ${clip.id} on ${trackId}: keyframe has a bad time`);
    }
  }
  return problems;
}

export function validateProject(project: Project): string[] {
  const problems: string[] = [];
  if (project.schemaVersion !== 1) {
    problems.push(`unknown schemaVersion ${project.schemaVersion}`);
  }
  const clipIds = new Set<string>();
  for (const track of project.tracks) {
    const sorted = [...track.clips].sort(
      (a, b) => a.timelineStartUs - b.timelineStartUs,
    );
    for (const clip of track.clips) {
      if (clipIds.has(clip.id)) {
        problems.push(`duplicate clip id ${clip.id}`);
      }
      clipIds.add(clip.id);
      problems.push(...validateClip(clip, track.id));
    }
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const current = sorted[i];
      if (current.timelineStartUs < clipEndUs(prev)) {
        problems.push(
          `overlap on ${track.id}: ${current.id} starts at ${current.timelineStartUs}µs ` +
            `before ${prev.id} ends at ${clipEndUs(prev)}µs`,
        );
      }
    }
  }
  return problems;
}

/** True when the project satisfies every structural invariant. */
export function isValidProject(project: Project): boolean {
  return validateProject(project).length === 0;
}
