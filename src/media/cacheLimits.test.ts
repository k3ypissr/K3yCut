/**
 * Cache budget enforcement tests (Step 12).
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  createMemoryBackend,
  setMediaCacheBackend,
  mediaCache,
} from "./cache";
import {
  clearMediaCache,
  enforceCacheLimit,
  formatBytes,
  getCacheUsage,
} from "./cacheLimits";

function blobOf(size: number): Blob {
  return new Blob([new Uint8Array(size)], { type: "video/webm" });
}

beforeEach(() => {
  setMediaCacheBackend(createMemoryBackend());
});

describe("cache budget", () => {
  it("usage sums all four stores", async () => {
    await mediaCache.putSourceBlob("a", blobOf(1000), "a.webm", "video/webm");
    await mediaCache.putThumbnails("a", [
      { timeUs: 0, blob: blobOf(100) },
      { timeUs: 1_000_000, blob: blobOf(200) },
    ]);
    await mediaCache.putPeaks("a", { peaks: [0.1, 0.2], peakCount: 2, durationUs: 1000 });
    await mediaCache.putProxy("a", { blob: blobOf(500), width: 640, height: 360 });
    await mediaCache.putSourceBlob("b", blobOf(400), "b.webm", "video/webm");
    const usage = await getCacheUsage();
    // 1000 + 300 + 16 (2 peaks × 8 bytes) + 500 + 400 = 2216.
    expect(usage.bytes).toBe(2216);
    expect(usage.assets).toBe(2);
    expect(usage.byStore.sources).toBe(1400);
    expect(usage.byStore.thumbnails).toBe(300);
    expect(usage.byStore.peaks).toBe(16);
    expect(usage.byStore.proxies).toBe(500);
  });

  it("does nothing when the cache already fits", async () => {
    await mediaCache.putSourceBlob("a", blobOf(100), "a.webm", "video/webm");
    const report = await enforceCacheLimit(1024);
    expect(report.evictedAssetIds).toEqual([]);
    expect(report.freedBytes).toBe(0);
    expect(report.bytesAfter).toBe(100);
    expect(report.stillOverBudget).toBe(false);
  });

  it("evicts the oldest asset first until the budget fits", async () => {
    await mediaCache.putSourceBlob("old", blobOf(800), "old.webm", "video/webm");
    await mediaCache.putSourceBlob("new", blobOf(800), "new.webm", "video/webm");
    const report = await enforceCacheLimit(1000);
    expect(report.evictedAssetIds).toEqual(["old"]);
    expect(report.freedBytes).toBe(800);
    expect(report.bytesAfter).toBe(800);
    expect(await mediaCache.getSourceBlob("old")).toBeNull();
    expect(await mediaCache.getSourceBlob("new")).not.toBeNull();
  });

  it("evicts several assets when one is not enough, including a too-big one", async () => {
    await mediaCache.putSourceBlob("a", blobOf(900), "a.webm", "video/webm");
    await mediaCache.putSourceBlob("b", blobOf(900), "b.webm", "video/webm");
    await mediaCache.putSourceBlob("c", blobOf(900), "c.webm", "video/webm");
    const report = await enforceCacheLimit(1000);
    expect(report.evictedAssetIds).toEqual(["a", "b"]);
    expect(report.bytesAfter).toBe(900);
    expect(report.stillOverBudget).toBe(false);
  });

  it("evicts a single asset larger than the whole budget", async () => {
    await mediaCache.putSourceBlob("huge", blobOf(5000), "huge.webm", "video/webm");
    const report = await enforceCacheLimit(1000);
    expect(report.evictedAssetIds).toEqual(["huge"]);
    expect(report.bytesAfter).toBe(0);
  });

  it("clear removes every record", async () => {
    await mediaCache.putSourceBlob("a", blobOf(100), "a.webm", "video/webm");
    await mediaCache.putProxy("b", { blob: blobOf(100), width: 1, height: 1 });
    const cleared = await clearMediaCache();
    expect(cleared.clearedAssets).toBe(2);
    expect((await getCacheUsage()).bytes).toBe(0);
  });

  it("formats bytes for display", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1_572_864)).toBe("1.5 MB");
  });
});
