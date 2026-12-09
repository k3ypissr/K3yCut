/**
 * Asset commands (Step 6): importing and relinking are undoable
 * commands like every other mutation (spec §8). Also covers the
 * `.k3y` validation of the new optional Step 6 asset fields, and
 * that Step 5 files without those fields still parse.
 */

import { describe, expect, it } from "vitest";
import {
  addAssetsCommand,
  removeAssetsCommand,
  updateAssetCommand,
} from "./commands";
import { parseProjectFile, serializeProject } from "./file";
import { buildSeedProject } from "./seed";
import type { Asset, Project } from "./types";
import { isValidProject, validateProject } from "./validate";

function importedAsset(id: string, sourcePath: string): Asset {
  return {
    id,
    sourcePath,
    sha256: null,
    mediaType: "video",
    durationUs: 5_000_000,
    width: 1280,
    height: 720,
    proxyPath: null,
    waveformCacheKey: null,
    codec: "H.264",
    fps: null,
    audioChannels: null,
    sampleRate: null,
    fileSizeBytes: 12_345,
    offline: false,
    isSample: false,
  };
}

describe("asset commands (Step 6)", () => {
  it("addAssets adds a batch; its inverse removes exactly those assets", () => {
    const project = buildSeedProject();
    const assets = [importedAsset("asset-a", "a.mp4"), importedAsset("asset-b", "b.mp4")];
    const command = addAssetsCommand(assets);
    const next = command.apply(project);
    expect(next.assets).toHaveLength(8);
    expect(next.assets.map((a) => a.id)).toContain("asset-a");
    expect(next.assets.map((a) => a.id)).toContain("asset-b");
    expect(validateProject(next)).toEqual([]);
    expect(isValidProject(next)).toBe(true);

    const restored = command.invert().apply(next);
    expect(restored).toEqual(project);
  });

  it("addAssets is a no-op for ids already in the project", () => {
    const project = buildSeedProject();
    const duplicate = importedAsset("media-clip-01", "clip-01.mp4");
    expect(addAssetsCommand([duplicate]).apply(project)).toBe(project);
  });

  it("removeAssets restores via its inverse", () => {
    const project = buildSeedProject();
    const command = removeAssetsCommand(["media-clip-01"]);
    const next = command.apply(project);
    expect(next.assets).toHaveLength(5);
    expect(next.assets.map((a) => a.id)).not.toContain("media-clip-01");
    expect(command.invert().apply(next)).toEqual(project);
  });

  it("updateAsset (relink) replaces metadata; its inverse restores it", () => {
    const project = buildSeedProject();
    const before = project.assets.find((a) => a.id === "media-clip-01");
    const command = updateAssetCommand("media-clip-01", {
      sourcePath: "relinked.mp4",
      durationUs: 8_000_000,
      width: 1920,
      height: 1080,
      codec: "H.264",
      fileSizeBytes: 99_000,
      offline: false,
      isSample: false,
    });
    const next = command.apply(project);
    const updated = next.assets.find((a) => a.id === "media-clip-01");
    expect(updated?.sourcePath).toBe("relinked.mp4");
    expect(updated?.durationUs).toBe(8_000_000);
    expect(updated?.codec).toBe("H.264");
    expect(updated?.isSample).toBe(false);
    expect(updated).not.toEqual(before);

    const restored = command.invert().apply(next);
    expect(restored).toEqual(project);
  });

  it("updateAsset is a no-op for an unknown asset or an empty patch", () => {
    const project = buildSeedProject();
    expect(updateAssetCommand("missing", { offline: true }).apply(project)).toBe(project);
    expect(updateAssetCommand("media-clip-01", {}).apply(project)).toBe(project);
  });

  it("import + relink keep the project valid and serialisable", () => {
    const project = buildSeedProject();
    const withImport = addAssetsCommand([importedAsset("asset-a", "a.mp4")]).apply(project);
    const relinked = updateAssetCommand("asset-a", {
      sourcePath: "a-v2.mp4",
      durationUs: 6_000_000,
    }).apply(withImport);
    expect(validateProject(relinked)).toEqual([]);
    const parsed = parseProjectFile(serializeProject(relinked));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.assets.find((a) => a.id === "asset-a")?.sourcePath).toBe(
        "a-v2.mp4",
      );
    }
  });
});

describe(".k3y validation of Step 6 asset fields", () => {
  function projectWithAsset(asset: Record<string, unknown>): Project {
    const project = buildSeedProject();
    const data = JSON.parse(serializeProject(project)) as Record<string, unknown>;
    data.assets = [asset];
    const parsed = parseProjectFile(JSON.stringify(data));
    if (!parsed.ok) throw new Error(`expected parse to succeed: ${parsed.error}`);
    return parsed.project;
  }

  it("a Step 6 asset with all new fields parses", () => {
    const project = projectWithAsset({
      id: "asset-a",
      sourcePath: "a.mp4",
      sha256: null,
      mediaType: "video",
      durationUs: 5_000_000,
      width: 1280,
      height: 720,
      proxyPath: null,
      waveformCacheKey: null,
      codec: "H.264",
      fps: 30,
      audioChannels: 2,
      sampleRate: 48000,
      fileSizeBytes: 12_345,
      offline: false,
      isSample: false,
    });
    expect(project.assets[0]?.codec).toBe("H.264");
    expect(project.assets[0]?.sampleRate).toBe(48000);
  });

  it("a Step 5 asset without the new fields still parses", () => {
    const project = projectWithAsset({
      id: "asset-old",
      sourcePath: "old.mp4",
      sha256: null,
      mediaType: "video",
      durationUs: 5_000_000,
      width: 1280,
      height: 720,
      proxyPath: null,
      waveformCacheKey: null,
    });
    expect(project.assets[0]?.id).toBe("asset-old");
    expect(project.assets[0]?.codec).toBeUndefined();
  });

  it("a bad Step 6 field is rejected", () => {
    const project = buildSeedProject();
    const data = JSON.parse(serializeProject(project)) as Record<string, unknown>;
    const assets = data.assets as Array<Record<string, unknown>>;
    if (assets[0] !== undefined) assets[0].codec = 42;
    const parsed = parseProjectFile(JSON.stringify(data));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(/bad codec/);
  });
});
