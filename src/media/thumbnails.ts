/**
 * Filmstrip thumbnails (Step 7, web-only).
 *
 * Spec §5 Step 7 (web adaptation): 96px filmstrip thumbnails are
 * captured from a `<video>` element with a canvas — there is no
 * ffmpeg sidecar in the browser, and a Web Worker cannot do this
 * work at all (no DOM, no `<video>`, no canvas in a worker), so the
 * capture runs on the main thread in *chunks*: one frame per chunk,
 * yielding to the event loop between frames, with progress and an
 * `AbortSignal` for cancel. Each chunk is bounded work — a seek
 * (async, decoded off the main thread), one downscaled frame capture,
 * one `toBlob` — so the UI stays responsive while a long clip is
 * being thumbnailed.
 *
 * The downscale uses a direct `drawImage(video, 0, 0, 96, h)`: the
 * frame is downscaled on the compositor/raster path, which beats
 * `createImageBitmap(video, { resizeWidth: 96 })` (which forces a
 * CPU readback + scale in the software renderer — 140 ms for a 4K
 * frame). The frame is guaranteed to be available because the
 * capture seeks to it first — including a forced seek for the very
 * first frame, whose time (0) would otherwise not trigger a seek
 * at all. Before the first frame the video is also warmed up
 * (`warmUpVideoElement`, below): playing it muted for ~0.5 s moves
 * the first frame's decode + upload onto the media/compositor
 * threads, so the first `drawImage` costs ~40–70 ms instead of
 * ~100–125 ms in headless Chromium's software renderer; later
 * frames are 20–70 ms because their seeks decode off the main
 * thread.
 *
 * Frames are JPEG blobs (quality 0.8) — small enough to store in
 * IndexedDB — and the in-memory copy keeps the live `HTMLCanvasElement`
 * so the timeline can `drawImage` it directly with no async load.
 */

import type { MediaType } from "../project/types";

/** Filmstrip frame width in CSS pixels (spec §5 Step 7: 96px). */
export const THUMB_WIDTH_PX = 96;

/** One frame per second of source. */
export const THUMB_INTERVAL_US = 1_000_000;

/** Never capture more frames than this per asset (long clips). */
export const THUMB_MAX_FRAMES = 64;

/** JPEG quality for stored thumbnails. */
export const THUMB_JPEG_QUALITY = 0.8;

/** One seek gets this long before the capture gives up on the frame. */
export const THUMB_SEEK_TIMEOUT_MS = 10_000;

/**
 * Frame times (integer µs) for the filmstrip: every `intervalUs`
 * from 0, capped at `maxFrames`. Images get exactly one frame (t=0);
 * a non-positive or non-finite duration gets none.
 */
export function thumbnailTimesUs(
  durationUs: number,
  intervalUs: number = THUMB_INTERVAL_US,
  maxFrames: number = THUMB_MAX_FRAMES,
): number[] {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return [];
  const interval = Math.max(1, Math.floor(intervalUs));
  const cap = Math.max(1, Math.floor(maxFrames));
  const times: number[] = [];
  for (let t = 0; t < durationUs && times.length < cap; t += interval) {
    times.push(t);
  }
  return times;
}

export interface ThumbFrame {
  /** Source time of the frame, integer microseconds. */
  timeUs: number;
  /** The 96px-wide live canvas (timeline draws from this directly). */
  canvas: HTMLCanvasElement;
  /** The same frame as a JPEG blob (what IndexedDB stores). */
  blob: Blob;
}

export interface CaptureProgress {
  done: number;
  total: number;
}

/** Factories the capture uses — overridden in tests with stubs. */
export interface ThumbnailDeps {
  createVideoElement?: () => HTMLVideoElement;
  createImageElement?: () => HTMLImageElement;
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
  createObjectUrl?: (file: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

export interface CaptureThumbnailsOptions {
  signal?: AbortSignal;
  onProgress?: (progress: CaptureProgress) => void;
  deps?: ThumbnailDeps;
}

function defaultCreateObjectUrl(file: Blob): string {
  try {
    return URL.createObjectURL(file);
  } catch {
    return "";
  }
}

function defaultRevokeObjectUrl(url: string): void {
  try {
    if (url !== "") URL.revokeObjectURL(url);
  } catch {
    // Best-effort cleanup only.
  }
}

/** Yield to the event loop so input/paint can run between frames. */
function yieldToEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** How long the warm-up waits for the video to play (see below). */
export const VIDEO_WARMUP_TIMEOUT_MS = 800;

/** How many playback ticks the warm-up waits for before pausing. */
export const VIDEO_WARMUP_TICKS = 3;

/**
 * Warm up a video element by playing it muted briefly (until a few
 * `timeupdate` ticks have fired, or a short timeout) and pausing
 * again.
 *
 * Why: the first `drawImage` of a 4K frame costs ~100–125 ms of
 * synchronous main-thread work in the software renderer when the
 * video has never presented a frame — the decode + upload happens
 * inside the draw call. Playing briefly moves that work onto the
 * media/compositor threads (async — the main thread stays idle),
 * so the first capture chunk drops to ~40–70 ms. One tick is not
 * enough: the decoder needs ~0.5 s of playback to run ahead and
 * warm the pipeline, so this waits for three ticks (or 800 ms).
 * Later frames are cheap either way (their seeks decode off the
 * main thread). Best-effort: a missing `play` (test stubs), a
 * rejected play promise (autoplay policy), or the timeout all just
 * skip the warm-up and the capture continues without it.
 */
export async function warmUpVideoElement(
  video: HTMLVideoElement,
  timeoutMs: number = VIDEO_WARMUP_TIMEOUT_MS,
): Promise<void> {
  if (typeof video.play !== "function") return;
  try {
    video.muted = true;
    await video.play();
  } catch {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    let ticks = 0;
    video.addEventListener(
      "timeupdate",
      () => {
        ticks += 1;
        if (ticks >= VIDEO_WARMUP_TICKS) {
          clearTimeout(timer);
          resolve();
        }
      },
      { once: false },
    );
  });
  try {
    video.pause();
  } catch {
    // Pausing a stub or a torn-down element is not an error.
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) reject(new Error("Could not encode the thumbnail"));
        else resolve(blob);
      },
      "image/jpeg",
      quality,
    );
  });
}

/** Wait for `loadedmetadata` (or `load` for images) — same pattern as `metadata.ts`. */
function waitForReady(
  element: HTMLElement,
  eventName: "loadedmetadata" | "load" | "seeked",
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);
    const cleanup = (): void => {
      clearTimeout(timer);
      element.removeEventListener(eventName, onReady);
      element.removeEventListener("error", onError);
    };
    const onReady = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Could not read the media while capturing thumbnails"));
    };
    element.addEventListener(eventName, onReady);
    element.addEventListener("error", onError);
  });
}

/**
 * Seek the video to `timeUs`. When `force` is true the seek happens
 * even when the video is already at the target time: the very first
 * frame needs a real seek (nudged to 1 ms, the same 30 fps frame as
 * the one at 0) or the video may have no decoded frame for
 * `drawImage` yet and the frame would come out blank. Later frames
 * skip the seek when already there.
 */
async function seekVideo(
  video: HTMLVideoElement,
  timeUs: number,
  timeoutMs: number,
  force: boolean,
): Promise<void> {
  let targetSeconds = timeUs / 1_000_000;
  if (Math.abs(video.currentTime - targetSeconds) < 0.001) {
    if (!force) return;
    targetSeconds = 0.001;
  }
  const wait = waitForReady(video, "seeked", timeoutMs);
  video.currentTime = targetSeconds;
  await wait;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.message === "Thumbnail capture cancelled")
  );
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal !== undefined && signal.aborted) {
    throw new Error("Thumbnail capture cancelled");
  }
}

/**
 * Capture one video frame at `timeUs` into a fresh 96px-wide canvas
 * with a direct `drawImage` downscale (see the module note for why
 * this beats `createImageBitmap` with a resize here). The caller
 * seeks first, so the frame is available.
 */
async function captureVideoFrame(
  video: HTMLVideoElement,
  width: number,
  height: number,
  deps: ThumbnailDeps,
): Promise<HTMLCanvasElement> {
  const createCanvas =
    deps.createCanvas ??
    ((w: number, h: number): HTMLCanvasElement => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      return canvas;
    });
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("Canvas 2D is not available — thumbnails need a real browser canvas");
  }
  context.drawImage(video, 0, 0, width, height);
  return canvas;
}

/**
 * Capture the filmstrip for one file, calling `onFrame` progressively
 * as each frame is ready (the timeline shows frames as they arrive).
 * Throws on abort (callers treat it as a cancel, not an error) or
 * when the media cannot be read at all; a single bad frame is skipped
 * and the capture continues with the rest.
 *
 * Returns the frames captured (possibly fewer than the planned times
 * when frames were skipped).
 */
export async function captureThumbnails(
  file: File,
  mediaType: MediaType,
  durationUs: number,
  onFrame: (frame: ThumbFrame) => void,
  options: CaptureThumbnailsOptions = {},
): Promise<ThumbFrame[]> {
  const deps = options.deps ?? {};
  const signal = options.signal;
  const createObjectUrl = deps.createObjectUrl ?? defaultCreateObjectUrl;
  const revokeObjectUrl = deps.revokeObjectUrl ?? defaultRevokeObjectUrl;
  const times = mediaType === "image" ? [0] : thumbnailTimesUs(durationUs);
  const frames: ThumbFrame[] = [];
  if (times.length === 0) return frames;

  const url = createObjectUrl(file);
  try {
    if (mediaType === "image") {
      const img = (deps.createImageElement ?? (() => document.createElement("img")))();
      img.src = url;
      await waitForReady(img, "load", THUMB_SEEK_TIMEOUT_MS);
      throwIfAborted(signal);
      const naturalWidth = img.naturalWidth > 0 ? img.naturalWidth : THUMB_WIDTH_PX;
      const naturalHeight = img.naturalHeight > 0 ? img.naturalHeight : THUMB_WIDTH_PX;
      const height = Math.max(1, Math.round((THUMB_WIDTH_PX * naturalHeight) / naturalWidth));
      const canvas =
        (deps.createCanvas ??
        ((w: number, h: number): HTMLCanvasElement => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c;
        }))(THUMB_WIDTH_PX, height);
      const context = canvas.getContext("2d");
      if (context === null) {
        throw new Error("Canvas 2D is not available — thumbnails need a real browser canvas");
      }
      context.drawImage(img, 0, 0, THUMB_WIDTH_PX, height);
      const blob = await canvasToBlob(canvas, THUMB_JPEG_QUALITY);
      const frame: ThumbFrame = { timeUs: 0, canvas, blob };
      frames.push(frame);
      onFrame(frame);
      options.onProgress?.({ done: 1, total: 1 });
      return frames;
    }

    const video = (deps.createVideoElement ?? (() => document.createElement("video")))();
    video.preload = "metadata";
    video.src = url;
    await waitForReady(video, "loadedmetadata", THUMB_SEEK_TIMEOUT_MS);
    throwIfAborted(signal);
    const videoWidth = video.videoWidth > 0 ? video.videoWidth : THUMB_WIDTH_PX;
    const videoHeight = video.videoHeight > 0 ? video.videoHeight : THUMB_WIDTH_PX;
    const height = Math.max(1, Math.round((THUMB_WIDTH_PX * videoHeight) / videoWidth));
    // Warm up (see warmUpVideoElement): the first frame is decoded +
    // uploaded on the media threads so the first drawImage is cheap.
    await warmUpVideoElement(video);

    for (let i = 0; i < times.length; i += 1) {
      throwIfAborted(signal);
      const timeUs = times[i] ?? 0;
      try {
        await seekVideo(video, timeUs, THUMB_SEEK_TIMEOUT_MS, i === 0);
        throwIfAborted(signal);
        const canvas = await captureVideoFrame(video, THUMB_WIDTH_PX, height, deps);
        const blob = await canvasToBlob(canvas, THUMB_JPEG_QUALITY);
        const frame: ThumbFrame = { timeUs, canvas, blob };
        frames.push(frame);
        onFrame(frame);
      } catch (error) {
        if (isAbortError(error)) throw error;
        // One bad frame (a seek the decoder choked on) skips that
        // frame and the capture continues with the rest.
      }
      options.onProgress?.({ done: i + 1, total: times.length });
      // Yield between frames: this is what keeps the UI responsive
      // while a long clip is being thumbnailed.
      if (i < times.length - 1) await yieldToEventLoop();
    }
    return frames;
  } finally {
    revokeObjectUrl(url);
  }
}
