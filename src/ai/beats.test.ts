import { describe, expect, it } from "vitest";
import {
  computeEnergyEnvelope,
  detectBeats,
  estimateTempo,
  onsetEnvelope,
  pickBeats,
} from "./beats";

/**
 * Synthetic click train: 880 Hz bursts, 50 ms long, every 500 ms
 * — exactly 120 BPM. Built the same way the ffmpeg test media is
 * (`aevalsrc` beeps), so the unit test and the Playwright check
 * agree on what "120 BPM" sounds like.
 */
function clickTrain(seconds: number, sampleRate: number, periodSeconds = 0.5): Float32Array {
  const samples = new Float32Array(Math.floor(seconds * sampleRate));
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / sampleRate;
    const phase = t % periodSeconds;
    samples[i] = phase >= periodSeconds - 0.05 ? Math.sin(2 * Math.PI * 880 * t) * 0.8 : 0;
  }
  return samples;
}

describe("computeEnergyEnvelope / onsetEnvelope", () => {
  it("finds energy only in the loud hops", () => {
    const samples = new Float32Array(4096);
    samples.fill(0.9, 1024, 2048);
    const envelope = computeEnergyEnvelope(samples, 1024);
    expect(envelope).toHaveLength(4);
    expect(envelope[0]).toBe(0);
    expect(envelope[1]).toBeCloseTo(1);
    expect(envelope[2]).toBe(0);
    expect(envelope[3]).toBe(0);
  });
  it("onset is the positive difference only", () => {
    expect(onsetEnvelope([0, 0.5, 1, 0.2, 0.2])).toEqual([0, 0.5, 0.5, 0, 0]);
  });
  it("returns empty envelopes for empty input", () => {
    expect(computeEnergyEnvelope(new Float32Array(0), 1024)).toEqual([]);
    expect(onsetEnvelope([])).toEqual([]);
  });
});

describe("estimateTempo + pickBeats on a synthetic energy envelope", () => {
  it("recovers 120 BPM from a 0.5 s click train", () => {
    const sampleRate = 44100;
    const samples = clickTrain(8, sampleRate);
    const energy = computeEnergyEnvelope(samples, 1024);
    const onset = onsetEnvelope(energy);
    const hopsPerSecond = sampleRate / 1024;
    const tempo = estimateTempo(onset, hopsPerSecond);
    expect(tempo).not.toBeNull();
    // Period in hops: 0.5 s * 43.07 hops/s ≈ 21.5 hops; allow a hop of error.
    expect(Math.abs((tempo?.bpm ?? 0) - 120)).toBeLessThan(6);
    const beats = pickBeats(onset, tempo?.periodHops ?? 22, 1024 / sampleRate);
    // 8 s at 120 BPM ≈ 16 beats; the first beep starts at 0.45 s.
    expect(beats.length).toBeGreaterThanOrEqual(14);
    expect(beats.length).toBeLessThanOrEqual(17);
    for (let i = 1; i < beats.length; i += 1) {
      const gap = (beats[i] ?? 0) - (beats[i - 1] ?? 0);
      expect(Math.abs(gap - 0.5)).toBeLessThan(0.06);
    }
  });
  it("returns null for silence", () => {
    const onset = onsetEnvelope(computeEnergyEnvelope(new Float32Array(44100), 1024));
    expect(estimateTempo(onset, 44100 / 1024)).toBeNull();
    expect(detectBeats(new Float32Array(44100), 44100)).toBeNull();
  });
  it("returns null for audio too short to hold two beats", () => {
    expect(detectBeats(new Float32Array(1024), 44100)).toBeNull();
  });
});

describe("detectBeats", () => {
  it("detects 120 BPM with beats on the clicks", () => {
    const result = detectBeats(clickTrain(8, 44100), 44100);
    expect(result).not.toBeNull();
    expect(Math.abs((result?.bpm ?? 0) - 120)).toBeLessThan(6);
    expect(result?.beats.length).toBeGreaterThanOrEqual(14);
    // First beat near the first click (0.45 s), not at 0.
    expect(result?.beats[0]).toBeGreaterThan(0.3);
    expect(result?.beats[0]).toBeLessThan(0.6);
    expect(result?.durationSeconds).toBeCloseTo(8);
    expect(result?.confidence).toBeGreaterThan(0);
  });
  it("detects 90 BPM from a 2/3 s click train", () => {
    const result = detectBeats(clickTrain(9, 44100, 2 / 3), 44100);
    expect(result).not.toBeNull();
    expect(Math.abs((result?.bpm ?? 0) - 90)).toBeLessThan(6);
  });
});
