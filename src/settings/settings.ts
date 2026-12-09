/**
 * App settings (Step 12, release) — the single persisted settings
 * record, `k3ycut:settings:v1` in localStorage.
 *
 * Everything in here actually takes effect (verified by
 * scripts/verify-step12.mjs):
 *
 * - `mode` — Simple hides the advanced inspector sections and the
 *   audio meters, Pro shows everything (same toggle as the title
 *   bar; the two stay in sync).
 * - `theme` — dark / light. Mirrors the pre-paint `k3ycut:theme`
 *   key (see src/theme.ts + index.html); both are written together.
 * - `cacheSizeMB` — the IndexedDB media-cache budget, enforced by
 *   src/media/cacheLimits.ts: when the cache grows past the budget
 *   the oldest assets (by first-cached time) are evicted until it
 *   fits. The budget is a soft cap on what K3yCut itself keeps —
 *   the browser may still evict the whole origin storage under
 *   pressure, exactly as before.
 * - `hardwareAcceleration` — which compute device the AI
 *   background-removal pipeline prefers: `auto` (wasm CPU first,
 *   WebGPU fallback — the Step 11 default), `webgpu` (WebGPU first,
 *   wasm fallback), `cpu` (wasm only, never WebGPU). It controls
 *   the background-removal device order only: the preview
 *   compositor is Canvas 2D (software) and export goes through
 *   MediaRecorder, so neither is affected by this toggle — the
 *   Settings panel says so.
 * - `autosaveIntervalSec` — how often a dirty project is snapshotted
 *   to localStorage; 0 = off (no timer, no unload snapshot, and
 *   crash recovery has nothing to offer until the next save).
 * - `shortcutOverrides` — user rebinds, shortcut id → binding.
 *   Only ids present here differ from the built-in keymap
 *   (src/keymap.ts); the editor refuses a binding that is already
 *   taken by another shortcut.
 *
 * Validation is field-by-field with defaults: a corrupt, partial,
 * or future-version record never crashes the app — bad fields fall
 * back to their default and unknown fields are dropped.
 */

import type { KeyBinding, ShortcutOverrides } from "../keymap";

export type HardwareAcceleration = "auto" | "webgpu" | "cpu";

export interface Settings {
  version: 1;
  mode: "simple" | "pro";
  theme: "dark" | "light";
  cacheSizeMB: number;
  hardwareAcceleration: HardwareAcceleration;
  autosaveIntervalSec: number;
  shortcutOverrides: ShortcutOverrides;
}

export const SETTINGS_STORAGE_KEY = "k3ycut:settings:v1";

/** Media-cache budget choices offered in the Settings panel. */
export const CACHE_SIZE_OPTIONS_MB = [256, 512, 1024, 2048, 4096] as const;

/** Autosave interval choices (seconds); 0 = off. */
export const AUTOSAVE_OPTIONS_SEC = [0, 15, 30, 60, 120, 300] as const;

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  mode: "pro",
  theme: "light",
  cacheSizeMB: 1024,
  hardwareAcceleration: "auto",
  autosaveIntervalSec: 60,
  shortcutOverrides: {},
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike {
  return globalThis.localStorage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidBinding(value: unknown): value is KeyBinding {
  if (!isRecord(value)) return false;
  return (
    typeof value.key === "string" &&
    value.key.length > 0 &&
    typeof value.ctrl === "boolean" &&
    typeof value.shift === "boolean" &&
    typeof value.alt === "boolean"
  );
}

function validateOverrides(value: unknown): ShortcutOverrides {
  if (!isRecord(value)) return {};
  const overrides: ShortcutOverrides = {};
  for (const [id, binding] of Object.entries(value)) {
    if (isValidBinding(binding)) overrides[id] = binding;
  }
  return overrides;
}

/**
 * Validate an unknown parsed value into a Settings object: every
 * field is checked against its allowed range and falls back to the
 * default when it is missing, the wrong type, or out of range.
 * A wrong `version` resets the whole record (a future format must
 * not be misread as the current one).
 */
export function validateSettings(value: unknown): Settings {
  if (!isRecord(value) || value.version !== 1) return { ...DEFAULT_SETTINGS };
  return {
    version: 1,
    mode: value.mode === "simple" ? "simple" : "pro",
    theme: value.theme === "light" ? "light" : "dark",
    cacheSizeMB:
      typeof value.cacheSizeMB === "number" &&
      (CACHE_SIZE_OPTIONS_MB as readonly number[]).includes(value.cacheSizeMB)
        ? value.cacheSizeMB
        : DEFAULT_SETTINGS.cacheSizeMB,
    hardwareAcceleration:
      value.hardwareAcceleration === "webgpu" ||
      value.hardwareAcceleration === "cpu"
        ? value.hardwareAcceleration
        : "auto",
    autosaveIntervalSec:
      typeof value.autosaveIntervalSec === "number" &&
      (AUTOSAVE_OPTIONS_SEC as readonly number[]).includes(
        value.autosaveIntervalSec,
      )
        ? value.autosaveIntervalSec
        : DEFAULT_SETTINGS.autosaveIntervalSec,
    shortcutOverrides: validateOverrides(value.shortcutOverrides),
  };
}

/** Load settings, or the defaults when nothing (valid) is stored. */
export function loadSettings(storage: StorageLike = defaultStorage()): Settings {
  let raw: string | null;
  try {
    raw = storage.getItem(SETTINGS_STORAGE_KEY);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (raw === null) return { ...DEFAULT_SETTINGS };
  try {
    return validateSettings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Persist settings. Throws are the caller's problem only in tests — the app wraps calls in try/catch. */
export function saveSettings(
  settings: Settings,
  storage: StorageLike = defaultStorage(),
): void {
  storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

/** True when a settings record exists in storage at all. */
export function hasStoredSettings(
  storage: StorageLike = defaultStorage(),
): boolean {
  try {
    return storage.getItem(SETTINGS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * One-line summary for the diagnostic log header. No project names,
 * file paths, or other user data — only the setting values.
 */
export function settingsSummary(settings: Settings): string {
  const rebinds = Object.keys(settings.shortcutOverrides).length;
  return (
    `mode=${settings.mode} theme=${settings.theme} ` +
    `cache=${settings.cacheSizeMB}MB hw=${settings.hardwareAcceleration} ` +
    `autosave=${settings.autosaveIntervalSec}s rebinds=${rebinds}`
  );
}
