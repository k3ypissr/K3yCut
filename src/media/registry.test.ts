/**
 * Registry + import orchestration tests (Step 6).
 *
 * The registry is the session-only holder of imported source files:
 * availability is derived from whether a file is held, never from a
 * stored flag alone, so an asset from a saved `.k3y` (no file in this
 * session) reads as offline.
 */

import { describe, expect, it } from "vitest";
import { buildImportedAsset } from "./metadata";
import { importMediaFiles, relinkMediaFile } from "./import";
import {
  clearImportedFiles,
  getImportedFile,
  hasImportedFile,
  isAssetAvailable,
  isAssetOffline,
  registerImportedFile,
  revokeImportedFile,
} from "./registry";
import type { Asset } from "../project/types";

function sampleAsset(): Asset {
  return {
    id: "media-clip-01",
    sourcePath: "clip-01.mp4",
    sha256: null,
    mediaType: "video",
    durationUs: 12_000_000,
    width: 1920,
    height: 1080,
    proxyPath: null,
    waveformCacheKey: null,
    codec: null,
    fps: null,
    audioChannels: null,
    sampleRate: null,
    fileSizeBytes: null,
    offline: false,
    isSample: true,
  };
}

function importedAsset(id: string): Asset {
  return { ...sampleAsset(), id, sourcePath: "real.mp4", isSample: false };
}

describe("media registry", () => {
  it("register / has / get / revoke round-trips a file", () => {
    clearImportedFiles();
    const file = new File(["x"], "real.mp4", { type: "video/mp4" });
    expect(hasImportedFile("a1")).toBe(false);
    registerImportedFile("a1", file);
    expect(hasImportedFile("a1")).toBe(true);
    expect(getImportedFile("a1")).toBe(file);
    revokeImportedFile("a1");
    expect(hasImportedFile("a1")).toBe(false);
    expect(getImportedFile("a1")).toBeUndefined();
    clearImportedFiles();
  });

  it("clearImportedFiles drops every held file", () => {
    const file = new File(["x"], "real.mp4", { type: "video/mp4" });
    registerImportedFile("a1", file);
    registerImportedFile("a2", file);
    clearImportedFiles();
    expect(hasImportedFile("a1")).toBe(false);
    expect(hasImportedFile("a2")).toBe(false);
  });

  it("offline: samples never offline, imports offline without a held file", () => {
    clearImportedFiles();
    expect(isAssetOffline(sampleAsset())).toBe(false);
    expect(isAssetAvailable(sampleAsset())).toBe(true);

    const asset = importedAsset("a1");
    expect(isAssetOffline(asset)).toBe(true);
    expect(isAssetAvailable(asset)).toBe(false);

    registerImportedFile("a1", new File(["x"], "real.mp4", { type: "video/mp4" }));
    expect(isAssetOffline(asset)).toBe(false);
    expect(isAssetAvailable(asset)).toBe(true);
    clearImportedFiles();
  });

  it("an asset flagged offline stays offline even with a held file", () => {
    clearImportedFiles();
    const asset = { ...importedAsset("a1"), offline: true };
    registerImportedFile("a1", new File(["x"], "real.mp4", { type: "video/mp4" }));
    expect(isAssetOffline(asset)).toBe(true);
    clearImportedFiles();
  });
});

describe("importMediaFiles / relinkMediaFile", () => {
  it("imports a probed file and skips an unsupported one with a reason", async () => {
    clearImportedFiles();
    const good = new File(["x"], "clip.mp4", { type: "video/mp4" });
    const bad = new File(["x"], "notes.txt", { type: "text/plain" });
    const result = await importMediaFiles([good, bad], {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () =>
        ({
          preload: "",
          src: "",
          duration: 5,
          videoWidth: 1280,
          videoHeight: 720,
          addEventListener: (_type: string, cb: () => void) => cb(),
          removeEventListener: () => undefined,
        }) as unknown as HTMLVideoElement,
    });
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0]?.sourcePath).toBe("clip.mp4");
    expect(result.imported[0]?.durationUs).toBe(5_000_000);
    expect(result.imported[0]?.width).toBe(1280);
    expect(hasImportedFile(result.imported[0]?.id ?? "")).toBe(true);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.name).toBe("notes.txt");
    expect(result.skipped[0]?.reason).toMatch(/not a video, audio, or image/);
    clearImportedFiles();
  });

  it("relink returns a patch that clears offline and updates metadata", async () => {
    clearImportedFiles();
    const asset = { ...importedAsset("a1"), offline: true, durationUs: 1_000_000 };
    const file = new File(["x"], "relinked.mp4", { type: "video/mp4" });
    const { patch } = await relinkMediaFile(asset, file, {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () =>
        ({
          preload: "",
          src: "",
          duration: 8,
          videoWidth: 1920,
          videoHeight: 1080,
          addEventListener: (_type: string, cb: () => void) => cb(),
          removeEventListener: () => undefined,
        }) as unknown as HTMLVideoElement,
    });
    expect(patch.sourcePath).toBe("relinked.mp4");
    expect(patch.durationUs).toBe(8_000_000);
    expect(patch.width).toBe(1920);
    expect(patch.offline).toBe(false);
    expect(patch.isSample).toBe(false);
    expect(hasImportedFile("a1")).toBe(true);
    expect(buildImportedAsset(file, {
      mediaType: "video",
      durationUs: 8_000_000,
      width: 1920,
      height: 1080,
      codec: "H.264",
      fps: null,
      audioChannels: null,
      sampleRate: null,
    }).sourcePath).toBe("relinked.mp4");
    clearImportedFiles();
  });
});
