/**
 * Media indexer (Step 7, web-only).
 *
 * Orchestrates everything Step 7 generates for an imported asset,
 * in the background with progress + cancel:
 *
 * 1. Thumbnails — `captureThumbnails`, one frame per chunk with a
 *    yield between frames, reported progressively (each frame lands
 *    in the in-memory cache and bumps the cache version as soon as it
 *    is captured, so the timeline filmstrip fills in frame by frame).
 * 2. Waveform — `decodePeaks` (worker when possible, main-thread
 *    fallback), stored as plain numbers.
 * 3. Proxy preview — `captureProxyPreview`, only for 4K/HEVC video.
 *
 * Each step writes to IndexedDB (`mediaCache`) as it completes, and
 * each step is best-effort: a failed waveform decode or a cancelled
 * capture never fails the import — the asset keeps working with the
 * pseudo filmstrip/waveform fallback, and the job records the error.
 *
 * The in-memory caches are what the UI reads synchronously:
 * - `getThumbnails(assetId)` — live canvases for the timeline.
 * - `getThumbnailUrl(assetId)` — object URL of the first frame, for
 *   the Project panel `<img>`.
 * - `getPeaks(assetId)` — real peaks for audio clips / panel minis.
 * - `getProxyUrl(assetId)` — the 720p preview for the panel.
 *
 * `getMediaCacheVersion()` is the reactivity mechanism: every
 * progressive update bumps it, and the panel + timeline subscribe via
 * `useMediaCacheVersion()` and re-render/redraw. `restoreMediaCache`
 * rebuilds the in-memory caches from IndexedDB after a reload, which
 * is what makes imports persist across reloads (Step 6's session-only
 * limit is gone when the blob is in the cache).
 *
 * The indexer never touches the project store — it only reads assets
 * it is handed — so indexing can never corrupt a project.
 */

import { useSyncExternalStore } from "react";
import type { Asset } from "../project/types";
import { mediaCache } from "./cache";
import type { CachedThumbFrame } from "./cache";
import { finishMediaJob, startMediaJob, updateMediaJob } from "./jobs";
import { registerImportedBlob } from "./registry";
import { captureProxyPreview, isProxyCandidate } from "./proxy";
import type { ProxyDeps } from "./proxy";
import { captureThumbnails, isAbortError } from "./thumbnails";
import type { ThumbFrame, ThumbnailDeps } from "./thumbnails";
import { decodePeaks } from "./waveform";
import type { DecodePeaksDeps } from "./waveform";
import { useProjectStore } from "../project/store";

// ---- In-memory caches ---------------------------------------------------

const thumbFrames = new Map<string, ThumbFrame[]>();
const thumbUrls = new Map<string, string>();
const peakValues = new Map<string, number[]>();
const proxyPreviews = new Map<string, { url: string; width: number; height: number }>();

let cacheVersion = 0;
const versionListeners = new Set<() => void>();

function bumpVersion(): void {
  cacheVersion += 1;
  for (const listener of versionListeners) listener();
}

/** React hook: re-renders when any media cache entry changes. */
export function useMediaCacheVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      versionListeners.add(listener);
      return () => {
        versionListeners.delete(listener);
      };
    },
    () => cacheVersion,
  );
}

/** Non-React read (timeline canvas, Playwright debug handle). */
export function getMediaCacheVersion(): number {
  return cacheVersion;
}

export function getThumbnails(assetId: string): ThumbFrame[] | undefined {
  return thumbFrames.get(assetId);
}

/** Object URL of the first filmstrip frame (Project panel thumb). */
export function getThumbnailUrl(assetId: string): string | undefined {
  return thumbUrls.get(assetId);
}

export function getPeaks(assetId: string): number[] | undefined {
  return peakValues.get(assetId);
}

export function hasProxy(assetId: string): boolean {
  return proxyPreviews.has(assetId);
}

/** Object URL of the 720p preview proxy (Project panel, 4K/HEVC). */
export function getProxyUrl(assetId: string): string | undefined {
  return proxyPreviews.get(assetId)?.url;
}

/** Test helper: drop every in-memory cache entry. */
export function clearMediaCaches(): void {
  thumbFrames.clear();
  thumbUrls.clear();
  peakValues.clear();
  proxyPreviews.clear();
  bumpVersion();
}

function rememberThumbFrame(assetId: string, frame: ThumbFrame): void {
  const frames = thumbFrames.get(assetId) ?? [];
  frames.push(frame);
  frames.sort((a, b) => a.timeUs - b.timeUs);
  thumbFrames.set(assetId, frames);
  if (thumbUrls.get(assetId) === undefined) {
    try {
      thumbUrls.set(assetId, URL.createObjectURL(frame.blob));
    } catch {
      // jsdom has no createObjectURL; the canvas copy still works.
    }
  }
  bumpVersion();
}

function rememberPeaks(assetId: string, peaks: number[]): void {
  peakValues.set(assetId, peaks);
  bumpVersion();
}

function rememberProxy(
  assetId: string,
  blob: Blob,
  width: number,
  height: number,
): void {
  try {
    proxyPreviews.set(assetId, { url: URL.createObjectURL(blob), width, height });
  } catch {
    // jsdom only; the blob is still in the persistent cache.
    proxyPreviews.set(assetId, { url: "", width, height });
  }
  bumpVersion();
}

/** The last index result per asset (Playwright debug handle, tests). */
const lastResults = new Map<string, IndexResult>();

export function getLastIndexResult(assetId: string): IndexResult | undefined {
  return lastResults.get(assetId);
}

// ---- Indexing -------------------------------------------------------------

export interface IndexResult {
  thumbnails: number;
  peaks: boolean;
  proxy: boolean;
  /** True when the waveform decode ran in a worker, false on the fallback, null when no decode ran. */
  waveformUsedWorker: boolean | null;
  cancelled: boolean;
  errors: string[];
}

/** Injectable factories for the three capture steps (tests pass stubs). */
export interface IndexDeps {
  thumbnailDeps?: ThumbnailDeps;
  waveformDeps?: DecodePeaksDeps;
  proxyDeps?: ProxyDeps;
}

/**
 * Index one imported asset in the background. Progress goes to the
 * job store (status bar + panel); the returned promise resolves when
 * every step has finished, failed, or been cancelled. Never rejects.
 */
export async function indexAsset(
  asset: Asset,
  file: File,
  deps: IndexDeps = {},
): Promise<IndexResult> {
  const result: IndexResult = {
    thumbnails: 0,
    peaks: false,
    proxy: false,
    waveformUsedWorker: null,
    cancelled: false,
    errors: [],
  };
  const { jobId, signal } = startMediaJob(
    asset.id,
    "index",
    `Indexing ${asset.sourcePath}`,
  );
  try {
    // 1. Thumbnails (video + image). Audio has no picture.
    if (asset.mediaType === "video" || asset.mediaType === "image") {
      const captured: CachedThumbFrame[] = [];
      try {
        const frames = await captureThumbnails(
          file,
          asset.mediaType,
          asset.durationUs,
          (frame) => {
            rememberThumbFrame(asset.id, frame);
            captured.push({ timeUs: frame.timeUs, blob: frame.blob });
          },
          {
            signal,
            deps: deps.thumbnailDeps,
            onProgress: (progress) => {
              updateMediaJob(jobId, {
                progress: 0.05 + 0.5 * (progress.done / Math.max(1, progress.total)),
              });
            },
          },
        );
        result.thumbnails = frames.length;
        if (captured.length > 0) {
          await mediaCache
            .putThumbnails(asset.id, captured)
            .catch((error: unknown) => {
              result.errors.push(
                `Could not cache thumbnails: ${error instanceof Error ? error.message : "unknown error"}`,
              );
            });
        }
      } catch (error) {
        if (isAbortError(error)) {
          result.cancelled = true;
          finishMediaJob(jobId, "cancelled");
          lastResults.set(asset.id, result);
          return result;
        }
        result.errors.push(
          `Thumbnails failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }
    updateMediaJob(jobId, { progress: 0.6 });

    // 2. Waveform peaks (video + audio — the audio track / file).
    if (asset.mediaType === "video" || asset.mediaType === "audio") {
      try {
        const decoded = await decodePeaks(file, deps.waveformDeps);
        if (decoded !== null) {
          result.waveformUsedWorker = decoded.usedWorker;
          rememberPeaks(asset.id, decoded.peaks);
          result.peaks = true;
          await mediaCache
            .putPeaks(asset.id, {
              peaks: decoded.peaks,
              peakCount: decoded.peaks.length,
              durationUs: decoded.durationUs,
            })
            .catch((error: unknown) => {
              result.errors.push(
                `Could not cache waveform: ${error instanceof Error ? error.message : "unknown error"}`,
              );
            });
        } else {
          result.errors.push("Waveform decode returned no peaks (file too large or undecodable)");
        }
      } catch (error) {
        result.errors.push(
          `Waveform failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }
    updateMediaJob(jobId, { progress: 0.85 });

    // 3. Proxy preview (4K/HEVC video only).
    if (isProxyCandidate(asset)) {
      try {
        const preview = await captureProxyPreview(file, asset, deps.proxyDeps);
        if (preview !== null) {
          rememberProxy(asset.id, preview.blob, preview.width, preview.height);
          result.proxy = true;
          await mediaCache
            .putProxy(asset.id, {
              blob: preview.blob,
              width: preview.width,
              height: preview.height,
            })
            .catch((error: unknown) => {
              result.errors.push(
                `Could not cache proxy: ${error instanceof Error ? error.message : "unknown error"}`,
              );
            });
        }
      } catch (error) {
        result.errors.push(
          `Proxy failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }

    if (signal.aborted) {
      result.cancelled = true;
      finishMediaJob(jobId, "cancelled");
      lastResults.set(asset.id, result);
      return result;
    }
    finishMediaJob(
      jobId,
      result.errors.length > 0 ? "error" : "done",
      result.errors.length > 0 ? result.errors.join(" — ") : undefined,
    );
    lastResults.set(asset.id, result);
    return result;
  } catch (error) {
    // The indexer never throws: an unexpected failure is a job error.
    result.errors.push(error instanceof Error ? error.message : "unknown error");
    finishMediaJob(jobId, "error", result.errors.join(" — "));
    lastResults.set(asset.id, result);
    return result;
  }
}

// ---- Restore after reload ---------------------------------------------------

/**
 * Rebuild the in-memory caches from IndexedDB for the assets of the
 * current project (called on load, and again after Open / crash
 * recovery replaces the project). Assets whose source blob is cached
 * are re-registered in the session registry, so they read as online
 * after a reload instead of Offline — the Step 6 session-only limit.
 * Assets with no cached blob stay offline and keep Relink.
 */
export async function restoreMediaCache(): Promise<void> {
  const project = useProjectStore.getState().project;
  const assets = project.assets.filter((asset) => asset.isSample !== true);
  for (const asset of assets) {
    const cached = await mediaCache.getSourceBlob(asset.id).catch(() => null);
    if (cached !== null) {
      registerImportedBlob(asset.id, cached.blob, cached.name, cached.type);
    }
    const frames = await mediaCache.getThumbnails(asset.id).catch(() => null);
    if (frames !== null && frames.length > 0) {
      for (const frame of frames) {
        const canvas = await blobToCanvas(frame.blob);
        if (canvas !== null) {
          rememberThumbFrame(asset.id, { timeUs: frame.timeUs, canvas, blob: frame.blob });
        }
      }
    }
    const peaks = await mediaCache.getPeaks(asset.id).catch(() => null);
    if (peaks !== null) rememberPeaks(asset.id, peaks.peaks);
    const proxy = await mediaCache.getProxy(asset.id).catch(() => null);
    if (proxy !== null) rememberProxy(asset.id, proxy.blob, proxy.width, proxy.height);
  }
  bumpVersion();
}

/** Delete every cached record for an asset (import undone, asset removed). */
export async function deleteCachedAsset(assetId: string): Promise<void> {
  thumbFrames.delete(assetId);
  thumbUrls.delete(assetId);
  peakValues.delete(assetId);
  proxyPreviews.delete(assetId);
  await mediaCache.deleteAsset(assetId).catch(() => undefined);
  bumpVersion();
}

/**
 * Turn a stored JPEG blob back into a live canvas (timeline draws
 * from canvases, not blobs). Returns null when canvas 2D is
 * unavailable (jsdom) or the image cannot be decoded.
 */
async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement | null> {
  try {
    if (typeof createImageBitmap !== "function") return null;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (context === null) {
      bitmap.close();
      return null;
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
  } catch {
    return null;
  }
}
