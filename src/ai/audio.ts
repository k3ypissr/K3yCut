/**
 * Clip audio for the AI step (Step 11, web-only).
 *
 * Decodes a clip's audio range with `AudioContext.decodeAudioData`
 * (the browser's decoder — the same one Step 7 waveforms use) and
 * mixes it to mono. Used by Whisper (resampled to 16 kHz by the
 * caller) and by beat detection (native sample rate). Video files
 * decode their audio track the same way; a clip with no audio
 * stream decodes to silence and is reported as such, never faked.
 *
 * The source range is linear: `sourceInUs .. sourceInUs +
 * timelineDurationUs`. Speed curves / reverse are NOT applied —
 * captions and beats are computed on the clip's source audio as
 * recorded, and the UI says so.
 */

import { mixToMono } from "./captions";

/** Files larger than this are not decoded whole (same cap as Step 7). */
export const AI_DECODE_MAX_BYTES = 200 * 1024 * 1024;

export interface ClipAudio {
  /** Mono samples at `sampleRate`. */
  samples: Float32Array;
  sampleRate: number;
  /** Source duration decoded, integer microseconds. */
  durationUs: number;
  /** True when the decoded audio is (near-)silent throughout. */
  silent: boolean;
}

export interface DecodeClipAudioDeps {
  createAudioContext?: () => AudioContext | null;
}

/**
 * Decode the audio of `file` for the clip's source range. Returns
 * null when the file is over the decode cap, has no decodable
 * audio, or the decode fails — the caller reports the reason.
 */
export async function decodeClipAudio(
  file: File,
  sourceInUs: number,
  durationUs: number,
  deps: DecodeClipAudioDeps = {},
): Promise<ClipAudio | null> {
  if (file.size > AI_DECODE_MAX_BYTES) return null;
  const createAudioContext =
    deps.createAudioContext ??
    (() => {
      try {
        return new AudioContext();
      } catch {
        return null;
      }
    });
  const context = createAudioContext();
  if (context === null) return null;
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const channels: Float32Array[] = [];
    for (let i = 0; i < buffer.numberOfChannels; i += 1) {
      channels.push(buffer.getChannelData(i));
    }
    const mono = mixToMono(channels);
    const startSample = Math.max(
      0,
      Math.floor((sourceInUs / 1_000_000) * buffer.sampleRate),
    );
    const lengthSamples = Math.max(
      0,
      Math.floor((durationUs / 1_000_000) * buffer.sampleRate),
    );
    const endSample = Math.min(mono.length, startSample + lengthSamples);
    const samples = mono.slice(startSample, endSample);
    let peak = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const value = Math.abs(samples[i] ?? 0);
      if (value > peak) peak = value;
    }
    return {
      samples,
      sampleRate: buffer.sampleRate,
      durationUs: Math.round((samples.length / buffer.sampleRate) * 1_000_000),
      silent: peak < 0.001,
    };
  } catch {
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}
