/**
 * Background-job store (Step 7).
 *
 * The indexer (thumbnails / waveform / proxy) runs as jobs with
 * progress and cancel (spec rule 4: never block the UI thread).
 * This module is the single place jobs live: the indexer creates and
 * updates them, the StatusBar and the Project panel read them, and
 * cancel goes through the `AbortController` stored here.
 *
 * It is a tiny external store (subscribe + snapshot), not Zustand:
 * jobs are transient UI state, not project state, and they must never
 * touch the undo history or the dirty flag.
 */

import { useSyncExternalStore } from "react";

export type MediaJobKind = "thumbnails" | "waveform" | "proxy" | "index";
export type MediaJobStatus = "running" | "done" | "error" | "cancelled";

export interface MediaJob {
  id: string;
  assetId: string;
  kind: MediaJobKind;
  /** e.g. "Indexing clip.mp4" — shown in the status bar. */
  label: string;
  /** 0–1. */
  progress: number;
  status: MediaJobStatus;
  error?: string;
}

const jobs = new Map<string, MediaJob>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let jobCounter = 0;
/**
 * The cached snapshot for `useSyncExternalStore`: it must be the
 * *same array* between notifications, or React re-renders in a loop.
 * Rebuilt only when the jobs change (in `emit()`).
 */
let cachedSnapshot: MediaJob[] = [];

function emit(): void {
  cachedSnapshot = [...jobs.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const listener of listeners) listener();
}

function snapshot(): MediaJob[] {
  return cachedSnapshot;
}

/** React hook: the current job list (re-renders on any job change). */
export function useMediaJobs(): MediaJob[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot,
  );
}

/** Non-React read (Playwright debug handle, tests). */
export function getMediaJobs(): MediaJob[] {
  return snapshot();
}

/** The first still-running job, if any (what the status bar shows). */
export function getActiveMediaJob(): MediaJob | undefined {
  return snapshot().find((job) => job.status === "running");
}

/** Test helper: drop every job. */
export function clearMediaJobs(): void {
  jobs.clear();
  controllers.clear();
  jobCounter = 0;
  emit();
}

/** Create a running job and return its id + abort signal. */
export function startMediaJob(
  assetId: string,
  kind: MediaJobKind,
  label: string,
): { jobId: string; signal: AbortSignal } {
  jobCounter += 1;
  const jobId = `job-${jobCounter}`;
  const controller = new AbortController();
  controllers.set(jobId, controller);
  jobs.set(jobId, {
    id: jobId,
    assetId,
    kind,
    label,
    progress: 0,
    status: "running",
  });
  emit();
  return { jobId, signal: controller.signal };
}

export function updateMediaJob(
  jobId: string,
  patch: { progress?: number; label?: string },
): void {
  const job = jobs.get(jobId);
  if (job === undefined) return;
  jobs.set(jobId, { ...job, ...patch });
  emit();
}

export function finishMediaJob(jobId: string, status: MediaJobStatus, error?: string): void {
  const job = jobs.get(jobId);
  if (job === undefined) return;
  jobs.set(jobId, {
    ...job,
    status,
    progress: status === "done" ? 1 : job.progress,
    error,
  });
  controllers.delete(jobId);
  emit();
}

/** Cancel a running job: aborts its signal and marks it cancelled. */
export function cancelMediaJob(jobId: string): void {
  const controller = controllers.get(jobId);
  const job = jobs.get(jobId);
  if (job === undefined || job.status !== "running") return;
  controller?.abort();
  jobs.set(jobId, { ...job, status: "cancelled" });
  controllers.delete(jobId);
  emit();
}
