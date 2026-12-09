/**
 * Track flags — unit tests (audit fix).
 *
 * Solo/mute audibility and the visibility set are pure helpers; the
 * store itself is a thin Zustand wrapper around them.
 */
import { describe, expect, it } from "vitest";
import { buildSeedProject } from "../project/seed";
import {
  hiddenTrackIds,
  isTrackAudible,
  useTrackFlagsStore,
} from "./trackFlags";

describe("isTrackAudible", () => {
  it("is audible by default", () => {
    const project = buildSeedProject();
    expect(isTrackAudible(project, "V1", {})).toBe(true);
    expect(isTrackAudible(project, "A1", {})).toBe(true);
  });

  it("a muted track is silent", () => {
    const project = buildSeedProject();
    expect(
      isTrackAudible(project, "A1", { A1: { visible: true, locked: false, muted: true, solo: false } }),
    ).toBe(false);
    expect(
      isTrackAudible(project, "V1", { A1: { visible: true, locked: false, muted: true, solo: false } }),
    ).toBe(true);
  });

  it("a muted VIDEO track is silent too (its audio stream is gated)", () => {
    const project = buildSeedProject();
    const flags = {
      V1: { visible: true, locked: false, muted: true, solo: false },
    };
    expect(isTrackAudible(project, "V1", flags)).toBe(false);
    expect(isTrackAudible(project, "A1", flags)).toBe(true);
  });

  it("when any track is soloed, only soloed tracks are audible", () => {
    const project = buildSeedProject();
    const flags = {
      V1: { visible: true, locked: false, muted: false, solo: true },
      A1: { visible: true, locked: false, muted: false, solo: false },
    };
    expect(isTrackAudible(project, "V1", flags)).toBe(true);
    expect(isTrackAudible(project, "A1", flags)).toBe(false);
  });
});

describe("hiddenTrackIds", () => {
  it("returns only tracks whose eye is off", () => {
    const project = buildSeedProject();
    const flags = {
      V2: { visible: false, locked: false, muted: false, solo: false },
    };
    expect([...hiddenTrackIds(project, flags)]).toEqual(["V2"]);
  });
});

describe("useTrackFlagsStore", () => {
  it("toggles a flag and keeps the others", () => {
    const store = useTrackFlagsStore.getState();
    store.ensureTracks(["V1", "A1"]);
    store.toggleFlag("A1", "muted");
    expect(useTrackFlagsStore.getState().getFlags("A1").muted).toBe(true);
    expect(useTrackFlagsStore.getState().getFlags("V1").muted).toBe(false);
    store.toggleFlag("A1", "muted");
    expect(useTrackFlagsStore.getState().getFlags("A1").muted).toBe(false);
  });
});
