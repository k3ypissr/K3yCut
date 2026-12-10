/**
 * Offline audio mix + WAV encoding (Step 9, web-only).
 *
 * The export's audio is mixed **offline** with `OfflineAudioContext`
 * (spec §5 Step 9: "offline audio mix") — every audible segment in
 * the export range is decoded once and scheduled at its timeline
 * offset, exactly like the preview's `audioSegments` plan. The
 * rendered buffer is then played through a `MediaStreamDestination`
 * while `MediaRecorder` records the composited canvas, so video and
 * audio share one real-time recording.
 *
 * The audio-only preset skips MediaRecorder entirely: the same
 * offline mix is encoded straight to 16-bit PCM WAV — a real file,
 * no encoder dependency.
 */

import { audioSegments, segmentPlaybackOffsets } from "../playback/plan";
import type { Asset, Project } from "../project/types";

export const MIX_SAMPLE_RATE = 48_000;

/** One decoded segment, ready to schedule in an offline context. */
export interface MixSegment {
  asset: Asset;
  /** Seconds from the start of the mix. */
  whenSec: number;
  /** Source offset inside the decoded buffer, seconds. */
  offsetSec: number;
  /** Length to play, seconds. */
  durationSec: number;
  /** The clip plays its source backwards — the renderer schedules
   * the time-reversed buffer instead (see renderOfflineMix). */
  reverse: boolean;
}

/**
 * Pure mix plan: audible segments in [startUs, endUs) with their
 * mix offsets. The engine's `audioSegments` already honours muted
 * tracks; sample assets have no file and are skipped by the
 * renderer, not here.
 */
export function mixPlan(
  project: Project,
  startUs: number,
  endUs: number,
): MixSegment[] {
  return audioSegments(project, startUs, endUs).map((segment) => ({
    asset: segment.asset,
    whenSec: Math.max(0, (segment.startUs - startUs) / 1_000_000),
    offsetSec: segment.sourceStartUs / 1_000_000,
    durationSec: (segment.endUs - segment.startUs) / 1_000_000,
    reverse: segment.reverse,
  }));
}

export interface OfflineMixResult {
  buffer: AudioBuffer;
  /** Asset ids whose file could not be decoded (silence instead). */
  skipped: string[];
}

export interface MixFileAccess {
  /** Source file for an asset id, or undefined when offline. */
  getFile: (assetId: string) => File | undefined;
  /** Test seam: defaults to the real OfflineAudioContext. */
  createOfflineContext?: (
    channels: number,
    length: number,
    sampleRate: number,
  ) => OfflineAudioContext;
}

function defaultCreateOfflineContext(
  channels: number,
  length: number,
  sampleRate: number,
): OfflineAudioContext {
  return new OfflineAudioContext(channels, length, sampleRate);
}

/**
 * Render the range's mix offline. Returns null when the range holds
 * no audible segment at all. Decoding happens once per asset and is
 * cached for the run.
 */
export async function renderOfflineMix(
  project: Project,
  startUs: number,
  endUs: number,
  access: MixFileAccess,
): Promise<OfflineMixResult | null> {
  const plan = mixPlan(project, startUs, endUs);
  if (plan.length === 0) return null;
  const createContext =
    access.createOfflineContext ?? defaultCreateOfflineContext;
  const length = Math.max(
    1,
    Math.ceil(((endUs - startUs) / 1_000_000) * MIX_SAMPLE_RATE),
  );
  const ctx = createContext(2, length, MIX_SAMPLE_RATE);
  const decoded = new Map<string, AudioBuffer>();
  const reversed = new Map<string, AudioBuffer>();
  const skipped: string[] = [];
  for (const segment of plan) {
    let buffer = decoded.get(segment.asset.id);
    if (buffer === undefined) {
      const file = access.getFile(segment.asset.id);
      if (file === undefined) {
        skipped.push(segment.asset.id);
        continue;
      }
      try {
        const bytes = await file.arrayBuffer();
        const decodedBuffer = await ctx.decodeAudioData(bytes);
        buffer = decodedBuffer;
        decoded.set(segment.asset.id, decodedBuffer);
      } catch {
        skipped.push(segment.asset.id);
        continue;
      }
    }
    // Reversed clips play the time-reversed buffer, exactly like the
    // preview engine (see segmentPlaybackOffsets): scheduling the
    // forward buffer from the reversed source time plays the clip's
    // tail forward and runs out of buffer mid-clip.
    let playBuffer = buffer;
    if (segment.reverse === true) {
      let rev = reversed.get(segment.asset.id);
      if (rev === undefined) {
        rev = ctx.createBuffer(
          buffer.numberOfChannels,
          buffer.length,
          buffer.sampleRate,
        );
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
          const src = buffer.getChannelData(ch);
          const dst = rev.getChannelData(ch);
          for (let i = 0; i < src.length; i++) dst[i] = src[src.length - 1 - i];
        }
        reversed.set(segment.asset.id, rev);
      }
      playBuffer = rev;
    }
    const { offsetSec, durationSec } = segmentPlaybackOffsets(
      Math.round(segment.offsetSec * 1_000_000),
      Math.round(segment.durationSec * 1_000_000),
      segment.reverse,
      playBuffer.duration,
    );
    if (durationSec <= 0) {
      skipped.push(segment.asset.id);
      continue;
    }
    const source = ctx.createBufferSource();
    source.buffer = playBuffer;
    source.connect(ctx.destination);
    try {
      source.start(segment.whenSec, offsetSec, durationSec);
    } catch {
      // A start() past the buffer end throws — that segment is silent.
      skipped.push(segment.asset.id);
    }
  }
  const rendered = await ctx.startRendering();
  return { buffer: rendered, skipped: [...new Set(skipped)] };
}

// ---- WAV encoding (audio-only preset) -------------------------------------

/** Minimal AudioBuffer shape — lets tests feed a fake buffer. */
export interface AudioBufferLike {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData: (channel: number) => Float32Array;
}

/**
 * Encode 16-bit PCM WAV (stereo when the buffer has 2 channels,
 * mono otherwise). Pure — no encoder dependency, no MediaRecorder.
 */
export function encodeWav(buffer: AudioBufferLike): Blob {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const frames = buffer.length;
  const dataBytes = frames * channels * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);
  const writeString = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < frames; i += 1) {
      const sample = Math.max(-1, Math.min(1, data[i] ?? 0));
      view.setInt16(
        44 + (i * channels + ch) * 2,
        Math.round(sample * 32767),
        true,
      );
    }
  }
  return new Blob([out], { type: "audio/wav" });
}
