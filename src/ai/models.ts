/**
 * AI model manager (Step 11, web-only).
 *
 * The registry of the two local models plus a tiny Zustand store
 * for their load state. Models download lazily on first use from
 * the Hugging Face Hub (remote models — the app never ships them),
 * with progress and a cancel that stops waiting. The browser cache
 * (`env.useBrowserCache`) keeps the files, so a second load is
 * instant; the store itself is per-session only.
 *
 * Honest cancel: transformers.js exposes no abort for an in-flight
 * pipeline load, so Cancel marks the run cancelled and discards
 * the result when it resolves — the download may finish in the
 * background and the next attempt reuses the cache. The UI says
 * exactly that; it never claims the network request was aborted.
 */

import { create } from "zustand";

export type AiModelId = "whisper-tiny" | "bg-remove";

export type AiModelStatus =
  | "not-downloaded"
  | "downloading"
  | "ready"
  | "error"
  | "cancelled";

export interface AiModelInfo {
  id: AiModelId;
  /** Shown in the model manager. */
  label: string;
  description: string;
  /** Hugging Face model id. */
  hubId: string;
  /** Human download size (quantized weights + tokenizer where any). */
  sizeLabel: string;
  /** Which feature it powers. */
  usedBy: string;
}

export const AI_MODELS: AiModelInfo[] = [
  {
    id: "whisper-tiny",
    label: "Whisper tiny",
    description:
      "Speech recognition (39M parameters, quantized). Runs fully in the browser on ONNX Runtime Web; transcribes the selected clip's audio into caption segments.",
    hubId: "onnx-community/whisper-tiny",
    sizeLabel: "≈ 43 MB download",
    usedBy: "Auto-Captions",
  },
  {
    id: "bg-remove",
    label: "Background removal (MODNet)",
    description:
      "Person segmentation (MODNet, quantized). Runs fully in the browser on ONNX Runtime Web; masks the person in a video clip so the background drops out. Experimental.",
    hubId: "Xenova/modnet",
    sizeLabel: "≈ 7 MB download",
    usedBy: "Background removal (experimental)",
  },
];

export function aiModelById(id: AiModelId): AiModelInfo {
  const found = AI_MODELS.find((model) => model.id === id);
  if (found === undefined) throw new Error(`Unknown AI model ${id}`);
  return found;
}

export interface AiModelState {
  status: AiModelStatus;
  /** 0–1 while downloading. */
  progress: number;
  /** Last file the loader reported (shown while downloading). */
  file: string | null;
  error: string | null;
  /** Which compute device actually loaded it (wasm CPU / WebGPU). */
  device: string | null;
}

export const INITIAL_MODEL_STATE: AiModelState = {
  status: "not-downloaded",
  progress: 0,
  file: null,
  error: null,
  device: null,
};

interface AiModelStore {
  models: Record<AiModelId, AiModelState>;
  setModel: (id: AiModelId, patch: Partial<AiModelState>) => void;
  resetModel: (id: AiModelId) => void;
}

export const useAiModelStore = create<AiModelStore>()((set) => ({
  models: {
    "whisper-tiny": { ...INITIAL_MODEL_STATE },
    "bg-remove": { ...INITIAL_MODEL_STATE },
  },
  setModel: (id, patch) =>
    set((state) => ({
      models: { ...state.models, [id]: { ...state.models[id], ...patch } },
    })),
  resetModel: (id) =>
    set((state) => ({
      models: { ...state.models, [id]: { ...INITIAL_MODEL_STATE } },
    })),
}));

/** A run token: bumping it cancels the previous run's result. */
let runCounter = 0;
export function nextAiRunId(): number {
  runCounter += 1;
  return runCounter;
}
