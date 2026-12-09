/**
 * Waveform peak tests (Step 7).
 *
 * `computePeaks` is pure, so it is tested on synthetic buffers with
 * exact expectations. `decodePeaks` is tested with a mocked worker
 * (peaks path), a failing worker (main-thread fallback path), and a
 * mocked AudioContext — no real decoding runs in jsdom.
 */

import { describe, expect, it } from "vitest";
import { computePeaks, decodePeaks } from "./waveform";
import type { WorkerPeaksResult } from "./waveform";

function sineBuffer(samples: number): Float32Array {
  const data = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    data[i] = Math.sin((i / samples) * Math.PI * 2);
  }
  return data;
}

function expectPeaksCloseTo(actual: number[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i] ?? 0, 5));
}

describe("computePeaks", () => {
  it("silence decodes to all-zero peaks", () => {
    expectPeaksCloseTo(computePeaks([new Float32Array(44100)], 8), [
      0, 0, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it("a constant signal peaks at its amplitude in every bucket", () => {
    const data = new Float32Array(1000).fill(0.5);
    expectPeaksCloseTo(computePeaks([data], 4), [0.5, 0.5, 0.5, 0.5]);
  });

  it("a sine's buckets follow its envelope (ends near zero, middle near one)", () => {
    const peaks = computePeaks([sineBuffer(8000)], 8);
    expect(peaks).toHaveLength(8);
    // Bucket 0 spans the first eighth of the cycle: sin rises to 0.707.
    expect(peaks[0] ?? 1).toBeLessThan(0.75);
    expect(peaks[2] ?? 0).toBeGreaterThan(0.99);
    expect(peaks[7] ?? 1).toBeLessThan(0.75);
    for (const peak of peaks) {
      expect(peak).toBeGreaterThanOrEqual(0);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it("takes the max across channels", () => {
    const quiet = new Float32Array(100).fill(0.1);
    const loud = new Float32Array(100).fill(0.9);
    expectPeaksCloseTo(computePeaks([quiet, loud], 2), [0.9, 0.9]);
  });

  it("clamps peaks above 1 (clipped samples) to 1", () => {
    const data = new Float32Array([1.5, -2, 0.25, 0]);
    expectPeaksCloseTo(computePeaks([data], 1), [1]);
  });

  it("empty input and empty buffers yield zeros", () => {
    expectPeaksCloseTo(computePeaks([], 4), [0, 0, 0, 0]);
    expectPeaksCloseTo(computePeaks([new Float32Array(0)], 4), [0, 0, 0, 0]);
  });

  it("more buckets than samples still covers every sample once", () => {
    const data = new Float32Array([0.1, 0.2, 0.3, 0.4]);
    expectPeaksCloseTo(computePeaks([data], 8), [0.1, 0.1, 0.2, 0.2, 0.3, 0.3, 0.4, 0.4]);
  });

  it("peakCount is floored and clamped to at least 1", () => {
    const data = new Float32Array([0.7]);
    expectPeaksCloseTo(computePeaks([data], 0), [0.7]);
    expectPeaksCloseTo(computePeaks([data], 2.9), [0.7, 0.7]);
  });
});

/** Minimal fake Worker: replies (or errors) asynchronously on postMessage. */
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor(
    private readonly reply: (message: unknown) => WorkerPeaksResult | "error",
  ) {}
  postMessage(message: unknown): void {
    const result = this.reply(message);
    setTimeout(() => {
      if (result === "error") this.onerror?.();
      else this.onmessage?.({ data: result } as MessageEvent);
    }, 0);
  }
  terminate(): void {
    this.terminated = true;
  }
}

function fakeAudioContext(channelData: Float32Array[]): AudioContext {
  return {
    decodeAudioData: () =>
      Promise.resolve({
        numberOfChannels: channelData.length,
        sampleRate: 44100,
        duration: channelData[0]?.length / 44100,
        getChannelData: (channel: number) => channelData[channel] ?? new Float32Array(0),
      }),
    close: () => Promise.resolve(),
  } as unknown as AudioContext;
}

/** jsdom's File has no `arrayBuffer()` — stub it (as metadata.test.ts does). */
function fileWithBytes(name: string, type: string): File {
  const file = new File(["audio"], name, { type });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(new TextEncoder().encode("audio").buffer),
  });
  return file;
}

describe("decodePeaks", () => {
  it("uses the worker when one replies with peaks", async () => {
    const file = fileWithBytes("song.mp3", "audio/mpeg");
    const worker = new FakeWorker(() => ({
      peaks: [0.25, 0.75],
      durationUs: 2_000_000,
      sampleRate: 44100,
      channels: 1,
    }));
    const result = await decodePeaks(file, {
      createWorker: () => worker as unknown as Worker,
      peakCount: 2,
    });
    expect(result?.peaks).toEqual([0.25, 0.75]);
    expect(result?.durationUs).toBe(2_000_000);
    expect(result?.usedWorker).toBe(true);
    expect(worker.terminated).toBe(true);
  });

  it("falls back to the main thread when the worker errors", async () => {
    const file = fileWithBytes("song.mp3", "audio/mpeg");
    const worker = new FakeWorker(() => "error");
    const data = new Float32Array(4410).fill(0.4);
    const result = await decodePeaks(file, {
      createWorker: () => worker as unknown as Worker,
      createAudioContext: () => fakeAudioContext([data]),
      peakCount: 2,
    });
    expectPeaksCloseTo(result?.peaks ?? [], [0.4, 0.4]);
    expect(result?.usedWorker).toBe(false);
  });

  it("returns null when the file is over the decode cap", async () => {
    // A small file whose reported size is over the cap (the cap is
    // read from `file.size`, so no 200 MB allocation is needed).
    const big = fileWithBytes("big.mp4", "video/mp4");
    Object.defineProperty(big, "size", { value: 201 * 1024 * 1024 });
    const result = await decodePeaks(big, {
      createWorker: () => null,
      createAudioContext: () => fakeAudioContext([new Float32Array(4)]),
    });
    expect(result).toBeNull();
  });

  it("returns null when both paths are unavailable", async () => {
    const file = fileWithBytes("song.mp3", "audio/mpeg");
    const result = await decodePeaks(file, {
      createWorker: () => null,
      createAudioContext: () => null,
    });
    expect(result).toBeNull();
  });
});
