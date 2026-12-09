/**
 * Autosave snapshots + crash recovery (Step 5, web-only).
 *
 * Every 60 seconds (and on page unload) the app writes a snapshot of
 * the current project to localStorage under `k3ycut:autosave:v1` —
 * but only while the project is dirty, so a clean project never
 * overwrites a snapshot that a crash still needs. A separate
 * `k3ycut:last-saved:v1` timestamp records the last explicit
 * Save / Save As / Open / New (or recovery baseline); a snapshot
 * counts as "newer than the last saved state" — and is offered for
 * recovery — only when its `savedAt` is after that timestamp.
 *
 * The record is validated with the same `.k3y` validator as opened
 * files (`validateProjectData` in `file.ts`): a corrupt autosave is
 * treated as absent, never as a project.
 *
 * All functions take an explicit `Storage` so tests can pass a fake;
 * the app passes `window.localStorage`.
 */

import type { Project } from "./types";
import { validateProjectData } from "./file";

/** localStorage key for the autosave snapshot. */
export const AUTOSAVE_STORAGE_KEY = "k3ycut:autosave:v1";

/** localStorage key for the last explicit save/open timestamp. */
export const LAST_SAVED_STORAGE_KEY = "k3ycut:last-saved:v1";

/** Autosave records are versioned so a future format can be told apart. */
export const AUTOSAVE_VERSION = 1;

/** How often a dirty project is snapshotted to localStorage. */
export const AUTOSAVE_INTERVAL_MS = 60_000;

export interface AutosaveRecord {
  version: number;
  /** `Date.now()` when the snapshot was written. */
  savedAt: number;
  project: Project;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike {
  return globalThis.localStorage;
}

/** Write a snapshot of the project (caller checks `dirty` first). */
export function writeAutosave(
  project: Project,
  storage: StorageLike = defaultStorage(),
  nowMs: number = Date.now(),
): void {
  const record: AutosaveRecord = { version: AUTOSAVE_VERSION, savedAt: nowMs, project };
  storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(record));
}

/**
 * Read the autosave snapshot, or null when there is none, it is not
 * valid JSON, it has the wrong version, or its project fails `.k3y`
 * validation. A bad record is removed so it cannot prompt again.
 */
export function readAutosave(
  storage: StorageLike = defaultStorage(),
): AutosaveRecord | null {
  let raw: string | null;
  try {
    raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
    return null;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== AUTOSAVE_VERSION ||
    !Number.isFinite((parsed as { savedAt?: unknown }).savedAt)
  ) {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
    return null;
  }
  const { savedAt, project } = parsed as { savedAt: number; project: unknown };
  const validated = validateProjectData(project);
  if (!validated.ok) {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
    return null;
  }
  return { version: AUTOSAVE_VERSION, savedAt, project: validated.project };
}

/** Delete the autosave snapshot (after a save, an open, or a discard). */
export function clearAutosave(storage: StorageLike = defaultStorage()): void {
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // Storage unavailable (e.g. private mode): nothing to clear.
  }
}

/** Record that the project was explicitly saved / opened / created. */
export function recordSaved(
  storage: StorageLike = defaultStorage(),
  nowMs: number = Date.now(),
): void {
  try {
    storage.setItem(LAST_SAVED_STORAGE_KEY, JSON.stringify({ savedAt: nowMs }));
  } catch {
    // Storage unavailable: recovery simply offers any snapshot found.
  }
}

/** The last explicit save/open timestamp, or null when never saved. */
export function readLastSavedAt(
  storage: StorageLike = defaultStorage(),
): number | null {
  let raw: string | null;
  try {
    raw = storage.getItem(LAST_SAVED_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as { savedAt?: unknown };
    return typeof parsed.savedAt === "number" && Number.isFinite(parsed.savedAt)
      ? parsed.savedAt
      : null;
  } catch {
    return null;
  }
}

/**
 * True when the snapshot holds edits newer than the last saved state:
 * its `savedAt` is after the last explicit save/open (or there never
 * was one). A snapshot written before the last save is stale — the
 * save already captured that state (and clears the snapshot anyway).
 */
export function shouldOfferRecovery(
  autosave: AutosaveRecord,
  lastSavedAt: number | null,
): boolean {
  return autosave.savedAt > (lastSavedAt ?? 0);
}
