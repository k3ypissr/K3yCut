/**
 * Captions → timeline (Step 11, web-only).
 *
 * Pure helpers that turn `CaptionSegment`s (from Whisper, an
 * imported subtitle file, or a pasted transcript) into editable
 * Text clips on a Text track, reusing the Step 10 text engine:
 * every caption clip carries a `TextStyle` (white, stroked,
 * shadowed — the classic caption look) and `caption: true`, so the
 * exporters know which T1 clips are captions and which are titles.
 *
 * Placement never overlaps: segments are laid out in start order
 * and each clip is shifted forward past the previous placed clip
 * and past any existing clip on the track. A segment that cannot
 * fit a full frame after shifting is dropped and reported — the
 * caller shows the count, never silently loses text.
 */

import { DEFAULT_TEXT_STYLE, MIN_CLIP_DURATION_US } from "../project/types";
import type { Clip, TextStyle } from "../project/types";
import type { CaptionSegment } from "./subtitles";

/** Whisper runs at 16 kHz mono — the sample rate its model expects. */
export const WHISPER_SAMPLE_RATE = 16_000;

/** Caption text style: smaller than a title, bottom-centre look. */
export const CAPTION_TEXT_STYLE: TextStyle = {
  ...DEFAULT_TEXT_STYLE,
  fontSize: 64,
  color: "#FFFFFF",
  strokeColor: "#0B0C10",
  strokeWidth: 3,
  shadowColor: "rgba(0,0,0,0.6)",
  shadowBlur: 8,
  shadowOffsetX: 0,
  shadowOffsetY: 4,
  backgroundColor: null,
  backgroundPadding: 24,
  align: "center",
  animationPresetId: "none",
};

export interface PlacedCaptionClip {
  clip: Clip;
  /** The segment this clip came from (for the caller's summary). */
  segment: CaptionSegment;
}

export interface PlaceCaptionClipsResult {
  placed: PlacedCaptionClip[];
  /** Segments dropped because no full frame fit after shifting. */
  dropped: CaptionSegment[];
}

/** Existing clip windows on the target track, sorted by start. */
export interface ExistingClipWindow {
  startUs: number;
  endUs: number;
}

/**
 * Place segments as Text clips on a Text track without overlapping
 * each other or `existing`. `makeId` supplies a fresh clip id per
 * segment; `offsetUs` shifts every segment (captions for a clip
 * that does not start at 0 on the timeline).
 */
export function placeCaptionClips(
  segments: CaptionSegment[],
  existing: ExistingClipWindow[],
  offsetUs: number,
  makeId: () => string,
): PlaceCaptionClipsResult {
  const sorted = [...segments].sort((a, b) => a.startUs - b.startUs);
  const windows = [...existing]
    .map((w) => ({ startUs: w.startUs, endUs: w.endUs }))
    .sort((a, b) => a.startUs - b.startUs);
  const placed: PlacedCaptionClip[] = [];
  const dropped: CaptionSegment[] = [];
  // The cursor is the earliest free time; every placed clip moves it.
  let cursorUs = Math.max(0, offsetUs);
  for (const segment of sorted) {
    let startUs = Math.max(cursorUs, segment.startUs + offsetUs);
    const endUs = segment.endUs + offsetUs;
    // Shift past any existing clip the segment would overlap.
    for (const window of windows) {
      if (startUs < window.endUs && endUs > window.startUs) {
        startUs = Math.max(startUs, window.endUs);
      }
    }
    if (endUs - startUs < MIN_CLIP_DURATION_US) {
      dropped.push(segment);
      continue;
    }
    const durationUs = endUs - startUs;
    const text = segment.text.replace(/\n/g, " ").replace(/\s+/g, " ").trim();
    if (text === "") {
      dropped.push(segment);
      continue;
    }
    const clip: Clip = {
      id: makeId(),
      assetId: null,
      name: `Caption: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`,
      timelineStartUs: startUs,
      timelineDurationUs: durationUs,
      sourceInUs: 0,
      speedCurve: [],
      transform: { x: 0, y: 360, scale: 100, rotation: 0, anchorX: 960, anchorY: 540 },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 0,
      text: { ...CAPTION_TEXT_STYLE, text },
      caption: true,
    };
    placed.push({ clip, segment });
    windows.push({ startUs, endUs: startUs + durationUs });
    windows.sort((a, b) => a.startUs - b.startUs);
    cursorUs = startUs + durationUs;
  }
  return { placed, dropped };
}

/**
 * Turn pasted transcript text into timed segments spread across
 * `[rangeStartUs, rangeEndUs)`, each word-count proportional: a
 * sentence with twice the words gets twice the time. Lines are
 * sentences (split on `. ! ?` and newlines); empty lines are
 * dropped. This is the honest fallback engine — labelled
 * "Transcript (manual timing)" in the UI, never presented as
 * speech recognition.
 */
export function transcriptToSegments(
  transcript: string,
  rangeStartUs: number,
  rangeEndUs: number,
): CaptionSegment[] {
  const sentences = transcript
    .split(/[\n\r]+|[.!?]+\s+/)
    .map((line) => line.replace(/[.!?]+$/, "").trim())
    .filter((line) => line !== "");
  if (sentences.length === 0) return [];
  const totalWords = sentences.reduce(
    (sum, line) => sum + line.split(/\s+/).filter((w) => w !== "").length,
    0,
  );
  if (totalWords === 0) return [];
  const rangeUs = Math.max(0, rangeEndUs - rangeStartUs);
  const segments: CaptionSegment[] = [];
  let cursorUs = rangeStartUs;
  for (let i = 0; i < sentences.length; i += 1) {
    const line = sentences[i] ?? "";
    const words = line.split(/\s+/).filter((w) => w !== "").length;
    const isLast = i === sentences.length - 1;
    const endUs = isLast
      ? rangeEndUs
      : cursorUs + Math.round((rangeUs * words) / totalWords);
    if (endUs - cursorUs >= MIN_CLIP_DURATION_US) {
      segments.push({ startUs: cursorUs, endUs, text: line });
    }
    cursorUs = endUs;
  }
  return segments;
}

/**
 * Linear-interpolation resample of mono samples to a new sample
 * rate (used to feed Whisper 16 kHz audio from any source rate).
 * Pure and deterministic; the last sample is held past the end.
 */
export function resampleMono(
  samples: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  if (fromRate <= 0 || toRate <= 0) return new Float32Array(0);
  if (fromRate === toRate) return Float32Array.from(samples);
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const frac = position - index;
    const a = samples[index] ?? 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] ?? 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Mix channel data down to one mono Float32Array (mean of channels). */
export function mixToMono(channelData: readonly Float32Array[]): Float32Array {
  if (channelData.length === 0) return new Float32Array(0);
  const length = channelData[0]?.length ?? 0;
  if (length === 0) return new Float32Array(0);
  if (channelData.length === 1) return Float32Array.from(channelData[0] ?? []);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (const channel of channelData) sum += channel[i] ?? 0;
    out[i] = sum / channelData.length;
  }
  return out;
}
