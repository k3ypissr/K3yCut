/**
 * Beat detection (Step 11, web-only).
 *
 * Pure DSP over decoded audio — no model, no network: the Web Audio
 * analyser path the brief asks for, run on the decoded buffer
 * instead of a live AnalyserNode so the result is deterministic
 * and unit-testable (the same numbers the panel shows).
 *
 * Pipeline:
 * 1. RMS energy per hop (`computeEnergyEnvelope`) — one value per
 *    ~23 ms at 1024-sample hops.
 * 2. Onset envelope: positive first differences of the energy
 *    (`onsetEnvelope`) — rises mark note onsets.
 * 3. Tempo: autocorrelation of the onset envelope over the lag
 *    range for 60–200 BPM (`estimateTempo`). The lag with the
 *    strongest normalised autocorrelation wins; an octave check
 *    prefers the faster tempo when its score is nearly as strong,
 *    so a half-time feel does not halve the BPM.
 * 4. Beat picking (`pickBeats`): the phase that best aligns the
 *    onset grid, then a local maximum near each expected beat —
 *    beats land on the actual onsets, not on a rigid grid.
 *
 * All times are seconds in this module; the caller converts to
 * integer microseconds for the timeline.
 */

export interface BeatDetectionResult {
  /** Estimated tempo, beats per minute. */
  bpm: number;
  /** Beat times in seconds, ascending, within the audio. */
  beats: number[];
  /** 0–1: how strongly the onset envelope repeats at the tempo. */
  confidence: number;
  /** Seconds of audio analysed. */
  durationSeconds: number;
}

/** Hop between energy windows, in samples (1024 ≈ 23 ms at 44.1 kHz). */
export const BEAT_HOP_SAMPLES = 1024;

export const BEAT_MIN_BPM = 60;
export const BEAT_MAX_BPM = 200;

/** RMS energy per hop, normalised so the loudest hop is 1. */
export function computeEnergyEnvelope(
  samples: Float32Array,
  hopSamples: number,
): number[] {
  const hop = Math.max(1, Math.floor(hopSamples));
  if (samples.length === 0) return [];
  const count = Math.ceil(samples.length / hop);
  const envelope: number[] = new Array<number>(count).fill(0);
  let max = 0;
  for (let i = 0; i < count; i += 1) {
    const start = i * hop;
    const end = Math.min(samples.length, start + hop);
    let sum = 0;
    for (let s = start; s < end; s += 1) {
      const value = samples[s] ?? 0;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    envelope[i] = rms;
    if (rms > max) max = rms;
  }
  if (max > 0) {
    for (let i = 0; i < count; i += 1) envelope[i] = (envelope[i] ?? 0) / max;
  }
  return envelope;
}

/** Positive first differences of the energy envelope (onset strength). */
export function onsetEnvelope(energy: readonly number[]): number[] {
  const onset: number[] = new Array<number>(energy.length).fill(0);
  for (let i = 1; i < energy.length; i += 1) {
    onset[i] = Math.max(0, (energy[i] ?? 0) - (energy[i - 1] ?? 0));
  }
  return onset;
}

/**
 * Autocorrelation score of `onset` at a lag (in hops): the raw
 * sum of products, NOT normalised by the overlap length — with
 * normalisation, a multiple of the true period (fewer overlapping
 * samples, same impulse pairs) scores slightly higher than the
 * period itself and the tempo halves. The raw sum decays with lag
 * (fewer pairs), so the fundamental period wins.
 */
function autocorrelationAt(onset: readonly number[], lag: number): number {
  let sum = 0;
  const n = onset.length - lag;
  if (n <= 0) return 0;
  for (let i = 0; i < n; i += 1) {
    sum += (onset[i] ?? 0) * (onset[i + lag] ?? 0);
  }
  return sum;
}

/** 3-hop moving average — widens short onsets so a period that is
 * not an integer number of hops still correlates at its nearest
 * integer lags instead of only at twice the period. */
function smoothOnset(onset: readonly number[]): number[] {
  const out: number[] = new Array<number>(onset.length).fill(0);
  for (let i = 0; i < onset.length; i += 1) {
    const a = onset[i - 1] ?? 0;
    const b = onset[i] ?? 0;
    const c = onset[i + 1] ?? 0;
    out[i] = (a + b + c) / 3;
  }
  return out;
}

/**
 * Best tempo for the onset envelope. Returns the BPM, the period
 * in hops, and the raw autocorrelation score at that period.
 * Null when the envelope is too short or has no onsets at all.
 *
 * The lag picked is the SMALLEST lag whose score is within 85% of
 * the best score — the fundamental period, not one of its
 * multiples (a 1 s lag correlates as well as a 0.5 s lag on a
 * perfectly periodic signal, but the 0.5 s lag is the tempo).
 */
export function estimateTempo(
  onset: readonly number[],
  hopsPerSecond: number,
  minBpm: number = BEAT_MIN_BPM,
  maxBpm: number = BEAT_MAX_BPM,
): { bpm: number; periodHops: number; score: number } | null {
  const totalOnset = onset.reduce((sum, value) => sum + value, 0);
  if (onset.length < 8 || totalOnset <= 0) return null;
  const smoothed = smoothOnset(onset);
  const minLag = Math.max(1, Math.floor((60 / maxBpm) * hopsPerSecond));
  const maxLag = Math.min(
    Math.floor(onset.length / 2),
    Math.floor((60 / minBpm) * hopsPerSecond),
  );
  if (maxLag <= minLag) return null;
  const scores: number[] = [];
  let bestScore = 0;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    const score = autocorrelationAt(smoothed, lag);
    scores.push(score);
    if (score > bestScore) bestScore = score;
  }
  if (bestScore <= 0) return null;
  // Fundamental: the smallest lag within 85% of the best score.
  let bestLag = maxLag;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    if ((scores[lag - minLag] ?? 0) >= bestScore * 0.85) {
      bestLag = lag;
      break;
    }
  }
  return {
    bpm: (60 * hopsPerSecond) / bestLag,
    periodHops: bestLag,
    score: scores[bestLag - minLag] ?? bestScore,
  };
}

/**
 * Pick beat times from the onset envelope at a known period:
 * the phase (offset within one period) whose grid hits the most
 * onset energy, then a local maximum within half a period of each
 * expected beat. Times are in seconds.
 */
export function pickBeats(
  onset: readonly number[],
  periodHops: number,
  hopSeconds: number,
): number[] {
  const period = Math.max(1, Math.round(periodHops));
  if (onset.length < period) return [];
  // Best phase: sum the onset energy on each phase's grid.
  let bestPhase = 0;
  let bestEnergy = -1;
  for (let phase = 0; phase < period; phase += 1) {
    let energy = 0;
    for (let i = phase; i < onset.length; i += period) {
      energy += onset[i] ?? 0;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestPhase = phase;
    }
  }
  const halfPeriod = Math.max(1, Math.floor(period / 2));
  const beats: number[] = [];
  for (let expected = bestPhase; expected < onset.length; expected += period) {
    // Local maximum of the onset envelope near the expected beat.
    let peakIndex = expected;
    let peakValue = onset[expected] ?? 0;
    const from = Math.max(0, expected - halfPeriod);
    const to = Math.min(onset.length - 1, expected + halfPeriod);
    for (let i = from; i <= to; i += 1) {
      const value = onset[i] ?? 0;
      if (value > peakValue) {
        peakValue = value;
        peakIndex = i;
      }
    }
    // Skip beats with no onset at all (silence) — a grid point with
    // zero energy is not a beat.
    if (peakValue <= 0) continue;
    beats.push(peakIndex * hopSeconds);
  }
  return beats;
}

/**
 * Full beat detection on mono samples. Returns null when the audio
 * is silent or too short to estimate a tempo from.
 */
export function detectBeats(
  samples: Float32Array,
  sampleRate: number,
  hopSamples: number = BEAT_HOP_SAMPLES,
): BeatDetectionResult | null {
  if (samples.length === 0 || sampleRate <= 0) return null;
  const energy = computeEnergyEnvelope(samples, hopSamples);
  const onset = onsetEnvelope(energy);
  const hopsPerSecond = sampleRate / hopSamples;
  const tempo = estimateTempo(onset, hopsPerSecond);
  if (tempo === null) return null;
  const hopSeconds = hopSamples / sampleRate;
  const beats = pickBeats(onset, tempo.periodHops, hopSeconds);
  if (beats.length === 0) return null;
  // Confidence: the tempo score relative to the total onset
  // energy — near 1 when the onsets repeat exactly on the grid.
  const onsetEnergy = onset.reduce((sum, value) => sum + value * value, 0);
  const confidence = Math.min(1, tempo.score / Math.max(1e-9, onsetEnergy));
  return {
    bpm: tempo.bpm,
    beats,
    confidence,
    durationSeconds: samples.length / sampleRate,
  };
}
