/**
 * Lazy load of transformers.js (Step 11, web-only).
 *
 * The AI libraries are NOT bundled with the app — `npm install
 * @huggingface/transformers onnxruntime-web` is still pending the
 * user's approval (see README), so the library is loaded on first
 * use from the jsDelivr CDN, exactly like the models themselves:
 * one dynamic `import()` of the pinned ESM build, cached in this
 * module afterwards. After the first load the browser cache serves
 * it; the app itself never needs the network again for the library.
 *
 * To bundle it instead, change `TRANSFORMERS_CDN_URL` to a static
 * `import("@huggingface/transformers")` once the packages are
 * installed — every other file in `src/ai/` only uses the typed
 * surface declared here, so nothing else changes.
 *
 * The ONNX Runtime Web WASM files transformers.js needs are pointed
 * at the matching onnxruntime-web dist on the same CDN
 * (`env.backends.onnx.wasm.wasmPaths`): the `+esm` build's own
 * relative paths do not resolve to real WASM files, so without
 * this the pipeline fails to initialise.
 */

export const TRANSFORMERS_VERSION = "3.7.2";
export const TRANSFORMERS_CDN_URL =
  `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_VERSION}/+esm`;

/** onnxruntime-web version transformers.js 3.7.2 was built against. */
export const ONNXRUNTIME_WEB_VERSION = "1.22.0-dev.20250409-89f8206ba4";
export const ONNXRUNTIME_WASM_PATHS =
  `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ONNXRUNTIME_WEB_VERSION}/dist/`;

/** Progress events transformers.js reports while loading a model. */
export interface ModelLoadProgress {
  status: string;
  /** File being fetched (e.g. `onnx/encoder_model_quantized.onnx`). */
  file: string;
  /** 0–1 within this file. */
  progress: number;
  loaded: number;
  total: number;
}

export type TransformersDevice = "wasm" | "webgpu";

export interface PipelineOptions {
  dtype?: string;
  device?: TransformersDevice;
  progress_callback?: (progress: ModelLoadProgress) => void;
}

/** The callable a `pipeline()` call returns. */
export type TransformersPipeline = (
  input: unknown,
  options?: Record<string, unknown>,
) => Promise<unknown>;

export interface TransformersEnv {
  allowRemoteModels: boolean;
  useBrowserCache: boolean;
  backends: {
    onnx: {
      wasm: { wasmPaths: string; numThreads?: number };
    };
  };
}

/** Minimal typed surface of transformers.js used by this step. */
export interface TransformersLib {
  env: TransformersEnv;
  pipeline: (
    task: string,
    model: string,
    options?: PipelineOptions,
  ) => Promise<TransformersPipeline>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Narrow an unknown value to the transformers.js surface, or null. */
function asTransformersLib(value: unknown): TransformersLib | null {
  if (!isRecord(value)) return null;
  if (typeof value.pipeline !== "function") return null;
  if (!isRecord(value.env)) return null;
  return value as unknown as TransformersLib;
}

let cachedLib: TransformersLib | null = null;
let loadingPromise: Promise<TransformersLib> | null = null;

/**
 * Load transformers.js once (dynamic import from the CDN) and
 * configure it for in-browser use: remote models on, browser
 * cache on, WASM files from the CDN dist. Throws the import error
 * when the library cannot be fetched (offline, CDN down).
 */
export function loadTransformers(): Promise<TransformersLib> {
  if (cachedLib !== null) return Promise.resolve(cachedLib);
  if (loadingPromise !== null) return loadingPromise;
  loadingPromise = (async (): Promise<TransformersLib> => {
    const module = (await import(
      /* @vite-ignore */ TRANSFORMERS_CDN_URL
    )) as unknown;
    const lib = asTransformersLib(module);
    if (lib === null) {
      throw new Error(
        "transformers.js did not load: the CDN module has no pipeline() export",
      );
    }
    lib.env.allowRemoteModels = true;
    lib.env.useBrowserCache = true;
    lib.env.backends.onnx.wasm.wasmPaths = ONNXRUNTIME_WASM_PATHS;
    cachedLib = lib;
    return lib;
  })();
  return loadingPromise;
}

/** Test seam: drop the cached library so a fresh load can be tried. */
export function resetTransformersForTests(): void {
  cachedLib = null;
  loadingPromise = null;
}

/**
 * Race a promise against a clock. The timeout rejects with
 * `message` and a `code` of "LOAD_TIMEOUT"; the wrapped promise
 * keeps running in the background, and a rejection that arrives
 * after the timeout won is swallowed here so it never surfaces
 * as an unhandled rejection — the caller has already moved on
 * (a retry supersedes it).
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  promise.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(message) as Error & { code?: string };
      error.code = "LOAD_TIMEOUT";
      reject(error);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** True when the error is a withTimeout timeout (not a real load failure). */
export function isLoadTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "LOAD_TIMEOUT"
  );
}
