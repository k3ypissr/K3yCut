/**
 * ONNX background removal (Step 11, web-only) — EXPERIMENTAL.
 *
 * Person segmentation runs entirely in the browser on ONNX Runtime
 * Web via transformers.js: the `Xenova/modnet` image-segmentation
 * pipeline (quantized MODNet, ~7 MB download on first use). The
 * pipeline tries wasm (CPU) first and falls back to WebGPU
 * when wasm cannot load; the device that actually loaded is
 * reported in the model manager.
 *
 * How it plugs into the preview: the compositor (`src/playback/
 * compositor.ts`) asks `getMask` for the current frame of a clip
 * with the `bg-remove` effect. Masks are computed lazily, one per
 * distinct source frame (quantised to the project frame rate),
 * cached, and applied with `destination-in` — a frame with no mask
 * yet draws unmasked while its mask computes in the background,
 * and the mask appears on the next redraw (the engine redraws
 * every frame while playing). Nothing is ever faked: a mask that
 * was not computed is simply absent, and the debug handle reports
 * exactly how many masks exist.
 *
 * Quality on real people is NOT verified in this VM (the test
 * media has no person in frame) — the panel labels the feature
 * experimental and the verification status is reported honestly.
 */

import { isLoadTimeout, loadTransformers, withTimeout } from "./loader";
import type { ModelLoadProgress, TransformersDevice, TransformersLib, TransformersPipeline } from "./loader";
import { aiModelById, nextAiRunId, useAiModelStore } from "./models";
import { loadSettings } from "../settings/settings";
import type { HardwareAcceleration } from "../settings/settings";

/** MODNet runs at this resolution (its preprocessor resizes to it). */
export const BG_SEGMENT_SIZE = 512;

export const BG_REMOVE_MODEL_ID = "Xenova/modnet";

/**
 * Time-box for one device attempt. The 7 MB model + session
 * creation takes ~17 s when the network is healthy; 120 s is a
 * generous multiple, and a stall past it means the download hung
 * (see the note in loadBgPipeline) — fail loudly so the user can
 * retry instead of watching "downloading" forever.
 */
export const BG_LOAD_TIMEOUT_MS = 120_000;

/**
 * One device attempt for loadBgPipeline. The progress callback
 * ignores events from a superseded run: a timed-out attempt whose
 * fetch later un-stalls must not overwrite the retry's progress.
 */
async function loadBgPipelineForDevice(
  lib: TransformersLib,
  device: TransformersDevice,
  runId: number,
  onProgress: (progress: number, file: string | null) => void,
): Promise<TransformersPipeline> {
  return lib.pipeline("image-segmentation", BG_REMOVE_MODEL_ID, {
    // See whisper.ts: transformers.js 3.x wants dtype "q8"
    // for the quantized ONNX files; "quantized" throws.
    dtype: "q8",
    device,
    progress_callback: (progress: ModelLoadProgress) => {
      if (bgPipelineRunId !== runId) return;
      reportBgProgress(progress);
      onProgress(progress.progress, progress.file);
    },
  });
}

export interface BgMask {
  /** Alpha matte, 0–255, row-major at `width` × `height`. */
  data: Uint8Array;
  width: number;
  height: number;
}

/** One cached mask, keyed by clip + source frame. */
export interface BgMaskEntry {
  key: string;
  clipId: string;
  frameIndex: number;
  mask: BgMask;
}

const maskCache = new Map<string, BgMaskEntry>();
let maskVersion = 0;
let masksComputed = 0;
let masksApplied = 0;
let lastDevice: TransformersDevice | null = null;
let lastError: string | null = null;

/** Bump counter: changes whenever a mask lands in the cache. */
export function bgMaskVersion(): number {
  return maskVersion;
}

export function bgMaskStats(): {
  cached: number;
  computed: number;
  applied: number;
  device: TransformersDevice | null;
  error: string | null;
} {
  return {
    cached: maskCache.size,
    computed: masksComputed,
    applied: masksApplied,
    device: lastDevice,
    error: lastError,
  };
}

/** Count a mask application (compositor calls this when it draws one). */
export function noteMaskApplied(): void {
  masksApplied += 1;
}

/** Test seam: drop every cached mask and counter. */
export function clearBgMasks(): void {
  maskCache.clear();
  maskVersion = 0;
  masksComputed = 0;
  masksApplied = 0;
}

export function bgMaskKey(clipId: string, frameIndex: number): string {
  return `${clipId}:${frameIndex}`;
}

export function getBgMask(clipId: string, frameIndex: number): BgMask | undefined {
  return maskCache.get(bgMaskKey(clipId, frameIndex))?.mask;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface SegmentationMask {
  data: Uint8Array;
  width: number;
  height: number;
}

function asSegmentationMask(value: unknown): SegmentationMask | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const first = value[0];
  if (!isRecord(first)) return null;
  const mask = first.mask;
  if (!isRecord(mask)) return null;
  const data = mask.data;
  const width = mask.width;
  const height = mask.height;
  if (typeof width !== "number" || typeof height !== "number") return null;
  // RawImage data is a Uint8ClampedArray (occasionally Uint8Array).
  if (!ArrayBuffer.isView(data)) return null;
  const bytes =
    data instanceof Uint8Array
      ? data
      : Uint8Array.from(data as unknown as ArrayLike<number>);
  if (bytes.length !== width * height) return null;
  return { data: bytes, width, height };
}

let bgPipeline: TransformersPipeline | null = null;
let bgPipelineDevice: TransformersDevice | null = null;
let bgPipelineRunId = 0;

export function getBgPipelineDevice(): TransformersDevice | null {
  return bgPipelineDevice;
}

function reportBgProgress(progress: ModelLoadProgress): void {
  const store = useAiModelStore.getState();
  const state = store.models["bg-remove"];
  if (state.status !== "downloading") return;
  store.setModel("bg-remove", {
    progress: Math.min(1, Math.max(0, progress.progress)),
    file: progress.file,
  });
}

/**
 * Device attempt order for the segmentation pipeline, from the
 * Settings → Hardware acceleration preference (Step 12). `auto`
 * is wasm (CPU) first with a WebGPU fallback — the Step 11 default,
 * because wasm always works while a WebGPU attempt can fail or hang
 * on machines without a usable adapter; `webgpu` tries WebGPU first
 * (faster where it works) with a wasm fallback; `cpu` never tries
 * WebGPU at all.
 */
export function bgDeviceOrder(
  hardwareAcceleration: HardwareAcceleration,
): TransformersDevice[] {
  if (hardwareAcceleration === "webgpu") return ["webgpu", "wasm"];
  if (hardwareAcceleration === "cpu") return ["wasm"];
  return ["wasm", "webgpu"];
}

/**
 * Load the segmentation pipeline, trying wasm CPU first and falling
 * back to WebGPU (see the note in the body: a WebGPU attempt can
 * fail instead of loading on machines without a usable adapter).
 * `isCancelled` is checked between attempts; a cancelled load is
 * discarded, never marked ready.
 */
export async function loadBgPipeline(
  onProgress: (progress: number, file: string | null) => void,
  isCancelled: () => boolean,
): Promise<TransformersDevice> {
  if (bgPipeline !== null && bgPipelineDevice !== null) {
    onProgress(1, null);
    return bgPipelineDevice;
  }
  const runId = nextAiRunId();
  bgPipelineRunId = runId;
  const store = useAiModelStore.getState();
  store.setModel("bg-remove", { status: "downloading", progress: 0, file: null, error: null });
  const lib = await loadTransformers();
  // Device order comes from Settings → Hardware acceleration
  // (Step 12): see bgDeviceOrder below. Each attempt is also
  // time-boxed (BG_LOAD_TIMEOUT_MS): a model download whose fetch
  // stalls — observed in this VM, where the config-file requests
  // hung for 6+ min behind the sandbox proxy with no response —
  // must fail with a clear error instead of leaving the panel stuck
  // on "downloading" forever, so the user can retry on a fresh
  // connection.
  const devices = bgDeviceOrder(loadSettings().hardwareAcceleration);
  let lastFailure = "Could not load the segmentation model";
  for (const device of devices) {
    if (isCancelled()) break;
    try {
      onProgress(0, null);
      const pipeline = await withTimeout(
        loadBgPipelineForDevice(lib, device, runId, onProgress),
        BG_LOAD_TIMEOUT_MS,
        `Background-removal model load timed out after ${BG_LOAD_TIMEOUT_MS / 1000} s — the download stalled; check your connection and try again`,
      );
      if (isCancelled() || bgPipelineRunId !== runId) {
        throw new Error("Background-removal load cancelled");
      }
      bgPipeline = pipeline;
      bgPipelineDevice = device;
      lastDevice = device;
      const deviceLabel = device === "webgpu" ? "WebGPU" : "wasm (CPU)";
      store.setModel("bg-remove", { status: "ready", progress: 1, file: null, device: deviceLabel });
      onProgress(1, null);
      return device;
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
      // A timeout means the download stalled: the next device
      // needs the same files over the same stalled connection, so
      // trying it would only burn another timeout. A fast wasm
      // failure still falls through to WebGPU.
      if (isLoadTimeout(error) || device === "webgpu") break;
    }
  }
  lastError = lastFailure;
  if (!isCancelled()) {
    store.setModel("bg-remove", { status: "error", progress: 0, file: null, error: lastFailure });
  } else {
    store.setModel("bg-remove", { status: "cancelled", progress: 0, file: null, error: null });
  }
  throw new Error(lastFailure);
}

/**
 * Run segmentation on one frame. `frame` is any canvas holding the
 * frame (the caller draws the source at any size; the pipeline
 * resizes to 512). Returns the alpha matte, or null when the model
 * returns no mask.
 */
export async function segmentFrame(
  frame: HTMLCanvasElement,
  onProgress: (progress: number, file: string | null) => void,
  isCancelled: () => boolean,
): Promise<BgMask | null> {
  await loadBgPipeline(onProgress, isCancelled);
  if (bgPipeline === null || isCancelled()) return null;
  const result: unknown = await bgPipeline(frame, {});
  if (isCancelled()) return null;
  const mask = asSegmentationMask(result);
  if (mask === null) return null;
  // The pipeline returns a 0–255 grayscale mask; MODNet's matte is
  // already an alpha value per pixel.
  return { data: mask.data, width: mask.width, height: mask.height };
}

/**
 * Request a mask for one source frame, fire-and-forget: the mask
 * lands in the cache and `onReady` fires, so the compositor can
 * pick it up on its next draw. Concurrent requests for the same
 * key collapse to one, and at most two segmentations run at once —
 * during playback the compositor asks every frame, and without the
 * cap dozens of in-flight inferences would thrash the WASM
 * runtime. A request that is already cached calls `onReady`
 * immediately.
 */
const pendingMasks = new Map<string, Promise<BgMask | null>>();
const MAX_IN_FLIGHT_MASKS = 2;

export function requestBgMask(
  clipId: string,
  frameIndex: number,
  frame: HTMLCanvasElement,
  onReady: () => void,
): void {
  const key = bgMaskKey(clipId, frameIndex);
  if (maskCache.has(key)) {
    onReady();
    return;
  }
  const pending = pendingMasks.get(key);
  if (pending !== undefined) {
    void pending.then(() => onReady());
    return;
  }
  if (pendingMasks.size >= MAX_IN_FLIGHT_MASKS) {
    // At capacity: this frame stays unmasked; a later frame's
    // request will get a slot. Never queue unbounded work.
    return;
  }
  const run = segmentFrame(frame, () => undefined, () => false)
    .then((mask) => {
      if (mask !== null) {
        maskCache.set(key, { key, clipId, frameIndex, mask });
        masksComputed += 1;
        maskVersion += 1;
      }
      pendingMasks.delete(key);
      onReady();
      return mask;
    })
    .catch(() => {
      pendingMasks.delete(key);
      onReady();
      return null;
    });
  pendingMasks.set(key, run);
}

/** Model info for the manager UI. */
export function bgModelInfo(): { id: "bg-remove"; hubId: string; sizeLabel: string } {
  const info = aiModelById("bg-remove");
  return { id: "bg-remove", hubId: info.hubId, sizeLabel: info.sizeLabel };
}
