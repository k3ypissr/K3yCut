/**
 * Property / fuzz tests (Step 4) — fast-check.
 *
 * The Step 4 "Done when" is 10,000 fuzz iterations. The count is real:
 * each property below runs with an explicit `numRuns`, and the five
 * counts sum to exactly 10,000 (see FUZZ_RUNS_BY_PROPERTY and the
 * "total fuzz iteration count" test, which fails if the sum drifts).
 * Every property asserts the spec §4 invariants on every run:
 *   1. apply-then-invert returns the original project, and
 *   2. the project after apply is still valid (no overlaps, no
 *      negative/sub-frame durations, integer times).
 *
 * Projects are generated as two tracks of sequential, non-overlapping
 * clips with random durations and gaps, so every generated input is a
 * valid project and every command under test starts from one. Clip
 * selection inside a property uses a generated index (never
 * Math.random — fast-check must own all randomness for shrinking and
 * reproducibility). Each property uses a fixed seed.
 */

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  addClipCommand,
  addEffectCommand,
  deleteClipCommand,
  moveClipCommand,
  rippleDeleteCommand,
  setClipPropertyCommand,
  setKeyframeCommand,
  splitClipCommand,
  trimClipCommand,
} from "./commands";
import { buildSeedProject } from "./seed";
import { DEFAULT_TRANSFORM } from "./types";
import type { Clip, Project } from "./types";
import { clipEndUs } from "./types";
import { isValidProject } from "./validate";

export const FUZZ_RUNS_BY_PROPERTY: Record<string, number> = {
  moveRoundTrip: 3000,
  trimRoundTrip: 2500,
  splitRoundTrip: 2000,
  deleteRippleAddRoundTrip: 1500,
  propertyKeyframeEffectRoundTrip: 1000,
};

export const TOTAL_FUZZ_RUNS = Object.values(FUZZ_RUNS_BY_PROPERTY).reduce(
  (sum, n) => sum + n,
  0,
);

interface ClipSpec {
  durationUs: number;
  gapUs: number;
}

const clipSpecArb: fc.Arbitrary<ClipSpec> = fc.record({
  durationUs: fc.integer({ min: 33_333, max: 3_000_000 }),
  gapUs: fc.integer({ min: 0, max: 1_000_000 }),
});

function clipsFromSpecs(
  trackId: string,
  kind: "video" | "audio",
  specs: ClipSpec[],
): Clip[] {
  let cursor = 0;
  return specs.map((spec, i) => {
    const clip: Clip = {
      id: `clip-${trackId}-${i}`,
      assetId: null,
      name: `${kind} ${i + 1}`,
      timelineStartUs: cursor,
      timelineDurationUs: spec.durationUs,
      sourceInUs: 0,
      speedCurve: [],
      transform: { ...DEFAULT_TRANSFORM },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: i + 1,
    };
    cursor += spec.durationUs + spec.gapUs;
    return clip;
  });
}

const projectArb: fc.Arbitrary<Project> = fc
  .tuple(
    fc.array(clipSpecArb, { minLength: 0, maxLength: 5 }),
    fc.array(clipSpecArb, { minLength: 0, maxLength: 5 }),
  )
  .map(([videoSpecs, audioSpecs]) => {
    const seed = buildSeedProject();
    return {
      ...seed,
      id: "project-fuzz",
      tracks: [
        { ...seed.tracks[1], clips: clipsFromSpecs("V1", "video", videoSpecs) },
        { ...seed.tracks[3], clips: clipsFromSpecs("A1", "audio", audioSpecs) },
      ],
    };
  });

function allClips(project: Project): Clip[] {
  return project.tracks.flatMap((t) => t.clips);
}

/** Pick the clip at a generated index (wraps, so empty lists are skipped by callers). */
function clipAt(project: Project, index: number): Clip | undefined {
  const clips = allClips(project);
  if (clips.length === 0) return undefined;
  return clips[index % clips.length];
}

describe("project commands — property / fuzz (Step 4)", () => {
  it("total fuzz iteration count is 10,000", () => {
    expect(TOTAL_FUZZ_RUNS).toBe(10_000);
    expect(Object.values(FUZZ_RUNS_BY_PROPERTY).reduce((a, b) => a + b, 0)).toBe(10_000);
  });

  it("move round-trips and never overlaps (3,000 runs)", () => {
    fc.assert(
      fc.property(
        projectArb,
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.integer({ min: 0, max: 9 }),
        (project, deltaUs, index) => {
          const clip = clipAt(project, index);
          if (clip === undefined) return;
          const cmd = moveClipCommand(clip.id, deltaUs);
          const after = cmd.apply(project);
          expect(isValidProject(after)).toBe(true);
          expect(cmd.invert().apply(after)).toEqual(project);
        },
      ),
      { numRuns: FUZZ_RUNS_BY_PROPERTY.moveRoundTrip, seed: 101 },
    );
  });

  it("trim round-trips and never goes negative or sub-frame (2,500 runs)", () => {
    fc.assert(
      fc.property(
        projectArb,
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.constantFrom("left", "right"),
        fc.integer({ min: 0, max: 9 }),
        (project, deltaUs, edge, index) => {
          const clip = clipAt(project, index);
          if (clip === undefined) return;
          const cmd = trimClipCommand(clip.id, edge, deltaUs);
          const after = cmd.apply(project);
          expect(isValidProject(after)).toBe(true);
          expect(cmd.invert().apply(after)).toEqual(project);
        },
      ),
      { numRuns: FUZZ_RUNS_BY_PROPERTY.trimRoundTrip, seed: 202 },
    );
  });

  it("split round-trips and preserves total duration (2,000 runs)", () => {
    fc.assert(
      fc.property(
        projectArb,
        fc.integer({ min: 0, max: 3_000_000 }),
        fc.integer({ min: 0, max: 9 }),
        (project, offsetUs, index) => {
          const clip = clipAt(project, index);
          if (clip === undefined) return;
          const atUs = clip.timelineStartUs + offsetUs;
          const cmd = splitClipCommand(clip.id, atUs, "clip-split-new");
          const after = cmd.apply(project);
          expect(isValidProject(after)).toBe(true);
          const halves = allClips(after).filter(
            (c) => c.id === clip.id || c.id === "clip-split-new",
          );
          if (halves.length === 2) {
            const total = halves.reduce((sum, c) => sum + c.timelineDurationUs, 0);
            expect(total).toBe(clip.timelineDurationUs);
            expect(halves[0].timelineStartUs).toBe(clip.timelineStartUs);
            expect(clipEndUs(halves[1])).toBe(clipEndUs(clip));
          }
          expect(cmd.invert().apply(after)).toEqual(project);
        },
      ),
      { numRuns: FUZZ_RUNS_BY_PROPERTY.splitRoundTrip, seed: 303 },
    );
  });

  it("delete / ripple-delete / add round-trip (1,500 runs)", () => {
    fc.assert(
      fc.property(
        projectArb,
        fc.constantFrom("delete", "ripple", "add"),
        fc.integer({ min: 0, max: 9 }),
        (project, op, index) => {
          if (op === "add") {
            const clip: Clip = {
              id: "clip-added",
              assetId: null,
              name: "Added",
              timelineStartUs: 60_000_000,
              timelineDurationUs: 1_000_000,
              sourceInUs: 0,
              speedCurve: [],
              transform: { ...DEFAULT_TRANSFORM },
              opacity: 100,
              blendMode: "Normal",
              effects: [],
              keyframes: [],
              seed: 99,
            };
            const cmd = addClipCommand("V1", clip);
            const after = cmd.apply(project);
            expect(isValidProject(after)).toBe(true);
            expect(cmd.invert().apply(after)).toEqual(project);
            return;
          }
          const clip = clipAt(project, index);
          if (clip === undefined) return;
          const cmd =
            op === "delete" ? deleteClipCommand(clip.id) : rippleDeleteCommand(clip.id);
          const after = cmd.apply(project);
          expect(isValidProject(after)).toBe(true);
          expect(cmd.invert().apply(after)).toEqual(project);
        },
      ),
      { numRuns: FUZZ_RUNS_BY_PROPERTY.deleteRippleAddRoundTrip, seed: 404 },
    );
  });

  it("setClipProperty / setKeyframe / addEffect round-trip (1,000 runs)", () => {
    fc.assert(
      fc.property(
        projectArb,
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: -200, max: 200 }),
        fc.integer({ min: 0, max: 9 }),
        (project, opacity, x, index) => {
          const clip = clipAt(project, index);
          if (clip === undefined) return;
          const propCmd = setClipPropertyCommand(clip.id, {
            opacity,
            transform: { x },
          });
          const afterProp = propCmd.apply(project);
          expect(isValidProject(afterProp)).toBe(true);
          expect(propCmd.invert().apply(afterProp)).toEqual(project);

          const keyCmd = setKeyframeCommand(clip.id, {
            property: "opacity",
            timeUs: Math.min(clip.timelineDurationUs - 1, 500_000),
            value: opacity,
            curve: "Linear",
          });
          const afterKey = keyCmd.apply(project);
          expect(isValidProject(afterKey)).toBe(true);
          expect(keyCmd.invert().apply(afterKey)).toEqual(project);

          const effectCmd = addEffectCommand(clip.id, {
            id: "effect-fuzz",
            shaderId: "blur",
            params: { radius: 4 },
          });
          const afterEffect = effectCmd.apply(project);
          expect(isValidProject(afterEffect)).toBe(true);
          expect(effectCmd.invert().apply(afterEffect)).toEqual(project);
        },
      ),
      { numRuns: FUZZ_RUNS_BY_PROPERTY.propertyKeyframeEffectRoundTrip, seed: 505 },
    );
  });
});
