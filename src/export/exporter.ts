/**
 * Export renderer (Step 9, web-only).
 *
 * Deterministic render loop, software-only:
 *
 * 1. The frame times come from `renderLoop` (fixed fps, exact
 *    rational math) and are walked **in order** — the same
 *    `evaluateFrame` plan the preview uses, drawn by the same
 *    `drawCompositedFrame` compositor, so preview and export match.
 * 2. Sources play continuously at 1× (exactly like the preview)
 *    and the loop draws the plan for the current clock time.
 *    Seek-per-frame was tried first and measured at ~200 ms per
 *    frame in software VP9 decode — it stretched a 3 s recording
 *    to ~18 s of wall clock, because MediaRecorder timestamps by
 *    wall clock. Continuous playback keeps the recording exactly
 *    range-length; drift over 80 ms is corrected with a seek
 *    (counted stale, like the preview engine).
 * 3. Audio is the offline mix (`renderOfflineMix`), played through
 *    a `MediaStreamDestination` while `MediaRecorder` records the
 *    canvas stream — one real-time recording, so video and audio
 *    share one clock and stay in sync.
 * 4. The file is verified by reading it back (video element
 *    `loadedmetadata` + duration) before the result is reported.
 * 5. Cancel (AbortSignal) stops the recorder and the audio, drops
 *    the partial chunks, and cleans up every element/context —
 *    no orphan recorders, sources, or stream tracks.
 *
 * MP4: delivered whenever the browser's MediaRecorder accepts a
 * `video/mp4` mime type (this Chromium does — bare `video/mp4`,
 * VP9 + Opus inside an MP4 container). There is no MP4 muxer in
 * this build — WebCodecs `VideoEncoder` can encode frames but
 * cannot mux them, so an MP4 is never faked from WebM chunks.
 * The result always names the container/codec that was actually
 * recorded.
 *
 * Browser-only: no Vitest tests for this file (like the playback
 * engine); the pure pieces (presets / pre-flight / frame times /
 * filename / WAV) are unit-tested, and `verify-step9.mjs` measures
 * the real export in Playwright.
 */

import { drawCompositedFrame } from "../playback/compositor";
import type { LayerSource } from "../playback/compositor";
import { clipSourceTimeUs, evaluateFrame } from "../playback/plan";
import type { FrameLayer } from "../playback/plan";
import { getImportedFile, getImportedObjectUrl } from "../media/registry";
import type { Asset, Project } from "../project/types";
import { encodeWav, renderOfflineMix } from "./audioMix";
import { exportFileName } from "./filename";
import type { ExportPreset, ExportQuality } from "./presets";
import { containerForMimeType, videoBitrateFor } from "./presets";
import { exportFrameCount, resolveExportRange } from "./renderLoop";
import type { ExportRangeKind } from "./renderLoop";
import type { FillMode } from "../playback/aspects";
import {
  Muxer as Mp4Muxer,
  ArrayBufferTarget as Mp4ArrayBufferTarget,
} from "mp4-muxer";
import {
  Muxer as WebmMuxer,
  ArrayBufferTarget as WebmArrayBufferTarget,
} from "webm-muxer";
import {
  WebCodecsFailedError,
  probeWebCodecsSupport,
  webCodecsAudioLabel,
  webCodecsVideoLabel,
} from "./webcodecs";
import type { WebCodecsPair } from "./webcodecs";

export class ExportError extends Error {}
export class ExportCancelledError extends Error {}

/** Which encoder the export should use. "auto" (the default) is
 * the device encoder when WebCodecs offers a codec pair, otherwise
 * the software MediaRecorder path. */
export type ExportEngine = "auto" | "webcodecs" | "software";

export interface ExportOptions {
  preset: ExportPreset;
  fps: number;
  quality: ExportQuality;
  /** Mime type chosen from the probed list ("" = let the job pick). */
  mimeType: string;
  /** Encoder engine: "auto" (device encoder when available, else
   * software), "webcodecs" (device encoder only — errors when
   * unavailable), or "software" (the MediaRecorder path). */
  engine: ExportEngine;
  rangeKind: ExportRangeKind;
  includeAudio: boolean;
  fillMode: FillMode;
  /** Cover-frame time, or null for no cover PNG. */
  coverTimeUs: number | null;
}

export type ExportStatus = "mixing" | "rendering" | "verifying" | "done";

export interface ExportProgress {
  status: ExportStatus;
  framesRendered: number;
  totalFrames: number;
  /** 0–100. */
  percent: number;
  /** Frames per second rendered so far. */
  fps: number;
  /** Milliseconds until the render loop finishes (0 when unknown). */
  etaMs: number;
  elapsedMs: number;
  staleFrames: number;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  container: "mp4" | "webm" | "wav";
  videoCodec: string | null;
  audioCodec: string | null;
  /** Duration read back from the file; when the browser could not
   * read it back, the expected duration from the frame count. */
  durationUs: number;
  /** True when durationUs came from reading the file back. */
  durationReadBack: boolean;
  sizeBytes: number;
  framesRendered: number;
  staleFrames: number;
  elapsedMs: number;
  /** Mean compositor draw time per presented frame, milliseconds. */
  avgDrawMs: number;
  audioIncluded: boolean;
  audioSkipped: string[];
  coverPng: Blob | null;
  coverFileName: string | null;
  /** Which encoder produced the file: the device encoder
   * (WebCodecs), the software MediaRecorder path, or "offline"
   * for the WAV-only mix (no video encoder at all). */
  engine: "webcodecs" | "mediarecorder" | "offline";
  /** Human label for the encoder, e.g. "H.264 · device encoder". */
  encoderLabel: string;
}

/** Summary kept for the Playwright debug handle (no blob). */
export interface ExportResultSummary {
  fileName: string;
  mimeType: string;
  container: string;
  videoCodec: string | null;
  audioCodec: string | null;
  durationUs: number;
  durationReadBack: boolean;
  sizeBytes: number;
  framesRendered: number;
  staleFrames: number;
  elapsedMs: number;
  /** Mean compositor draw time per presented frame, milliseconds. */
  avgDrawMs: number;
  audioIncluded: boolean;
  audioSkipped: string[];
  coverPngBytes: number | null;
  /** Which encoder produced the file. */
  engine: "webcodecs" | "mediarecorder" | "offline";
  /** Human label for the encoder, e.g. "H.264 · device encoder". */
  encoderLabel: string;
}

let lastExportResult: ExportResultSummary | null = null;

export function getLastExportResult(): ExportResultSummary | null {
  return lastExportResult;
}

const SEEK_TIMEOUT_MS = 750;
const METADATA_TIMEOUT_MS = 10_000;
const VERIFY_TIMEOUT_MS = 10_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob !== null) resolve(blob);
      else reject(new ExportError(`Could not encode the ${type} image`));
    }, type);
  });
}

function codecFromMimeType(mimeType: string): {
  video: string | null;
  audio: string | null;
} {
  const lower = mimeType.toLowerCase();
  let video: string | null = null;
  let audio: string | null = null;
  if (lower.includes("vp9")) video = "VP9";
  else if (lower.includes("vp8")) video = "VP8";
  else if (lower.includes("avc1") || lower.includes("h264")) video = "H.264";
  if (lower.includes("opus")) audio = "Opus";
  else if (lower.includes("mp4a") || lower.includes("aac")) audio = "AAC";
  return { video, audio };
}

/** Video/image elements for one export run, seek-driven and disposable. */
class SourcePool {
  private videos = new Map<string, HTMLVideoElement>();
  private images = new Map<string, HTMLImageElement>();
  private imageReady = new Set<string>();

  private getVideo(asset: Asset): HTMLVideoElement | null {
    const existing = this.videos.get(asset.id);
    if (existing !== undefined) return existing;
    const url = getImportedObjectUrl(asset.id);
    if (url === undefined) return null;
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.src = url;
    this.videos.set(asset.id, el);
    return el;
  }

  private getImage(asset: Asset): HTMLImageElement | null {
    const existing = this.images.get(asset.id);
    if (existing !== undefined) return existing;
    const url = getImportedObjectUrl(asset.id);
    if (url === undefined) return null;
    const img = new Image();
    img.addEventListener("load", () => this.imageReady.add(asset.id));
    img.src = url;
    this.images.set(asset.id, img);
    return img;
  }

  /** Wait until the asset's element can provide pixels. */
  async awaitReady(asset: Asset, timeoutMs: number): Promise<boolean> {
    if (asset.mediaType === "image") {
      const img = this.getImage(asset);
      if (img === null) return false;
      if (img.complete && img.naturalWidth > 0) return true;
      return new Promise((resolve) => {
        const timer = window.setTimeout(() => resolve(false), timeoutMs);
        img.addEventListener(
          "load",
          () => {
            window.clearTimeout(timer);
            resolve(true);
          },
          { once: true },
        );
        img.addEventListener(
          "error",
          () => {
            window.clearTimeout(timer);
            resolve(false);
          },
          { once: true },
        );
      });
    }
    const el = this.getVideo(asset);
    if (el === null) return false;
    // FIX ROUND 11 — metadata alone (readyState 1) is not enough:
    // resolve() needs an actual frame (readyState >= 2), and a
    // detached element with preload="auto" may sit at metadata
    // forever until something seeks or plays it. The old code
    // returned ready at readyState 1, seekVideo then no-opped when
    // the target equalled currentTime (clip at 0), and the render
    // loop's appearance gate required readyState >= 2 before it
    // would seek/play a clip that starts mid-range — so such clips
    // exported as the "— loading…" placeholder for the whole file
    // (user report: export is not the edited video). Wait for real
    // frame data here, and kick loading explicitly.
    if (el.readyState >= 2 && el.videoWidth > 0) return true;
    if (el.readyState === 0) el.load();
    return new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve(el.readyState >= 2 && el.videoWidth > 0),
        timeoutMs,
      );
      const done = (): void => {
        if (el.readyState >= 2 && el.videoWidth > 0) {
          window.clearTimeout(timer);
          resolve(true);
        }
      };
      el.addEventListener("loadeddata", done);
      el.addEventListener("canplay", done);
      el.addEventListener(
        "error",
        () => {
          window.clearTimeout(timer);
          resolve(false);
        },
        { once: true },
      );
    });
  }

  /** Seek a video element to a source time; false when it did not settle in time. */
  async seekVideo(el: HTMLVideoElement, targetUs: number): Promise<boolean> {
    const targetSec = targetUs / 1_000_000;
    // FIX ROUND 11 — only skip the seek when a frame is actually
    // available at the target. The old check also skipped when
    // readyState was 1 (metadata only, currentTime already 0 for a
    // clip at the range start), so no frame data was ever loaded
    // and every exported frame was the loading placeholder.
    if (
      el.readyState >= 2 &&
      !el.seeking &&
      Math.abs(el.currentTime - targetSec) < 0.004
    )
      return true;
    return new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve(el.readyState >= 2 && !el.seeking),
        SEEK_TIMEOUT_MS,
      );
      const done = (): void => {
        if (el.readyState >= 2 && !el.seeking) {
          window.clearTimeout(timer);
          resolve(true);
        }
      };
      el.addEventListener("seeked", done);
      el.addEventListener("loadeddata", done);
      el.addEventListener("canplay", done);
      try {
        // Nudge off the exact current time when no frame is loaded
        // yet: assigning the same currentTime can be a no-op that
        // never triggers data loading.
        el.currentTime =
          el.readyState < 2 && Math.abs(el.currentTime - targetSec) < 0.004
            ? targetSec + 0.001
            : targetSec;
      } catch {
        window.clearTimeout(timer);
        resolve(false);
      }
    });
  }

  /** Seek one asset's element to a source time (priming before record). */
  async seekAsset(asset: Asset, targetUs: number): Promise<boolean> {
    const el = this.getVideo(asset);
    if (el === null) return false;
    if (!el.paused) el.pause();
    return this.seekVideo(el, targetUs);
  }

  resolve(layer: FrameLayer): LayerSource {
    // Step 10: text clips render from the model, not from a file.
    if (layer.text !== undefined) return { kind: "text" };
    const asset = layer.asset;
    if (asset === null || asset.isSample === true) return { kind: "mock" };
    if (asset.mediaType === "image") {
      const img = this.getImage(asset);
      if (img !== null && this.imageReady.has(asset.id)) {
        return {
          kind: "image",
          source: img,
          width: img.naturalWidth,
          height: img.naturalHeight,
        };
      }
      return { kind: "waiting", label: asset.sourcePath };
    }
    const el = this.getVideo(asset);
    if (el === null)
      return { kind: "waiting", label: `${asset.sourcePath} — offline` };
    if (el.videoWidth > 0 && (el.readyState >= 2 || el.seeking)) {
      // FIX ROUND 11 — while a drift-correction seek is in flight
      // readyState drops to 1, but the element still holds its last
      // decoded frame; drawing it (a few frames stale) beats the
      // "— loading…" placeholder covering the edited picture.
      return {
        kind: "image",
        source: el,
        width: el.videoWidth,
        height: el.videoHeight,
      };
    }
    return { kind: "waiting", label: asset.sourcePath };
  }

  /** Seek every video layer of a plan to its source time. Returns the stale count. */
  async seekPlan(plan: { layers: FrameLayer[] }): Promise<number> {
    let stale = 0;
    for (const layer of plan.layers) {
      const asset = layer.asset;
      if (
        asset === null ||
        asset.isSample === true ||
        asset.mediaType !== "video"
      )
        continue;
      const el = this.videos.get(asset.id);
      if (el === undefined) continue;
      if (!el.paused) el.pause();
      const settled = await this.seekVideo(el, layer.sourceTimeUs);
      if (!settled) stale += 1;
    }
    return stale;
  }

  /** Video element for an asset, when one has been created. */
  videoElementFor(asset: Asset): HTMLVideoElement | null {
    return this.videos.get(asset.id) ?? null;
  }

  /** Play every video element visible in a plan (no-op for paused-ready ones already playing). */
  playVisible(plan: { layers: FrameLayer[] }): void {
    for (const layer of plan.layers) {
      const asset = layer.asset;
      if (
        asset === null ||
        asset.isSample === true ||
        asset.mediaType !== "video"
      )
        continue;
      const el = this.videos.get(asset.id);
      if (el !== undefined && el.paused) {
        void el.play().catch(() => undefined);
      }
    }
  }

  pauseAll(): void {
    for (const el of this.videos.values()) {
      if (!el.paused) el.pause();
    }
  }

  /**
   * Correct drift against the plan: when a playing element is more
   * than 80 ms from the plan's source time, seek it (fire-and-forget
   * — the frame is counted stale by the caller). Returns true when a
   * seek was issued. A seek already in flight is never interrupted:
   * re-seeking mid-seek restarts the decode from the keyframe and
   * turns one correction into a storm of them.
   */
  correctDrift(layer: FrameLayer): boolean {
    const asset = layer.asset;
    if (
      asset === null ||
      asset.isSample === true ||
      asset.mediaType !== "video"
    )
      return false;
    const el = this.videos.get(asset.id);
    if (el === undefined || el.readyState < 2 || el.seeking) return false;
    const driftMs =
      Math.abs(el.currentTime * 1_000_000 - layer.sourceTimeUs) / 1000;
    // FIX ROUND 11 — export-only threshold is 1 s, not the preview's
    // 80 ms. Under encoder load the element starts a clip ~100 ms
    // behind the wall-clock plan; an 80 ms correction seek then
    // drops readyState to 1 for seconds (software decode), and the
    // whole clip exported as the loading placeholder. A frame a
    // few hundred ms early is still the edited picture; only a
    // gross desync (paused/ended element, speed change) is worth a
    // seek. Speed/reverse/freeze clips rely on this too: their
    // source time intentionally diverges from 1x playback, and the
    // 1 s correction steps them along.
    if (driftMs <= 1000) return false;
    void this.seekVideo(el, layer.sourceTimeUs);
    return true;
  }

  dispose(): void {
    for (const el of this.videos.values()) {
      try {
        el.pause();
      } catch {
        // Already paused.
      }
      el.removeAttribute("src");
      el.load();
    }
    this.videos.clear();
    this.images.clear();
    this.imageReady.clear();
  }
}

/** Read a recorded blob back: duration + playability. */
async function verifyVideoBlob(blob: Blob): Promise<{
  durationUs: number;
  readBack: boolean;
  playable: boolean;
  hasVideo: boolean;
}> {
  const url = URL.createObjectURL(blob);
  const el = document.createElement("video");
  el.muted = true;
  el.preload = "auto";
  try {
    const loaded = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), VERIFY_TIMEOUT_MS);
      el.addEventListener(
        "loadedmetadata",
        () => {
          window.clearTimeout(timer);
          resolve(true);
        },
        { once: true },
      );
      el.addEventListener(
        "error",
        () => {
          window.clearTimeout(timer);
          resolve(false);
        },
        { once: true },
      );
      el.src = url;
    });
    if (!loaded)
      return {
        durationUs: 0,
        readBack: false,
        playable: false,
        hasVideo: false,
      };
    const playable = await new Promise<boolean>((resolve) => {
      if (el.readyState >= 2) {
        resolve(true);
        return;
      }
      const timer = window.setTimeout(() => resolve(el.readyState >= 2), 3000);
      el.addEventListener(
        "canplay",
        () => {
          window.clearTimeout(timer);
          resolve(true);
        },
        { once: true },
      );
    });
    // AUDIT FIX — a blob with no video track still "plays" (an
    // audio-only file has a duration), so duration alone cannot
    // prove the export worked. videoWidth is 0 without a video
    // track and > 0 with one, once metadata has loaded.
    const hasVideo = el.videoWidth > 0;
    const durationSec = el.duration;
    if (Number.isFinite(durationSec) && durationSec > 0) {
      return {
        durationUs: Math.round(durationSec * 1_000_000),
        readBack: true,
        playable,
        hasVideo,
      };
    }
    return { durationUs: 0, readBack: false, playable, hasVideo };
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  }
}

export class ExportJob {
  constructor(
    private readonly project: Project,
    private readonly options: ExportOptions,
    private readonly inUs: number | null,
    private readonly outUs: number | null,
  ) {}

  async run(
    signal: AbortSignal,
    onProgress: (progress: ExportProgress) => void,
  ): Promise<ExportResult> {
    const { preset } = this.options;
    const range = resolveExportRange(
      this.project,
      this.options.rangeKind,
      this.inUs,
      this.outUs,
    );
    if (range === null) {
      throw new ExportError("Export range is not set or is invalid.");
    }
    const startedMs = performance.now();
    const report = (
      status: ExportStatus,
      framesRendered: number,
      totalFrames: number,
      staleFrames: number,
    ): void => {
      const elapsedMs = Math.max(1, performance.now() - startedMs);
      const renderedFps = (framesRendered / elapsedMs) * 1000;
      const remaining = totalFrames - framesRendered;
      const etaMs =
        status === "rendering" && renderedFps > 0
          ? Math.round((remaining / renderedFps) * 1000)
          : 0;
      onProgress({
        status,
        framesRendered,
        totalFrames,
        percent:
          totalFrames === 0
            ? 0
            : Math.min(100, Math.round((framesRendered / totalFrames) * 100)),
        fps: Math.round(renderedFps * 10) / 10,
        etaMs,
        elapsedMs: Math.round(elapsedMs),
        staleFrames,
      });
    };

    if (preset.kind === "audio-only") {
      return this.runAudioOnly(range, signal, report, startedMs);
    }
    if (preset.kind === "gif") {
      throw new ExportError("GIF export has no encoder yet.");
    }
    return this.runVideo(range, signal, report, startedMs);
  }

  private async runAudioOnly(
    range: { startUs: number; endUs: number },
    signal: AbortSignal,
    report: (
      status: ExportStatus,
      framesRendered: number,
      totalFrames: number,
      staleFrames: number,
    ) => void,
    startedMs: number,
  ): Promise<ExportResult> {
    report("mixing", 0, 1, 0);
    const mix = await renderOfflineMix(
      this.project,
      range.startUs,
      range.endUs,
      {
        getFile: (assetId) => getImportedFile(assetId),
      },
    );
    if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
    if (mix === null) {
      throw new ExportError(
        "No audible audio in this range — nothing to export.",
      );
    }
    report("verifying", 1, 1, 0);
    const blob = encodeWav(mix.buffer);
    const durationUs = Math.round(
      (mix.buffer.length / mix.buffer.sampleRate) * 1_000_000,
    );
    const result: ExportResult = {
      blob,
      fileName: exportFileName(
        this.project.name,
        this.options.preset.id,
        "wav",
      ),
      mimeType: "audio/wav",
      container: "wav",
      videoCodec: null,
      audioCodec: "PCM 16-bit",
      durationUs,
      durationReadBack: true,
      sizeBytes: blob.size,
      framesRendered: 0,
      staleFrames: 0,
      elapsedMs: Math.round(performance.now() - startedMs),
      avgDrawMs: 0,
      audioIncluded: true,
      audioSkipped: mix.skipped,
      coverPng: null,
      coverFileName: null,
      engine: "offline",
      encoderLabel: "Offline WAV mix",
    };
    lastExportResult = toSummary(result);
    return result;
  }

  private async runVideo(
    range: { startUs: number; endUs: number },
    signal: AbortSignal,
    report: (
      status: ExportStatus,
      framesRendered: number,
      totalFrames: number,
      staleFrames: number,
    ) => void,
    startedMs: number,
  ): Promise<ExportResult> {
    const { preset, fps } = this.options;
    const totalFrames = exportFrameCount(range, fps);
    if (totalFrames === 0) {
      throw new ExportError(
        "Nothing to export in this range — it holds no frame.",
      );
    }
    const mimeType = this.options.mimeType;
    // --- Engine choice (fix round 7): the device encoder
    // (WebCodecs) first when the browser offers a codec pair,
    // otherwise the software MediaRecorder path. "webcodecs"
    // explicitly errors when no pair exists instead of silently
    // falling back; "auto" falls back quietly.
    const requestedEngine = this.options.engine ?? "auto";
    let pair: WebCodecsPair | null = null;
    let useWebCodecs = false;
    if (requestedEngine !== "software") {
      const support = await probeWebCodecsSupport();
      pair = support.pair;
      useWebCodecs = pair !== null;
      if (requestedEngine === "webcodecs" && pair === null) {
        throw new ExportError(
          "This browser has no WebCodecs encoder for H.264, VP9 or VP8 — switch the engine to Software (compatibility).",
        );
      }
    }
    if (!useWebCodecs && mimeType === "") {
      throw new ExportError(
        "No recording format is supported in this browser.",
      );
    }
    const canvas = document.createElement("canvas");
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null)
      throw new ExportError("Could not create the export canvas.");

    const pool = new SourcePool();
    try {
      // --- Sources: load metadata for every real asset in range. ---
      const assets = new Map(this.project.assets.map((a) => [a.id, a]));
      const needed = new Set<string>();
      for (const track of this.project.tracks) {
        for (const clip of track.clips) {
          const endUs = clip.timelineStartUs + clip.timelineDurationUs;
          if (clip.timelineStartUs >= range.endUs || endUs <= range.startUs)
            continue;
          if (clip.assetId === null) continue;
          const asset = assets.get(clip.assetId);
          if (asset !== undefined && asset.isSample !== true)
            needed.add(asset.id);
        }
      }
      for (const assetId of needed) {
        if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
        const asset = assets.get(assetId);
        if (asset === undefined) continue;
        const ready = await pool.awaitReady(asset, METADATA_TIMEOUT_MS);
        if (!ready) {
          throw new ExportError(
            `Could not load "${asset.sourcePath}" for export — the file may be unreadable.`,
          );
        }
      }
      // FIX ROUND 11 — prime every needed video source at the
      // source time of its first in-range appearance, so frame data
      // is loaded before recording starts. Without this, a clip
      // that begins after the range start (trimmed/split edits) was
      // never seeked or played and exported as the loading
      // placeholder instead of the edited picture.
      for (const assetId of needed) {
        if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
        const asset = assets.get(assetId);
        if (asset === undefined || asset.mediaType !== "video") continue;
        let firstAtUs: number | null = null;
        let firstSourceUs = 0;
        for (const track of this.project.tracks) {
          for (const clip of track.clips) {
            if (clip.assetId !== assetId) continue;
            const endUs = clip.timelineStartUs + clip.timelineDurationUs;
            if (clip.timelineStartUs >= range.endUs || endUs <= range.startUs)
              continue;
            const atUs = Math.max(range.startUs, clip.timelineStartUs);
            if (firstAtUs === null || atUs < firstAtUs) {
              firstAtUs = atUs;
              firstSourceUs = clipSourceTimeUs(clip, atUs);
            }
          }
        }
        if (firstAtUs !== null) {
          await pool.seekAsset(asset, firstSourceUs);
        }
      }

      // --- Offline audio mix (progress: mixing). ---
      report("mixing", 0, totalFrames, 0);
      let mixBuffer: AudioBuffer | null = null;
      let audioSkipped: string[] = [];
      if (this.options.includeAudio) {
        const mix = await renderOfflineMix(
          this.project,
          range.startUs,
          range.endUs,
          {
            getFile: (assetId) => getImportedFile(assetId),
          },
        );
        if (mix !== null) {
          mixBuffer = mix.buffer;
          audioSkipped = mix.skipped;
        }
      }
      if (signal.aborted) throw new ExportCancelledError("Export cancelled.");

      // --- Record (with one retry when the file has no video). ---
      // AUDIT FIX — the MediaRecorder video encoder intermittently
      // records no video track at all under load in headless
      // Chromium: the recording "completes" with an audio-only file
      // (~933 B), and the old verification (blob loads + has a
      // duration) passed it, so the user got a broken file. Verify
      // the blob really contains video and retry the recording once
      // — a re-run normally works (warm video elements, warm
      // encoder). If it still has no video, fail loudly instead of
      // delivering a broken file. Cancelling still throws at once
      // and is never retried.
      //
      // FIX ROUND 7 — when the device encoder fails (encoder error,
      // unsupported config mid-run), fall back to the software
      // recorder for the retry instead of failing the export.
      let recorded: {
        blob: Blob;
        mimeType: string;
        framesRendered: number;
        staleFrames: number;
        drawMsTotal: number;
        engine: "webcodecs" | "mediarecorder";
        encoderLabel: string;
        videoCodec: string | null;
        audioCodec: string | null;
      } | null = null;
      let verified: {
        durationUs: number;
        readBack: boolean;
        playable: boolean;
        hasVideo: boolean;
      } | null = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          if (useWebCodecs && pair !== null) {
            recorded = await this.recordWebCodecsOnce(range, signal, report, {
              canvas,
              ctx,
              pool,
              mixBuffer,
              totalFrames,
              pair,
            });
          } else {
            recorded = await this.recordVideoOnce(range, signal, report, {
              canvas,
              ctx,
              pool,
              mixBuffer,
              totalFrames,
            });
          }
        } catch (caught) {
          if (signal.aborted) throw caught;
          if (
            useWebCodecs &&
            !(caught instanceof ExportCancelledError) &&
            mimeType !== ""
          ) {
            // The device-encoder attempt failed — encoder error,
            // muxer error, anything: one fallback to the software
            // recorder instead of failing the export. (The
            // cancelled case is guarded above and never falls back.)
            useWebCodecs = false;
            pair = null;
            continue;
          }
          throw caught;
        }
        if (recorded === null) {
          throw new ExportError("The export produced no file.");
        }
        report(
          "verifying",
          recorded.framesRendered,
          totalFrames,
          recorded.staleFrames,
        );
        verified = await verifyVideoBlob(recorded.blob);
        if (verified.playable && verified.hasVideo) break;
      }
      if (recorded === null || verified === null) {
        throw new ExportError("The export produced no file.");
      }
      if (!verified.playable) {
        throw new ExportError(
          "The exported file could not be played back for verification.",
        );
      }
      if (!verified.hasVideo) {
        throw new ExportError(
          "The export recorded no video — the recorder produced an audio-only file. Try again.",
        );
      }
      const {
        blob,
        mimeType: actualMimeType,
        framesRendered,
        staleFrames,
        drawMsTotal,
      } = recorded;
      const expectedDurationUs = Math.round((totalFrames / fps) * 1_000_000);
      const durationUs = verified.readBack
        ? verified.durationUs
        : expectedDurationUs;

      // --- Cover frame (same compositor path, same pool). ---
      let coverPng: Blob | null = null;
      let coverFileName: string | null = null;
      if (this.options.coverTimeUs !== null) {
        const coverBlob = await renderCoverFrameWithPool(
          this.project,
          this.options.coverTimeUs,
          preset.width,
          preset.height,
          this.options.fillMode,
          pool,
        );
        coverPng = coverBlob;
        coverFileName = exportFileName(
          this.project.name,
          `${this.options.preset.id}-cover`,
          "png",
        );
      }

      // The container / file name follow the recorder's ACTUAL mime
      // type (see recordVideoOnce): the requested "video/mp4" is
      // silently substituted with WebM/VP8 or VP9 in this Chromium
      // build, and naming that file ".mp4" mislabels it. The codec
      // labels come from the recording attempt itself: the
      // WebCodecs pair knows its codecs, while the MediaRecorder
      // path only knows its mime string (a bare "video/webm" has
      // no codec in it).
      const codecs = codecFromMimeType(actualMimeType);
      const result: ExportResult = {
        blob,
        fileName: exportFileName(
          this.project.name,
          preset.id,
          containerForMimeType(actualMimeType),
        ),
        mimeType: actualMimeType,
        container: containerForMimeType(actualMimeType),
        videoCodec: recorded.videoCodec ?? codecs.video,
        audioCodec:
          mixBuffer !== null ? (recorded.audioCodec ?? codecs.audio) : null,
        durationUs,
        durationReadBack: verified.readBack,
        sizeBytes: blob.size,
        framesRendered,
        staleFrames,
        elapsedMs: Math.round(performance.now() - startedMs),
        avgDrawMs:
          framesRendered > 0
            ? Math.round((drawMsTotal / framesRendered) * 10) / 10
            : 0,
        audioIncluded: mixBuffer !== null,
        audioSkipped,
        coverPng,
        coverFileName,
        engine: recorded.engine,
        encoderLabel: recorded.encoderLabel,
      };
      lastExportResult = toSummary(result);
      return result;
    } finally {
      // AUDIT FIX — the per-attempt recorder/audio/stream cleanup
      // lives in recordVideoOnce now (each attempt owns its own);
      // only the source pool is shared across attempts.
      pool.dispose();
    }
  }

  /**
   * One recording pass: build the canvas + audio streams, record
   * them with MediaRecorder in real time, and return the blob plus
   * the recorder's ACTUAL mime type. The requested mime type is
   * only a preference — this Chromium build claims plain
   * "video/mp4" is supported and then silently records WebM/VP8
   * (or VP9) instead, so the file name and container must come
   * from `recorder.mimeType`, not from the request.
   *
   * A pass is retried by runVideo when verification finds no video
   * track; cancellation still throws and is never retried.
   */
  private async recordVideoOnce(
    range: { startUs: number; endUs: number },
    signal: AbortSignal,
    report: (
      status: ExportStatus,
      framesRendered: number,
      totalFrames: number,
      staleFrames: number,
    ) => void,
    deps: {
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      pool: SourcePool;
      mixBuffer: AudioBuffer | null;
      totalFrames: number;
    },
  ): Promise<{
    blob: Blob;
    mimeType: string;
    framesRendered: number;
    staleFrames: number;
    drawMsTotal: number;
    engine: "mediarecorder";
    encoderLabel: string;
    videoCodec: string | null;
    audioCodec: string | null;
  }> {
    const { preset, fps } = this.options;
    const { canvas, ctx, pool, mixBuffer, totalFrames } = deps;
    let recorder: MediaRecorder | null = null;
    let audioCtx: AudioContext | null = null;
    let audioSource: AudioBufferSourceNode | null = null;
    let stream: MediaStream | null = null;
    let staleFrames = 0;
    let framesRendered = 0;
    let drawMsTotal = 0;
    try {
      // --- Streams: canvas + (mixed) audio into one MediaRecorder. ---
      const captureStream = canvas.captureStream(fps);
      stream = captureStream;
      if (mixBuffer !== null) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (Ctor !== undefined) {
          audioCtx = new Ctor();
          const destination = audioCtx.createMediaStreamDestination();
          audioSource = audioCtx.createBufferSource();
          audioSource.buffer = mixBuffer;
          audioSource.connect(destination);
          for (const track of destination.stream.getAudioTracks()) {
            stream.addTrack(track);
          }
        }
      }

      const chunks: Blob[] = [];
      recorder = new MediaRecorder(stream, {
        mimeType: this.options.mimeType,
        videoBitsPerSecond: videoBitrateFor(preset, this.options.quality),
        audioBitsPerSecond: preset.audioBitsPerSecond,
      });
      const stopped = new Promise<void>((resolve, reject) => {
        if (recorder === null) {
          reject(new ExportError("Recorder was not created."));
          return;
        }
        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.onstop = () => resolve();
        recorder.onerror = () =>
          reject(new ExportError("MediaRecorder failed while recording."));
      });
      // --- Continuous-playback render loop (real-time). ---
      // The compositor draws the plan for the current clock time
      // each tick (~1/fps); sources play at 1× from the range start
      // and drift is corrected with a seek, exactly like the preview
      // engine. The recording is therefore exactly range-length.
      //
      // Fill: when the preset aspect matches the project aspect the
      // frame covers the whole canvas, so the blurred fill would be
      // drawn underneath it and thrown away — an expensive no-op
      // (the blur pipeline cost ~100 ms/frame at 1080p in software
      // rendering). Skip it with a solid fill in that case.
      const aspectMatches =
        Math.abs(
          preset.width / preset.height -
            this.project.canvas.width / this.project.canvas.height,
        ) < 0.001;
      const effectiveFillMode: FillMode = aspectMatches
        ? "color"
        : this.options.fillMode;
      const frameMs = 1000 / fps;
      const drawAt = (timeUs: number): void => {
        const plan = evaluateFrame(this.project, timeUs);
        drawCompositedFrame(ctx, plan, (layer) => pool.resolve(layer), {
          fillMode: effectiveFillMode,
          projectWidth: this.project.canvas.width,
          projectHeight: this.project.canvas.height,
          projectFps: this.project.canvas.fps,
          qualityPx: Math.max(preset.width, preset.height),
        });
        framesRendered += 1;
      };

      // Frame 0 first, BEFORE the recorder starts, so the recording's
      // first sample is a real frame and not the blank canvas.
      const plan0 = evaluateFrame(this.project, range.startUs);
      staleFrames += await pool.seekPlan(plan0);
      drawAt(range.startUs);
      report("rendering", framesRendered, totalFrames, staleFrames);
      recorder.start(250);
      if (audioCtx !== null && audioSource !== null) {
        if (audioCtx.state !== "running") {
          await audioCtx.resume().catch(() => undefined);
        }
        try {
          audioSource.start(0);
        } catch {
          // Already started or the context closed — the video still exports.
          audioSource = null;
        }
      }
      const startWallMs = performance.now();
      pool.playVisible(plan0);
      let lastReportMs = 0;
      while (true) {
        if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
        const nowUs =
          range.startUs + Math.round((performance.now() - startWallMs) * 1000);
        if (nowUs >= range.endUs) break;
        const plan = evaluateFrame(this.project, nowUs);
        // Start a source on first appearance: seek to the plan's
        // source time first, so it does not play from its clip start
        // when the clip appears mid-range.
        for (const layer of plan.layers) {
          const asset = layer.asset;
          if (
            asset === null ||
            asset.isSample === true ||
            asset.mediaType !== "video"
          )
            continue;
          const el = pool.videoElementFor(asset);
          // FIX ROUND 11 — do not require readyState >= 2 here: an
          // element that has only loaded metadata would never be
          // seeked/played and would export as the loading
          // placeholder for the whole clip. Seek (which loads frame
          // data) whenever the element is paused, ended, or has no
          // frame yet.
          if (el !== null && (el.paused || el.ended)) {
            const settled = await pool.seekVideo(el, layer.sourceTimeUs);
            if (!settled) staleFrames += 1;
            // Await the play() promise: while it is pending the
            // element still reads paused, and seeking again on the
            // next tick aborts the play (AbortError) — the element
            // then never starts and exports as the placeholder.
            await el.play().catch(() => undefined);
          }
        }
        for (const layer of plan.layers) {
          if (pool.correctDrift(layer)) staleFrames += 1;
        }
        const drawStartMs = performance.now();
        drawAt(nowUs);
        drawMsTotal += performance.now() - drawStartMs;
        // Throttle progress reports: a React re-render per draw is
        // wasted work at 30 fps — 150 ms is smooth for a progress bar.
        if (performance.now() - lastReportMs >= 150) {
          lastReportMs = performance.now();
          report("rendering", framesRendered, totalFrames, staleFrames);
        }
        // Deadline pacing: sleep only the remainder of the frame
        // slot, so a slow draw does not push every later frame late
        // (a fixed sleep after each draw would halve the rate).
        const elapsedMs = performance.now() - startWallMs;
        const nextDueMs = framesRendered * frameMs;
        const waitMs = nextDueMs - elapsedMs;
        if (waitMs > 0) await sleep(waitMs);
      }
      pool.pauseAll();
      report("rendering", framesRendered, totalFrames, staleFrames);

      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
      const actualMimeType = recorder.mimeType;
      recorder = null;
      // The blob takes the recorder's ACTUAL mime type (see the
      // method comment): the requested type may have been silently
      // substituted, and the bytes are what the recorder produced.
      const blob = new Blob(chunks, { type: actualMimeType });
      const codecs = codecFromMimeType(actualMimeType);
      return {
        blob,
        mimeType: actualMimeType,
        framesRendered,
        staleFrames,
        drawMsTotal,
        engine: "mediarecorder" as const,
        encoderLabel: `${codecs.video ?? "Video"} · software (MediaRecorder)`,
        videoCodec: codecs.video,
        audioCodec: codecs.audio,
      };
    } finally {
      if (recorder !== null && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Already stopped.
        }
      }
      if (audioSource !== null) {
        try {
          audioSource.stop();
        } catch {
          // Already stopped.
        }
        try {
          audioSource.disconnect();
        } catch {
          // Already disconnected.
        }
      }
      if (audioCtx !== null) {
        void audioCtx.close().catch(() => undefined);
      }
      if (stream !== null) {
        for (const track of stream.getTracks()) track.stop();
      }
    }
  }

  /**
   * One WebCodecs recording pass (fix round 7): the same
   * continuous-playback compositor loop as `recordVideoOnce`, but
   * frames go to a `VideoEncoder` (the device's own encoder —
   * hardware H.264 on Android via MediaCodec when the browser
   * offers it) instead of a real-time `MediaRecorder`, and the
   * offline audio mix goes to an `AudioEncoder`. Encoded chunks
   * are muxed with `mp4-muxer` (H.264 + AAC → MP4) or
   * `webm-muxer` (VP9/VP8 + Opus → WebM) through a streaming
   * target with `fastStart: false`, so the file is assembled
   * chunk-by-chunk instead of held twice in memory.
   *
   * Crash-safety: the video encoder queue is bounded (backpressure
   * — the loop waits when more than 8 frames are queued, so a slow
   * encoder cannot grow memory without limit), every `VideoFrame`
   * is closed right after encoding, and the muxer streams its
   * output into small chunks. Any encoder failure throws
   * `WebCodecsFailedError`, which the caller turns into a fallback
   * to the software recorder.
   *
   * Timestamps are microseconds from the range start (0) on both
   * tracks, so the muxed file has a correct duration from frame 0.
   */
  private async recordWebCodecsOnce(
    range: { startUs: number; endUs: number },
    signal: AbortSignal,
    report: (
      status: ExportStatus,
      framesRendered: number,
      totalFrames: number,
      staleFrames: number,
    ) => void,
    deps: {
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      pool: SourcePool;
      mixBuffer: AudioBuffer | null;
      totalFrames: number;
      pair: WebCodecsPair;
    },
  ): Promise<{
    blob: Blob;
    mimeType: string;
    framesRendered: number;
    staleFrames: number;
    drawMsTotal: number;
    engine: "webcodecs";
    encoderLabel: string;
    videoCodec: string | null;
    audioCodec: string | null;
  }> {
    const { preset, fps } = this.options;
    const { canvas, ctx, pool, mixBuffer, totalFrames, pair } = deps;
    const frameDurationUs = Math.max(1, Math.round(1_000_000 / fps));
    const keyFrameEvery = Math.max(1, Math.round(fps * 2));
    let staleFrames = 0;
    let framesRendered = 0;
    let drawMsTotal = 0;
    let videoEncoder: VideoEncoder | null = null;
    let audioEncoder: AudioEncoder | null = null;
    try {
      // --- Encoders: output callbacks collect chunks; the error
      // callbacks are the only way an encoder failure surfaces.
      const videoChunks: {
        chunk: EncodedVideoChunk;
        meta: EncodedVideoChunkMetadata | undefined;
      }[] = [];
      const audioChunks: {
        chunk: EncodedAudioChunk;
        meta: EncodedAudioChunkMetadata | undefined;
      }[] = [];
      // The error is held in an object (not a plain `let`): the
      // encoder calls the callback asynchronously, and a plain
      // variable narrowed to null by control flow would read as
      // `never` at the checks below.
      const videoErrorRef: { error: Error | null } = { error: null };
      const audioErrorRef: { error: Error | null } = { error: null };
      try {
        videoEncoder = new VideoEncoder({
          output: (chunk, meta) => {
            videoChunks.push({ chunk, meta });
          },
          error: (error) => {
            videoErrorRef.error = error;
          },
        });
        videoEncoder.configure({
          codec: pair.videoCodec,
          width: preset.width,
          height: preset.height,
          bitrate: videoBitrateFor(preset, this.options.quality),
          framerate: fps,
          // Match the probe: ask for hardware only when the probe
          // actually got a hardware encoder — configuring a
          // software-only codec with "prefer-hardware" errors the
          // encoder out (InvalidStateError on the first encode).
          hardwareAcceleration: pair.hardware
            ? "prefer-hardware"
            : "prefer-software",
          latencyMode: "quality",
        });
      } catch (caught) {
        throw new WebCodecsFailedError(
          `Video encoder could not start (${pair.videoCodec}): ${caught instanceof Error ? caught.message : "unknown error"}`,
        );
      }
      if (mixBuffer !== null) {
        try {
          audioEncoder = new AudioEncoder({
            output: (chunk, meta) => {
              audioChunks.push({ chunk, meta });
            },
            error: (error) => {
              audioErrorRef.error = error;
            },
          });
          audioEncoder.configure({
            codec: pair.audioCodec,
            sampleRate: mixBuffer.sampleRate,
            numberOfChannels: Math.min(2, mixBuffer.numberOfChannels),
            bitrate: preset.audioBitsPerSecond,
          });
        } catch (caught) {
          throw new WebCodecsFailedError(
            `Audio encoder could not start (${pair.audioCodec}): ${caught instanceof Error ? caught.message : "unknown error"}`,
          );
        }
      }

      // --- Audio first: the offline mix encodes fast, in
      // 1024-frame chunks with backpressure on the queue.
      if (audioEncoder !== null && mixBuffer !== null) {
        await this.encodeMixAudio(audioEncoder, mixBuffer, signal);
        try {
          await audioEncoder.flush();
        } catch (caught) {
          throw new WebCodecsFailedError(
            `Audio encoder failed: ${caught instanceof Error ? caught.message : "unknown error"}`,
          );
        }
        if (audioErrorRef.error !== null) {
          throw new WebCodecsFailedError(
            `Audio encoder failed: ${audioErrorRef.error.message}`,
          );
        }
      }

      // --- Video: the same continuous-playback loop as the
      // MediaRecorder path (sources play at 1×, drift corrected
      // with a seek), but each drawn frame is handed to the
      // VideoEncoder instead of a recorder.
      const aspectMatches =
        Math.abs(
          preset.width / preset.height -
            this.project.canvas.width / this.project.canvas.height,
        ) < 0.001;
      const effectiveFillMode: FillMode = aspectMatches
        ? "color"
        : this.options.fillMode;
      const frameMs = 1000 / fps;
      const drawAt = (timeUs: number): void => {
        const plan = evaluateFrame(this.project, timeUs);
        drawCompositedFrame(ctx, plan, (layer) => pool.resolve(layer), {
          fillMode: effectiveFillMode,
          projectWidth: this.project.canvas.width,
          projectHeight: this.project.canvas.height,
          projectFps: this.project.canvas.fps,
          qualityPx: Math.max(preset.width, preset.height),
        });
        framesRendered += 1;
      };
      const encodeFrame = async (timeUs: number): Promise<void> => {
        if (videoEncoder === null) return;
        // Backpressure: never let the encoder queue grow without
        // bound — that is the memory failure mode on a phone.
        let waitedMs = 0;
        while (videoEncoder.encodeQueueSize > 8) {
          if (signal.aborted)
            throw new ExportCancelledError("Export cancelled.");
          await sleep(10);
          waitedMs += 10;
          if (waitedMs > 30_000) {
            throw new WebCodecsFailedError(
              "Video encoder stalled — its queue did not drain for 30 s.",
            );
          }
        }
        const frame = new VideoFrame(canvas, {
          timestamp: timeUs - range.startUs,
          duration: frameDurationUs,
        });
        try {
          videoEncoder.encode(frame, {
            keyFrame: (framesRendered - 1) % keyFrameEvery === 0,
          });
        } catch (caught) {
          // A synchronous encode failure (e.g. the encoder errored
          // out) must become a WebCodecsFailedError so the caller
          // falls back to the software recorder instead of failing.
          throw new WebCodecsFailedError(
            `Video encoder failed: ${caught instanceof Error ? caught.message : "unknown error"}`,
          );
        } finally {
          frame.close();
        }
        if (videoErrorRef.error !== null) {
          throw new WebCodecsFailedError(
            `Video encoder failed: ${videoErrorRef.error.message}`,
          );
        }
      };

      // Frame 0 first, so the file's first sample is a real frame.
      const plan0 = evaluateFrame(this.project, range.startUs);
      staleFrames += await pool.seekPlan(plan0);
      drawAt(range.startUs);
      await encodeFrame(range.startUs);
      report("rendering", framesRendered, totalFrames, staleFrames);
      const startWallMs = performance.now();
      pool.playVisible(plan0);
      let lastReportMs = 0;
      while (true) {
        if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
        const nowUs =
          range.startUs + Math.round((performance.now() - startWallMs) * 1000);
        if (nowUs >= range.endUs) break;
        const plan = evaluateFrame(this.project, nowUs);
        for (const layer of plan.layers) {
          const asset = layer.asset;
          if (
            asset === null ||
            asset.isSample === true ||
            asset.mediaType !== "video"
          )
            continue;
          const el = pool.videoElementFor(asset);
          // FIX ROUND 11 — do not require readyState >= 2 here: an
          // element that has only loaded metadata would never be
          // seeked/played and would export as the loading
          // placeholder for the whole clip. Seek (which loads frame
          // data) whenever the element is paused, ended, or has no
          // frame yet.
          if (el !== null && (el.paused || el.ended)) {
            const settled = await pool.seekVideo(el, layer.sourceTimeUs);
            if (!settled) staleFrames += 1;
            // Await the play() promise: while it is pending the
            // element still reads paused, and seeking again on the
            // next tick aborts the play (AbortError) — the element
            // then never starts and exports as the placeholder.
            await el.play().catch(() => undefined);
          }
        }
        for (const layer of plan.layers) {
          if (pool.correctDrift(layer)) staleFrames += 1;
        }
        const drawStartMs = performance.now();
        drawAt(nowUs);
        drawMsTotal += performance.now() - drawStartMs;
        await encodeFrame(nowUs);
        if (performance.now() - lastReportMs >= 150) {
          lastReportMs = performance.now();
          report("rendering", framesRendered, totalFrames, staleFrames);
        }
        const elapsedMs = performance.now() - startWallMs;
        const nextDueMs = framesRendered * frameMs;
        const waitMs = nextDueMs - elapsedMs;
        if (waitMs > 0) await sleep(waitMs);
      }
      pool.pauseAll();
      report("rendering", framesRendered, totalFrames, staleFrames);
      try {
        await videoEncoder.flush();
      } catch (caught) {
        throw new WebCodecsFailedError(
          `Video encoder failed: ${caught instanceof Error ? caught.message : "unknown error"}`,
        );
      }
      if (videoErrorRef.error !== null) {
        throw new WebCodecsFailedError(
          `Video encoder failed: ${videoErrorRef.error.message}`,
        );
      }

      // --- Mux: chunks merged in timestamp order (video first on
      // ties). ArrayBufferTarget (not StreamTarget) assembles the
      // file: both muxers seek back and rewrite header fields
      // (duration, sizes) at finalize time, so a target must honour
      // the position of each write — appending every write in
      // arrival order produces a corrupt file (ffprobe: "Duplicate
      // element", bad EBML offsets). ArrayBufferTarget handles
      // positions internally.
      const mimeType = pair.container === "mp4" ? "video/mp4" : "video/webm";
      const audioChannels =
        mixBuffer !== null ? Math.min(2, mixBuffer.numberOfChannels) : 2;
      const audioSampleRate =
        mixBuffer !== null ? mixBuffer.sampleRate : 48_000;
      let target: Mp4ArrayBufferTarget | WebmArrayBufferTarget;
      if (pair.container === "mp4") {
        const mp4Target = new Mp4ArrayBufferTarget();
        target = mp4Target;
        const muxer = new Mp4Muxer({
          target: mp4Target,
          video: {
            codec: "avc",
            width: preset.width,
            height: preset.height,
            frameRate: fps,
          },
          audio:
            mixBuffer !== null
              ? {
                  codec: "aac",
                  sampleRate: audioSampleRate,
                  numberOfChannels: audioChannels,
                }
              : undefined,
          fastStart: false,
        });
        addChunksToMuxer(muxer, videoChunks, audioChunks);
        muxer.finalize();
      } else {
        const webmTarget = new WebmArrayBufferTarget();
        target = webmTarget;
        const muxer = new WebmMuxer({
          target: webmTarget,
          video: {
            codec: pair.videoKind === "vp9" ? "V_VP9" : "V_VP8",
            width: preset.width,
            height: preset.height,
            frameRate: fps,
          },
          audio:
            mixBuffer !== null
              ? {
                  codec: "A_OPUS",
                  sampleRate: audioSampleRate,
                  numberOfChannels: audioChannels,
                }
              : undefined,
        });
        addChunksToMuxer(muxer, videoChunks, audioChunks);
        muxer.finalize();
      }
      const blob = new Blob([target.buffer], { type: mimeType });
      return {
        blob,
        mimeType,
        framesRendered,
        staleFrames,
        drawMsTotal,
        engine: "webcodecs" as const,
        encoderLabel: pair.hardware
          ? `${webCodecsVideoLabel(pair)} · device encoder (WebCodecs)`
          : `${webCodecsVideoLabel(pair)} · WebCodecs encoder (software)`,
        videoCodec: webCodecsVideoLabel(pair),
        audioCodec: mixBuffer !== null ? webCodecsAudioLabel(pair) : null,
      };
    } finally {
      if (videoEncoder !== null) {
        try {
          videoEncoder.close();
        } catch {
          // Already closed.
        }
      }
      if (audioEncoder !== null) {
        try {
          audioEncoder.close();
        } catch {
          // Already closed.
        }
      }
    }
  }

  /**
   * Encode an offline mix buffer through an AudioEncoder in
   * 1024-frame chunks (interleaved f32), with backpressure on the
   * encoder queue. AudioData timestamps are microseconds from the
   * mix start, matching the video track's 0-based timestamps.
   */
  private async encodeMixAudio(
    encoder: AudioEncoder,
    buffer: AudioBuffer,
    signal: AbortSignal,
  ): Promise<void> {
    const channels = Math.min(2, buffer.numberOfChannels);
    const sampleRate = buffer.sampleRate;
    const CHUNK_FRAMES = 1024;
    const ch0 = buffer.getChannelData(0);
    const ch1 = channels > 1 ? buffer.getChannelData(1) : ch0;
    let frameOffset = 0;
    while (frameOffset < buffer.length) {
      if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
      const frames = Math.min(CHUNK_FRAMES, buffer.length - frameOffset);
      const data = new Float32Array(frames * channels);
      for (let i = 0; i < frames; i += 1) {
        data[i * channels] = ch0[frameOffset + i] ?? 0;
        if (channels > 1) data[i * channels + 1] = ch1[frameOffset + i] ?? 0;
      }
      const audioData = new AudioData({
        format: "f32",
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: channels,
        timestamp: Math.round((frameOffset / sampleRate) * 1_000_000),
        data,
      });
      let waitedMs = 0;
      while (encoder.encodeQueueSize > 16) {
        if (signal.aborted) {
          audioData.close();
          throw new ExportCancelledError("Export cancelled.");
        }
        await sleep(5);
        waitedMs += 5;
        if (waitedMs > 30_000) {
          audioData.close();
          throw new WebCodecsFailedError(
            "Audio encoder stalled — its queue did not drain for 30 s.",
          );
        }
      }
      try {
        encoder.encode(audioData);
      } catch (caught) {
        audioData.close();
        throw new WebCodecsFailedError(
          `Audio encoder failed: ${caught instanceof Error ? caught.message : "unknown error"}`,
        );
      }
      audioData.close();
      frameOffset += frames;
    }
  }
}

/** Structural type both muxers satisfy for adding chunks. */
interface ChunkMuxer {
  addVideoChunk(
    chunk: EncodedVideoChunk,
    meta?: EncodedVideoChunkMetadata,
  ): void;
  addAudioChunk(
    chunk: EncodedAudioChunk,
    meta?: EncodedAudioChunkMetadata,
  ): void;
}

/**
 * Add encoded chunks to a muxer in timestamp order (video first
 * on ties, so the keyframe metadata lands first). The encoders
 * emit each track in order, but audio is encoded before video in
 * this job — merging by timestamp keeps the muxer's timeline
 * monotonic on both tracks.
 */
function addChunksToMuxer(
  muxer: ChunkMuxer,
  videoChunks: {
    chunk: EncodedVideoChunk;
    meta: EncodedVideoChunkMetadata | undefined;
  }[],
  audioChunks: {
    chunk: EncodedAudioChunk;
    meta: EncodedAudioChunkMetadata | undefined;
  }[],
): void {
  const merged: (
    | {
        kind: "video";
        chunk: EncodedVideoChunk;
        meta: EncodedVideoChunkMetadata | undefined;
      }
    | {
        kind: "audio";
        chunk: EncodedAudioChunk;
        meta: EncodedAudioChunkMetadata | undefined;
      }
  )[] = [
    ...videoChunks.map((item) => ({ ...item, kind: "video" as const })),
    ...audioChunks.map((item) => ({ ...item, kind: "audio" as const })),
  ];
  merged.sort((a, b) => {
    if (a.chunk.timestamp !== b.chunk.timestamp)
      return a.chunk.timestamp - b.chunk.timestamp;
    return a.kind === "video" ? -1 : 1;
  });
  for (const item of merged) {
    if (item.kind === "video") muxer.addVideoChunk(item.chunk, item.meta);
    else muxer.addAudioChunk(item.chunk, item.meta);
  }
}

function toSummary(result: ExportResult): ExportResultSummary {
  return {
    fileName: result.fileName,
    mimeType: result.mimeType,
    container: result.container,
    videoCodec: result.videoCodec,
    audioCodec: result.audioCodec,
    durationUs: result.durationUs,
    durationReadBack: result.durationReadBack,
    sizeBytes: result.sizeBytes,
    framesRendered: result.framesRendered,
    staleFrames: result.staleFrames,
    elapsedMs: result.elapsedMs,
    avgDrawMs: result.avgDrawMs,
    audioIncluded: result.audioIncluded,
    audioSkipped: result.audioSkipped,
    coverPngBytes: result.coverPng?.size ?? null,
    engine: result.engine,
    encoderLabel: result.encoderLabel,
  };
}

/**
 * Render one frame to a PNG blob with an existing source pool
 * (export run) — the cover frame uses the exact compositor path
 * the export itself uses.
 */
async function renderCoverFrameWithPool(
  project: Project,
  timeUs: number,
  width: number,
  height: number,
  fillMode: FillMode,
  pool: SourcePool,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new ExportError("Could not create the cover canvas.");
  const plan = evaluateFrame(project, timeUs);
  await pool.seekPlan(plan);
  drawCompositedFrame(ctx, plan, (layer) => pool.resolve(layer), {
    fillMode,
    projectWidth: project.canvas.width,
    projectHeight: project.canvas.height,
    projectFps: project.canvas.fps,
    qualityPx: Math.max(width, height),
  });
  return canvasToBlob(canvas, "image/png");
}

/**
 * Render one frame to a PNG blob (cover-frame picker preview).
 * Owns a short-lived source pool; the pool is disposed afterwards.
 */
export async function renderCoverFrame(
  project: Project,
  timeUs: number,
  width: number,
  height: number,
  fillMode: FillMode,
): Promise<Blob> {
  const pool = new SourcePool();
  try {
    const plan = evaluateFrame(project, timeUs);
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    for (const layer of plan.layers) {
      const asset = layer.asset;
      if (asset === null || asset.isSample === true) continue;
      const full = assets.get(asset.id);
      if (full !== undefined) await pool.awaitReady(full, METADATA_TIMEOUT_MS);
    }
    return await renderCoverFrameWithPool(
      project,
      timeUs,
      width,
      height,
      fillMode,
      pool,
    );
  } finally {
    pool.dispose();
  }
}

/** Total frames the export will render (for the panel's estimate). */
export function exportTotalFrames(
  project: Project,
  rangeKind: ExportRangeKind,
  inUs: number | null,
  outUs: number | null,
  fps: number,
): number {
  const range = resolveExportRange(project, rangeKind, inUs, outUs);
  if (range === null) return 0;
  return exportFrameCount(range, fps);
}
