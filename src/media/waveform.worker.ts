/**
 * Waveform worker (Step 7, web-only).
 *
 * Runs `decodeAudioData` off the main thread: the main thread posts
 * the file's bytes (transferred, not copied) and this worker decodes
 * them with a plain `AudioContext`, computes the peaks with the
 * shared pure `computePeaks`, and posts the peaks back — only the
 * 256 numbers cross back, never the decoded audio.
 *
 * A plain `AudioContext` (not `OfflineAudioContext`): the latter is
 * not exposed in workers in Chrome, while `AudioContext` is (Chrome
 * 110+). The context starts suspended without a user gesture, but
 * `decodeAudioData` works while suspended, and the context is closed
 * after the decode.
 *
 * Any failure is posted back as `{ error }` so the main thread can
 * fall back to its own decode instead of hanging.
 */

import { computePeaks } from "./waveform";

export interface WaveformWorkerRequest {
  buffer: ArrayBuffer;
  peakCount: number;
}

self.onmessage = (event: MessageEvent<WaveformWorkerRequest>): void => {
  const { buffer, peakCount } = event.data as WaveformWorkerRequest;
  const context = new AudioContext();
  context
    .decodeAudioData(buffer)
    .then((decoded) => {
      const channels: Float32Array[] = [];
      for (let i = 0; i < decoded.numberOfChannels; i += 1) {
        channels.push(decoded.getChannelData(i));
      }
      self.postMessage({
        peaks: computePeaks(channels, peakCount),
        durationUs: Math.round(decoded.duration * 1_000_000),
        sampleRate: decoded.sampleRate,
        channels: decoded.numberOfChannels,
      });
    })
    .catch((error: unknown) => {
      self.postMessage({
        error: error instanceof Error ? error.message : "decode failed",
      });
    })
    .finally(() => {
      context.close().catch(() => undefined);
    });
};
