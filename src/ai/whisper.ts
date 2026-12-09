/**
 * Whisper auto-captions (Step 11, web-only).
 *
 * Speech recognition runs entirely in the browser: transformers.js
 * (ONNX Runtime Web, wasm CPU) loads `onnx-community/whisper-tiny`
 * (quantized) from the Hugging Face Hub on first use and transcribes
 * a 16 kHz mono Float32Array. Nothing is uploaded anywhere — the
 * audio never leaves the machine; the only network use is the
 * one-time model download.
 *
 * The pipeline returns word/chunk timestamps when asked
 * (`return_timestamps: true`); chunks become caption segments.
 * Short chunks (< 1 frame) are merged into the previous segment
 * instead of dropped, so no words are lost to rounding.
 *
 * Cancel: `isCancelled` is checked between phases; an in-flight
 * inference cannot be aborted by transformers.js, so cancelling
 * mid-inference discards the result when it resolves (see
 * `src/ai/models.ts`).
 */

import { loadTransformers, withTimeout } from "./loader";
import type { ModelLoadProgress, TransformersPipeline } from "./loader";
import { WHISPER_SAMPLE_RATE } from "./captions";
import { aiModelById, nextAiRunId, useAiModelStore } from "./models";
import type { CaptionSegment } from "./subtitles";
import { MIN_CLIP_DURATION_US } from "../project/types";

export const WHISPER_MODEL_ID = "onnx-community/whisper-tiny";

/**
 * Time-box for the model load. The 43 MB model + session creation
 * takes ~35 s when the network is healthy; 180 s is a generous
 * multiple, and a stall past it means the download hung (the same
 * stalled-fetch failure seen with the bg model behind a proxy) —
 * fail loudly so the user can retry instead of watching
 * "downloading" forever.
 */
export const WHISPER_LOAD_TIMEOUT_MS = 180_000;

export type WhisperPhase = "loading-model" | "transcribing";

export interface WhisperProgress {
  phase: WhisperPhase;
  /** 0–1 within the phase. */
  progress: number;
  /** File being downloaded, while loading. */
  file: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface WhisperChunk {
  timestamp: [number, number | null] | [number];
  text: string;
}

function asWhisperChunks(value: unknown): WhisperChunk[] | null {
  if (!isRecord(value)) return null;
  const chunks = value.chunks;
  if (!Array.isArray(chunks)) return null;
  const out: WhisperChunk[] = [];
  for (const entry of chunks) {
    if (!isRecord(entry)) return null;
    if (typeof entry.text !== "string") return null;
    if (!Array.isArray(entry.timestamp)) return null;
    const start = entry.timestamp[0];
    const end = entry.timestamp[1];
    if (typeof start !== "number" || !Number.isFinite(start)) return null;
    if (end !== undefined && end !== null && typeof end !== "number") return null;
    out.push({
      timestamp: [start, typeof end === "number" ? end : null],
      text: entry.text,
    });
  }
  return out;
}

let whisperPipeline: TransformersPipeline | null = null;
let whisperPipelineRunId = 0;

/** The cached pipeline, or null when it has not loaded yet. */
export function getWhisperPipeline(): TransformersPipeline | null {
  return whisperPipeline;
}

function reportModelProgress(progress: ModelLoadProgress): void {
  const store = useAiModelStore.getState();
  const state = store.models["whisper-tiny"];
  if (state.status !== "downloading") return;
  store.setModel("whisper-tiny", {
    progress: Math.min(1, Math.max(0, progress.progress)),
    file: progress.file,
  });
}

/**
 * Load the Whisper pipeline (downloads the model on first use).
 * `onProgress` reports the loading phase; `isCancelled` is
 * checked before the pipeline is stored — a cancelled load is
 * discarded, never marked ready.
 */
export async function loadWhisperPipeline(
  onProgress: (progress: WhisperProgress) => void,
  isCancelled: () => boolean,
): Promise<TransformersPipeline> {
  if (whisperPipeline !== null) {
    onProgress({ phase: "loading-model", progress: 1, file: null });
    return whisperPipeline;
  }
  const runId = nextAiRunId();
  whisperPipelineRunId = runId;
  const store = useAiModelStore.getState();
  store.setModel("whisper-tiny", { status: "downloading", progress: 0, file: null, error: null });
  try {
    const lib = await loadTransformers();
    onProgress({ phase: "loading-model", progress: 0.05, file: null });
    const pipeline = await withTimeout(
      lib.pipeline("automatic-speech-recognition", WHISPER_MODEL_ID, {
        // transformers.js 3.x dtype: "q8" loads the *quantized* ONNX
        // files (encoder_model_quantized.onnx etc.). "quantized" is
        // NOT a valid dtype — it throws "Invalid dtype".
        dtype: "q8",
        progress_callback: (progress: ModelLoadProgress) => {
          // A timed-out attempt whose fetch later un-stalls must
          // not overwrite the retry's progress.
          if (whisperPipelineRunId !== runId) return;
          reportModelProgress(progress);
          onProgress({
            phase: "loading-model",
            progress: 0.05 + progress.progress * 0.9,
            file: progress.file,
          });
        },
      }),
      WHISPER_LOAD_TIMEOUT_MS,
      `Whisper model load timed out after ${WHISPER_LOAD_TIMEOUT_MS / 1000} s — the download stalled; check your connection and try again`,
    );
    if (isCancelled() || whisperPipelineRunId !== runId) {
      throw new Error("Whisper load cancelled");
    }
    whisperPipeline = pipeline;
    store.setModel("whisper-tiny", { status: "ready", progress: 1, file: null, device: "wasm (CPU)" });
    onProgress({ phase: "loading-model", progress: 1, file: null });
    return pipeline;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Whisper failed to load";
    if (!isCancelled()) {
      store.setModel("whisper-tiny", { status: "error", progress: 0, file: null, error: message });
    } else {
      store.setModel("whisper-tiny", { status: "cancelled", progress: 0, file: null, error: null });
    }
    throw error;
  }
}

/**
 * Transcribe 16 kHz mono audio into caption segments. Times are
 * relative to the start of the audio (the caller offsets them onto
 * the timeline). Returns an empty array when Whisper hears no
 * speech — silence is a result, not an error.
 */
export async function transcribeAudio(
  audio16k: Float32Array,
  onProgress: (progress: WhisperProgress) => void,
  isCancelled: () => boolean,
): Promise<CaptionSegment[]> {
  const pipeline = await loadWhisperPipeline(onProgress, isCancelled);
  if (isCancelled()) return [];
  onProgress({ phase: "transcribing", progress: 0, file: null });
  const audioSeconds = audio16k.length / WHISPER_SAMPLE_RATE;
  const result: unknown = await pipeline(audio16k, {
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  if (isCancelled()) return [];
  onProgress({ phase: "transcribing", progress: 1, file: null });
  const chunks = asWhisperChunks(result);
  if (chunks === null || chunks.length === 0) {
    // No timestamps (or no speech): fall back to the plain text if
    // there is any, as one segment over the whole clip.
    if (isRecord(result) && typeof result.text === "string" && result.text.trim() !== "") {
      return [
        {
          startUs: 0,
          endUs: Math.max(MIN_CLIP_DURATION_US, Math.round(audioSeconds * 1_000_000)),
          text: result.text.trim(),
        },
      ];
    }
    return [];
  }
  const segments: CaptionSegment[] = [];
  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (text === "") continue;
    const startUs = Math.round(chunk.timestamp[0] * 1_000_000);
    const endRaw = chunk.timestamp[1];
    const endUs =
      endRaw === null || endRaw === undefined
        ? Math.round(audioSeconds * 1_000_000)
        : Math.round(endRaw * 1_000_000);
    if (endUs <= startUs) continue;
    const last = segments[segments.length - 1];
    if (endUs - startUs < MIN_CLIP_DURATION_US && last !== undefined) {
      // Too short to hold a frame: fold the words into the previous
      // segment and stretch it to cover them.
      last.text = `${last.text} ${text}`;
      last.endUs = Math.max(last.endUs, endUs);
      continue;
    }
    segments.push({ startUs, endUs, text });
  }
  return segments;
}

/** Model info for the manager UI. */
export function whisperModelInfo(): { id: "whisper-tiny"; hubId: string; sizeLabel: string } {
  const info = aiModelById("whisper-tiny");
  return { id: "whisper-tiny", hubId: info.hubId, sizeLabel: info.sizeLabel };
}
