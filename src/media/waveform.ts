/**
 * Waveform peaks (Step 7, web-only).
 *
 * Spec §5 Step 7 (web adaptation): waveform peaks come from
 * `AudioContext.decodeAudioData` — the browser's decoder, not a
 * native one — and are stored in IndexedDB (`src/media/cache.ts`).
 *
 * Where the decode runs: a Web Worker when one can be built (the
 * worker decodes with a plain `AudioContext` and computes the peaks,
 * so the whole-file decode never touches the main thread), with a
 * main-thread fallback when workers are unavailable (jsdom, or a
 * worker that fails to load / errors / times out). `decodePeaks`
 * reports which path ran via `usedWorker` so the verification script
 * can assert it instead of guessing. Note: the worker uses a plain
 * `AudioContext`, not `OfflineAudioContext` — the latter is not
 * exposed in workers in Chrome, while `AudioContext` is (Chrome
 * 110+), and `decodeAudioData` works while it is suspended. This
 * headless Chromium build exposes no Web Audio API in workers at
 * all, so here the fallback runs (verified); the worker path is
 * unit-tested and runs on desktop Chrome.
 *
 * `computePeaks` is pure and shared by both paths (the worker
 * imports it): each bucket holds the max absolute sample across all
 * channels, in [0, 1]. Peaks are computed from the *decoded* audio,
 * so a video file's peaks come from its audio track — a silent video
 * legitimately decodes to all-zero peaks.
 *
 * Whole-file decode is capped by `WAVEFORM_DECODE_MAX_BYTES`: above
 * it the peaks stay ungenerated (null) instead of decoding hundreds
 * of megabytes into memory. The cap is on the *file* size; decoded
 * float data is roughly 4 bytes per sample per channel, so a 200 MB
 * compressed file can still decode to far more — the cap is a
 * guardrail, not a guarantee, and is documented as such.
 */

import { secondsToUs } from "../timeline/time";

/** Peaks per asset — one value per bucket, across the whole duration. */
export const WAVEFORM_PEAK_COUNT = 256;

/** Skip the whole-file decode for files larger than this. */
export const WAVEFORM_DECODE_MAX_BYTES = 200 * 1024 * 1024;

/** Worker decode timeout: after this the main-thread path is tried. */
export const WAVEFORM_WORKER_TIMEOUT_MS = 60_000;

/**
 * Bucket `channelData` (one Float32Array per channel, all the same
 * length) into `peakCount` max-absolute peaks in [0, 1]. Buckets
 * partition the samples, so every sample is visited exactly once per
 * channel. Empty input (or a zero-length buffer) yields all zeros.
 */
export function computePeaks(
  channelData: readonly Float32Array[],
  peakCount: number,
): number[] {
  const count = Math.max(1, Math.floor(peakCount));
  const peaks = new Array<number>(count).fill(0);
  if (channelData.length === 0) return peaks;
  const length = channelData[0]?.length ?? 0;
  if (length === 0) return peaks;
  for (let bucket = 0; bucket < count; bucket += 1) {
    const start = Math.floor((bucket * length) / count);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) * length) / count));
    let max = 0;
    for (const channel of channelData) {
      for (let s = start; s < end && s < channel.length; s += 1) {
        const value = Math.abs(channel[s] ?? 0);
        if (value > max) max = value;
      }
    }
    peaks[bucket] = Math.min(1, max);
  }
  return peaks;
}

export interface DecodedPeaks {
  peaks: number[];
  /** Full source duration, integer microseconds. */
  durationUs: number;
  sampleRate: number;
  channels: number;
  /** True when the worker decoded it; false on the main-thread fallback. */
  usedWorker: boolean;
}

export interface DecodePeaksDeps {
  /** Return null when no AudioContext is available (jsdom, or denied). */
  createAudioContext?: () => AudioContext | null;
  /** Return null when workers cannot be built (jsdom). */
  createWorker?: () => Worker | null;
  peakCount?: number;
}

export interface WorkerPeaksResult {
  peaks: number[];
  durationUs: number;
  sampleRate: number;
  channels: number;
}

export interface WorkerPeaksError {
  error: string;
}

function defaultCreateWorker(): Worker | null {
  try {
    if (typeof Worker === "undefined") return null;
    return new Worker(new URL("./waveform.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return null;
  }
}

function defaultCreateAudioContext(): AudioContext | null {
  try {
    return new AudioContext();
  } catch {
    return null;
  }
}

/**
 * Decode in the worker: post the file's bytes (transferred, not
 * copied) and wait for the peaks. Rejects on worker error, an error
 * message, or the timeout — the caller falls back to the main thread.
 * The worker is always terminated before returning.
 */
function decodeInWorker(
  file: File,
  peakCount: number,
  createWorker: () => Worker | null,
): Promise<WorkerPeaksResult> {
  return new Promise<WorkerPeaksResult>((resolve, reject) => {
    const worker = createWorker();
    if (worker === null) {
      reject(new Error("No worker available"));
      return;
    }
    let settled = false;
    const cleanup = (): void => {
      window.clearTimeout(timer);
      worker.terminate();
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Waveform worker timed out"));
    }, WAVEFORM_WORKER_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<WorkerPeaksResult | WorkerPeaksError>) => {
      if (settled) return;
      settled = true;
      cleanup();
      const data = event.data;
      if ("error" in data) {
        reject(new Error(`Waveform worker failed: ${data.error}`));
        return;
      }
      resolve(data);
    };
    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Waveform worker errored"));
    };
    file
      .arrayBuffer()
      .then((buffer) => {
        if (settled) return;
        worker.postMessage({ buffer, peakCount }, [buffer]);
      })
      .catch((error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error instanceof Error ? error : new Error("Could not read the file"));
      });
  });
}

/**
 * Decode the file's audio and compute its peaks. Returns null when
 * the file is over the decode cap, has no decodable audio, or the
 * decode fails on both paths — the caller treats that as "no
 * waveform yet" (the pseudo-waveform fallback stays), never as an
 * import failure.
 */
export async function decodePeaks(
  file: File,
  deps: DecodePeaksDeps = {},
): Promise<DecodedPeaks | null> {
  if (file.size > WAVEFORM_DECODE_MAX_BYTES) return null;
  const peakCount = deps.peakCount ?? WAVEFORM_PEAK_COUNT;

  // Worker first: the decode runs off the main thread.
  const createWorker = deps.createWorker ?? defaultCreateWorker;
  try {
    const result = await decodeInWorker(file, peakCount, createWorker);
    return { ...result, usedWorker: true };
  } catch {
    // Fall through to the main-thread decode below.
  }

  // Main-thread fallback: decodeAudioData is async, and the buffer
  // is read fresh here (the worker path transferred its copy away).
  const createAudioContext = deps.createAudioContext ?? defaultCreateAudioContext;
  const context = createAudioContext();
  if (context === null) return null;
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const channels: Float32Array[] = [];
    for (let i = 0; i < buffer.numberOfChannels; i += 1) {
      channels.push(buffer.getChannelData(i));
    }
    return {
      peaks: computePeaks(channels, peakCount),
      durationUs: secondsToUs(buffer.duration),
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
      usedWorker: false,
    };
  } catch {
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}
