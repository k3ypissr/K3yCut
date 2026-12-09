/**
 * IndexedDB media cache tests (Step 7).
 *
 * The memory backend is the test double for the real IndexedDB
 * backend: the round-trip semantics (store → read back identical
 * bytes/peaks/frames, delete removes everything, list enumerates)
 * are identical by construction, and the real backend is exercised
 * end to end in Playwright (`scripts/verify-step7.mjs` — import →
 * reload → still online), where a real IndexedDB exists.
 */

import { describe, expect, it, beforeEach } from "vitest";
import {
  createMemoryBackend,
  mediaCache,
  setMediaCacheBackend,
} from "./cache";
import type { MediaCacheBackend } from "./cache";

function blob(text: string): Blob {
  return new Blob([text], { type: "image/jpeg" });
}

describe("media cache (memory backend)", () => {
  let backend: MediaCacheBackend;
  beforeEach(() => {
    backend = createMemoryBackend();
  });

  it("source blob round-trips with name and type", async () => {
    const file = new Blob(["video-bytes"], { type: "video/webm" });
    await backend.putSourceBlob("a1", file, "clip.webm", "video/webm");
    const cached = await backend.getSourceBlob("a1");
    expect(cached).not.toBeNull();
    expect(cached?.name).toBe("clip.webm");
    expect(cached?.type).toBe("video/webm");
    expect(cached?.blob.size).toBe("video-bytes".length);
    expect(await backend.getSourceBlob("missing")).toBeNull();
  });

  it("thumbnails round-trip in frame order", async () => {
    const frames = [
      { timeUs: 0, blob: blob("f0") },
      { timeUs: 1_000_000, blob: blob("f1") },
      { timeUs: 2_000_000, blob: blob("f2") },
    ];
    await backend.putThumbnails("a1", frames);
    const cached = await backend.getThumbnails("a1");
    expect(cached?.map((f) => f.timeUs)).toEqual([0, 1_000_000, 2_000_000]);
    expect(cached?.[1]?.blob.size).toBe(2);
    expect(await backend.getThumbnails("missing")).toBeNull();
  });

  it("peaks round-trip as plain numbers", async () => {
    await backend.putPeaks("a1", {
      peaks: [0, 0.5, 1, 0.25],
      peakCount: 4,
      durationUs: 5_000_000,
    });
    const cached = await backend.getPeaks("a1");
    expect(cached).toEqual({ peaks: [0, 0.5, 1, 0.25], peakCount: 4, durationUs: 5_000_000 });
    expect(await backend.getPeaks("missing")).toBeNull();
  });

  it("proxy round-trips with dimensions", async () => {
    await backend.putProxy("a1", { blob: blob("proxy"), width: 1280, height: 720 });
    const cached = await backend.getProxy("a1");
    expect(cached?.width).toBe(1280);
    expect(cached?.height).toBe(720);
    expect(cached?.blob.size).toBe("proxy".length);
    expect(await backend.getProxy("missing")).toBeNull();
  });

  it("deleteAsset removes every store's entry for the asset", async () => {
    await backend.putSourceBlob("a1", new Blob(["x"]), "x.webm", "video/webm");
    await backend.putThumbnails("a1", [{ timeUs: 0, blob: blob("f") }]);
    await backend.putPeaks("a1", { peaks: [1], peakCount: 1, durationUs: 1 });
    await backend.putProxy("a1", { blob: blob("p"), width: 1, height: 1 });
    await backend.putSourceBlob("a2", new Blob(["y"]), "y.webm", "video/webm");
    await backend.deleteAsset("a1");
    expect(await backend.getSourceBlob("a1")).toBeNull();
    expect(await backend.getThumbnails("a1")).toBeNull();
    expect(await backend.getPeaks("a1")).toBeNull();
    expect(await backend.getProxy("a1")).toBeNull();
    expect(await backend.getSourceBlob("a2")).not.toBeNull();
  });

  it("listAssetIds enumerates per store", async () => {
    await backend.putSourceBlob("a1", new Blob(["x"]), "x", "video/webm");
    await backend.putSourceBlob("a2", new Blob(["x"]), "x", "video/webm");
    await backend.putPeaks("a1", { peaks: [], peakCount: 0, durationUs: 0 });
    expect((await backend.listAssetIds("sources")).sort()).toEqual(["a1", "a2"]);
    expect(await backend.listAssetIds("peaks")).toEqual(["a1"]);
    expect(await backend.listAssetIds("proxies")).toEqual([]);
  });
});

describe("mediaCache facade", () => {
  beforeEach(() => {
    setMediaCacheBackend(createMemoryBackend());
  });

  it("delegates to the injected backend", async () => {
    await mediaCache.putPeaks("a9", { peaks: [0.25], peakCount: 1, durationUs: 1000 });
    expect(await mediaCache.getPeaks("a9")).toEqual({
      peaks: [0.25],
      peakCount: 1,
      durationUs: 1000,
    });
    setMediaCacheBackend(null);
  });
});
