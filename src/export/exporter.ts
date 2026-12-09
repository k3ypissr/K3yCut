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
import { evaluateFrame } from "../playback/plan";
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

export class ExportError extends Error {}
export class ExportCancelledError extends Error {}

export interface ExportOptions {
  preset: ExportPreset;
  fps: number;
  quality: ExportQuality;
  /** Mime type chosen from the probed list ("" = let the job pick). */
  mimeType: string;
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

function codecFromMimeType(mimeType: string): { video: string | null; audio: string | null } {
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
    if (el.readyState >= 1 && el.videoWidth > 0) return true;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => resolve(false), timeoutMs);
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
    });
  }

  /** Seek a video element to a source time; false when it did not settle in time. */
  async seekVideo(el: HTMLVideoElement, targetUs: number): Promise<boolean> {
    const targetSec = targetUs / 1_000_000;
    if (el.readyState < 1) return false;
    if (!el.seeking && Math.abs(el.currentTime - targetSec) < 0.004) return true;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => resolve(false), SEEK_TIMEOUT_MS);
      el.addEventListener(
        "seeked",
        () => {
          window.clearTimeout(timer);
          resolve(true);
        },
        { once: true },
      );
      try {
        el.currentTime = targetSec;
      } catch {
        window.clearTimeout(timer);
        resolve(false);
      }
    });
  }

  resolve(layer: FrameLayer): LayerSource {
    // Step 10: text clips render from the model, not from a file.
    if (layer.text !== undefined) return { kind: "text" };
    const asset = layer.asset;
    if (asset === null || asset.isSample === true) return { kind: "mock" };
    if (asset.mediaType === "image") {
      const img = this.getImage(asset);
      if (img !== null && this.imageReady.has(asset.id)) {
        return { kind: "image", source: img, width: img.naturalWidth, height: img.naturalHeight };
      }
      return { kind: "waiting", label: asset.sourcePath };
    }
    const el = this.getVideo(asset);
    if (el === null) return { kind: "waiting", label: `${asset.sourcePath} — offline` };
    if (el.readyState >= 2 && el.videoWidth > 0) {
      return { kind: "image", source: el, width: el.videoWidth, height: el.videoHeight };
    }
    return { kind: "waiting", label: asset.sourcePath };
  }

  /** Seek every video layer of a plan to its source time. Returns the stale count. */
  async seekPlan(plan: { layers: FrameLayer[] }): Promise<number> {
    let stale = 0;
    for (const layer of plan.layers) {
      const asset = layer.asset;
      if (asset === null || asset.isSample === true || asset.mediaType !== "video") continue;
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
      if (asset === null || asset.isSample === true || asset.mediaType !== "video") continue;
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
    if (asset === null || asset.isSample === true || asset.mediaType !== "video") return false;
    const el = this.videos.get(asset.id);
    if (el === undefined || el.readyState < 2 || el.seeking) return false;
    const driftMs = Math.abs(el.currentTime * 1_000_000 - layer.sourceTimeUs) / 1000;
    if (driftMs <= 80) return false;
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
async function verifyVideoBlob(
  blob: Blob,
): Promise<{ durationUs: number; readBack: boolean; playable: boolean; hasVideo: boolean }> {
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
    if (!loaded) return { durationUs: 0, readBack: false, playable: false, hasVideo: false };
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
      return { durationUs: Math.round(durationSec * 1_000_000), readBack: true, playable, hasVideo };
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
    const range = resolveExportRange(this.project, this.options.rangeKind, this.inUs, this.outUs);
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
          totalFrames === 0 ? 0 : Math.min(100, Math.round((framesRendered / totalFrames) * 100)),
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
    const mix = await renderOfflineMix(this.project, range.startUs, range.endUs, {
      getFile: (assetId) => getImportedFile(assetId),
    });
    if (signal.aborted) throw new ExportCancelledError("Export cancelled.");
    if (mix === null) {
      throw new ExportError("No audible audio in this range — nothing to export.");
    }
    report("verifying", 1, 1, 0);
    const blob = encodeWav(mix.buffer);
    const durationUs = Math.round((mix.buffer.length / mix.buffer.sampleRate) * 1_000_000);
    const result: ExportResult = {
      blob,
      fileName: exportFileName(this.project.name, this.options.preset.id, "wav"),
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
      throw new ExportError("Nothing to export in this range — it holds no frame.");
    }
    const mimeType = this.options.mimeType;
    if (mimeType === "") {
      throw new ExportError("No recording format is supported in this browser.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new ExportError("Could not create the export canvas.");

    const pool = new SourcePool();
    try {
      // --- Sources: load metadata for every real asset in range. ---
      const assets = new Map(this.project.assets.map((a) => [a.id, a]));
      const needed = new Set<string>();
      for (const track of this.project.tracks) {
        for (const clip of track.clips) {
          const endUs = clip.timelineStartUs + clip.timelineDurationUs;
          if (clip.timelineStartUs >= range.endUs || endUs <= range.startUs) continue;
          if (clip.assetId === null) continue;
          const asset = assets.get(clip.assetId);
          if (asset !== undefined && asset.isSample !== true) needed.add(asset.id);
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

      // --- Offline audio mix (progress: mixing). ---
      report("mixing", 0, totalFrames, 0);
      let mixBuffer: AudioBuffer | null = null;
      let audioSkipped: string[] = [];
      if (this.options.includeAudio) {
        const mix = await renderOfflineMix(this.project, range.startUs, range.endUs, {
          getFile: (assetId) => getImportedFile(assetId),
        });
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
      let recorded: {
        blob: Blob;
        mimeType: string;
        framesRendered: number;
        staleFrames: number;
        drawMsTotal: number;
      } | null = null;
      let verified: {
        durationUs: number;
        readBack: boolean;
        playable: boolean;
        hasVideo: boolean;
      } | null = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        recorded = await this.recordVideoOnce(range, signal, report, {
          canvas,
          ctx,
          pool,
          mixBuffer,
          totalFrames,
        });
        report("verifying", recorded.framesRendered, totalFrames, recorded.staleFrames);
        verified = await verifyVideoBlob(recorded.blob);
        if (verified.playable && verified.hasVideo) break;
      }
      if (recorded === null || verified === null) {
        throw new ExportError("The export produced no file.");
      }
      if (!verified.playable) {
        throw new ExportError("The exported file could not be played back for verification.");
      }
      if (!verified.hasVideo) {
        throw new ExportError(
          "The export recorded no video — the recorder produced an audio-only file. Try again.",
        );
      }
      const { blob, mimeType: actualMimeType, framesRendered, staleFrames, drawMsTotal } = recorded;
      const expectedDurationUs = Math.round((totalFrames / fps) * 1_000_000);
      const durationUs = verified.readBack ? verified.durationUs : expectedDurationUs;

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
      // build, and naming that file ".mp4" mislabels it.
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
        videoCodec: codecs.video,
        audioCodec: mixBuffer !== null ? codecs.audio : null,
        durationUs,
        durationReadBack: verified.readBack,
        sizeBytes: blob.size,
        framesRendered,
        staleFrames,
        elapsedMs: Math.round(performance.now() - startedMs),
        avgDrawMs: framesRendered > 0 ? Math.round((drawMsTotal / framesRendered) * 10) / 10 : 0,
        audioIncluded: mixBuffer !== null,
        audioSkipped,
        coverPng,
        coverFileName,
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
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
        recorder.onerror = () => reject(new ExportError("MediaRecorder failed while recording."));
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
        const nowUs = range.startUs + Math.round((performance.now() - startWallMs) * 1000);
        if (nowUs >= range.endUs) break;
        const plan = evaluateFrame(this.project, nowUs);
        // Start a source on first appearance: seek to the plan's
        // source time first, so it does not play from its clip start
        // when the clip appears mid-range.
        for (const layer of plan.layers) {
          const asset = layer.asset;
          if (asset === null || asset.isSample === true || asset.mediaType !== "video") continue;
          const el = pool.videoElementFor(asset);
          if (el !== null && el.paused && el.readyState >= 2) {
            const settled = await pool.seekVideo(el, layer.sourceTimeUs);
            if (!settled) staleFrames += 1;
            void el.play().catch(() => undefined);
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
      return { blob, mimeType: actualMimeType, framesRendered, staleFrames, drawMsTotal };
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
    return await renderCoverFrameWithPool(project, timeUs, width, height, fillMode, pool);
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
