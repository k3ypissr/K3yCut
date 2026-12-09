/**
 * Unlimited timeline tracks (workspaces fix): a new track takes the
 * next label for its kind and sits above the existing tracks of that
 * kind (higher zIndex within the kind).
 */
import { describe, expect, it } from "vitest";
import { buildSeedProject } from "./seed";
import { createTrackForKind, nextTrackLabel } from "./tracks";

describe("unlimited tracks", () => {
  it("next label follows the seed tracks (V3 / A2 / T2)", () => {
    const project = buildSeedProject();
    expect(nextTrackLabel(project, "Video")).toBe("V3");
    expect(nextTrackLabel(project, "Audio")).toBe("A2");
    expect(nextTrackLabel(project, "Text")).toBe("T2");
  });

  it("a new video track sits above V2 (higher zIndex) with the next label", () => {
    const project = buildSeedProject();
    const track = createTrackForKind(project, "Video");
    expect(track.label).toBe("V3");
    expect(track.kind).toBe("Video");
    expect(track.clips).toEqual([]);
    const v2 = project.tracks.find((t) => t.id === "V2")!;
    expect(track.zIndex).toBeGreaterThan(v2.zIndex);
    expect(track.id).not.toBe("V1");
    expect(track.id).not.toBe("V2");
  });

  it("successive new tracks keep climbing (V3 then V4)", () => {
    const project = buildSeedProject();
    const first = createTrackForKind(project, "Video");
    const grown = { ...project, tracks: [...project.tracks, first] };
    const second = createTrackForKind(grown, "Video");
    expect(second.label).toBe("V4");
    expect(second.zIndex).toBeGreaterThan(first.zIndex);
  });

  it("an audio track climbs above A1", () => {
    const project = buildSeedProject();
    const track = createTrackForKind(project, "Audio");
    expect(track.label).toBe("A2");
    const a1 = project.tracks.find((t) => t.id === "A1")!;
    expect(track.zIndex).toBeGreaterThan(a1.zIndex);
  });
});
