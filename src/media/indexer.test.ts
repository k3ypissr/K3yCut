/**
 * Indexer tests (Step 7).
 *
 * `indexAsset` is driven with stub video/canvas elements and a
 * mocked AudioContext (no real decoding in jsdom), against the
 * in-memory cache backend. The real IndexedDB + real decode path is
 * covered by Playwright (`scripts/verify-step7.mjs`).
 *
 * Note: restoring *thumbnails* from the cache needs
 * `createImageBitmap`, which jsdom does not have — in jsdom a restore
 * brings back the source blob and the peaks only. Real browsers
 * restore the filmstrip too (verified in Playwright).
 */

import { beforeEach, describe, expect, it } from "vitest";
import { buildEmptyProject } from "../project/seed";
import { useProjectStore } from "../project/store";
import type { Asset } from "../project/types";
import { createMemoryBackend, mediaCache, setMediaCacheBackend } from "./cache";
import {
  clearMediaCaches,
  getPeaks,
  getThumbnails,
  hasProxy,
  indexAsset,
  restoreMediaCache,
} from "./indexer";
import { clearMediaJobs, getActiveMediaJob, getMediaJobs, cancelMediaJob } from "./jobs";
import { clearImportedFiles, hasImportedFile } from "./registry";
import type { ThumbnailDeps } from "./thumbnails";

function asset(partial: Partial<Asset> = {}): Asset {
  return {
    id: "asset-idx-1",
    sourcePath: "clip.webm",
    sha256: null,
    mediaType: "video",
    durationUs: 5_000_000,
    width: 1280,
    height: 720,
    proxyPath: null,
    waveformCacheKey: null,
    codec: "VP9",
    fps: null,
    audioChannels: null,
    sampleRate: null,
    fileSizeBytes: null,
    offline: false,
    isSample: false,
    ...partial,
  };
}

type Listener = () => void;

function stubVideo(width: number, height: number, seekDelayMs = 0): HTMLVideoElement {
  const element = {
    preload: "",
    src: "",
    currentTime: 0,
    videoWidth: width,
    videoHeight: height,
    addEventListener: (type: string, cb: Listener) => {
      // Only success events fire; 'error' never fires in these stubs.
      if (type === "seeked" && seekDelayMs > 0) {
        setTimeout(cb, seekDelayMs);
      } else if (type === "loadedmetadata" || type === "seeked") {
        cb();
      }
    },
    removeEventListener: () => undefined,
  } as unknown as HTMLVideoElement;
  return element;
}

function stubCanvas(): HTMLCanvasElement {
  return {
    width: 96,
    height: 54,
    getContext: () => ({ drawImage: () => undefined }),
    toBlob: (cb: (blob: Blob | null) => void) => {
      cb(new Blob(["thumb"], { type: "image/jpeg" }));
    },
  } as unknown as HTMLCanvasElement;
}

function thumbnailDeps(width = 1280, height = 720, seekDelayMs = 0): ThumbnailDeps {
  return {
    createObjectUrl: () => "blob:test",
    revokeObjectUrl: () => undefined,
    createVideoElement: () => stubVideo(width, height, seekDelayMs),
    createCanvas: () => stubCanvas(),
  };
}

function waveformDeps(): { createWorker: () => null; createAudioContext: () => AudioContext } {
  const data = new Float32Array(4410).fill(0.4);
  return {
    createWorker: () => null,
    createAudioContext: () =>
      ({
        decodeAudioData: () =>
          Promise.resolve({
            numberOfChannels: 1,
            sampleRate: 44100,
            duration: 0.1,
            getChannelData: () => data,
          }),
        close: () => Promise.resolve(),
      }) as unknown as AudioContext,
  };
}

/** jsdom's File has no `arrayBuffer()` — stub it (as metadata.test.ts does). */
function testFile(name: string, type: string): File {
  const file = new File(["media"], name, { type });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(new TextEncoder().encode("media").buffer),
  });
  return file;
}

beforeEach(() => {
  setMediaCacheBackend(createMemoryBackend());
  clearMediaJobs();
  clearMediaCaches();
  clearImportedFiles();
  useProjectStore.getState().resetProject(buildEmptyProject());
});

describe("indexAsset", () => {
  it("indexes a 5 s video: 5 thumbs, peaks, no proxy, job done, persisted", async () => {
    const file = testFile("clip.webm", "video/webm");
    const result = await indexAsset(asset(), file, {
      thumbnailDeps: thumbnailDeps(),
      waveformDeps: waveformDeps(),
    });
    expect(result.thumbnails).toBe(5);
    expect(result.peaks).toBe(true);
    expect(result.proxy).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.errors).toEqual([]);
    expect(getThumbnails("asset-idx-1")).toHaveLength(5);
    expect(getPeaks("asset-idx-1")).toHaveLength(256);
    expect(hasProxy("asset-idx-1")).toBe(false);
    expect((await mediaCache.getThumbnails("asset-idx-1"))?.length).toBe(5);
    expect((await mediaCache.getPeaks("asset-idx-1"))?.peaks).toHaveLength(256);
    expect(getMediaJobs()).toHaveLength(1);
    expect(getMediaJobs()[0]?.status).toBe("done");
    expect(getActiveMediaJob()).toBeUndefined();
  });

  it("indexes an audio file: no thumbs, peaks only", async () => {
    const file = testFile("song.mp3", "audio/mpeg");
    const result = await indexAsset(
      asset({ mediaType: "audio", width: null, height: null, durationUs: 3_000_000 }),
      file,
      { thumbnailDeps: thumbnailDeps(), waveformDeps: waveformDeps() },
    );
    expect(result.thumbnails).toBe(0);
    expect(result.peaks).toBe(true);
    expect(result.proxy).toBe(false);
    expect(getThumbnails("asset-idx-1")).toBeUndefined();
  });

  it("captures a proxy preview for a 4K video", async () => {
    const file = testFile("clip4k.webm", "video/webm");
    const fourK = asset({
      sourcePath: "clip4k.webm",
      width: 3840,
      height: 2160,
      codec: "VP9",
    });
    const result = await indexAsset(fourK, file, {
      thumbnailDeps: thumbnailDeps(3840, 2160),
      waveformDeps: waveformDeps(),
      proxyDeps: {
        createObjectUrl: () => "blob:test",
        revokeObjectUrl: () => undefined,
        createVideoElement: () => stubVideo(3840, 2160),
        createCanvas: () => stubCanvas(),
      },
    });
    expect(result.proxy).toBe(true);
    expect(hasProxy("asset-idx-1")).toBe(true);
    expect((await mediaCache.getProxy("asset-idx-1"))?.width).toBe(1280);
  });

  it("cancel mid-index stops the capture and reports cancelled", async () => {
    const file = testFile("clip.webm", "video/webm");
    const promise = indexAsset(asset(), file, {
      thumbnailDeps: thumbnailDeps(1280, 720, 5),
      waveformDeps: waveformDeps(),
    });
    await new Promise((resolve) => setTimeout(resolve, 12));
    const job = getActiveMediaJob();
    expect(job).toBeDefined();
    if (job !== undefined) cancelMediaJob(job.id);
    const result = await promise;
    expect(result.cancelled).toBe(true);
    expect(result.thumbnails).toBeLessThan(5);
    expect(result.peaks).toBe(false);
    expect(getMediaJobs()[0]?.status).toBe("cancelled");
  });
});

describe("restoreMediaCache", () => {
  it("re-registers the cached source blob and peaks after the in-memory caches are cleared", async () => {
    const file = testFile("clip.webm", "video/webm");
    const testAsset = asset();
    useProjectStore
      .getState()
      .resetProject({ ...buildEmptyProject(), assets: [testAsset] });
    await mediaCache.putSourceBlob(testAsset.id, file, file.name, file.type);
    await indexAsset(testAsset, file, {
      thumbnailDeps: thumbnailDeps(),
      waveformDeps: waveformDeps(),
    });
    expect(hasImportedFile(testAsset.id)).toBe(false);
    clearMediaCaches();
    clearImportedFiles();
    expect(getPeaks(testAsset.id)).toBeUndefined();

    await restoreMediaCache();

    expect(hasImportedFile(testAsset.id)).toBe(true);
    expect(getPeaks(testAsset.id)).toHaveLength(256);
    // Thumbnails need createImageBitmap to rebuild canvases — jsdom
    // has none, so they stay unrestored here; real browsers restore
    // them (Playwright, verify-step7).
    expect(getThumbnails(testAsset.id)).toBeUndefined();
  });
});
