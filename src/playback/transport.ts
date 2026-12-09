/**
 * Playback transport math (Step 8, web-only).
 *
 * Pure functions for in/out points, looping and J/K/L shuttle.
 * The engine (`src/playback/engine.ts`) calls these once per frame;
 * the tests pin the edge cases (wrap, clamp, reverse, empty range).
 *
 * All times are integer microseconds (spec rule 1).
 */

export interface TransportBounds {
  /** In point, or null for the project start. */
  inUs: number | null;
  /** Out point, or null for the project end. */
  outUs: number | null;
  loop: boolean;
  /** Full project duration, integer microseconds. */
  durationUs: number;
}

/** Clamp an in/out pair to the project and drop it when it is empty. */
export function normalizeRange(
  inUs: number | null,
  outUs: number | null,
  durationUs: number,
): { inUs: number | null; outUs: number | null } {
  const clampedIn =
    inUs === null ? null : Math.min(Math.max(0, inUs), Math.max(0, durationUs));
  const clampedOut =
    outUs === null ? null : Math.min(Math.max(0, outUs), Math.max(0, durationUs));
  if (clampedIn !== null && clampedOut !== null && clampedOut <= clampedIn) {
    return { inUs: null, outUs: null };
  }
  return { inUs: clampedIn, outUs: clampedOut };
}

/** Start of the playable range (in point, else 0). */
export function rangeStart(bounds: TransportBounds): number {
  return bounds.inUs ?? 0;
}

/** End of the playable range (out point, else project duration). */
export function rangeEnd(bounds: TransportBounds): number {
  return bounds.outUs ?? bounds.durationUs;
}

export interface AdvanceResult {
  /** New playhead, integer microseconds. */
  playheadUs: number;
  /** True when playback hit a range end and stopped (loop off). */
  stopped: boolean;
  /** True when playback wrapped around to the range start (loop on). */
  wrapped: boolean;
}

/**
 * Advance the playhead by `dtUs` at the given shuttle `rate`
 * (1 = normal, 2/4 = fast forward, -1/-2/-4 = reverse, 0 = paused).
 * Forward motion stops (or wraps, when loop is on) at the range end;
 * reverse motion stops (or wraps) at the range start.
 */
export function advancePlayhead(
  currentUs: number,
  dtUs: number,
  rate: number,
  bounds: TransportBounds,
): AdvanceResult {
  if (rate === 0 || dtUs <= 0) {
    return { playheadUs: currentUs, stopped: false, wrapped: false };
  }
  const start = rangeStart(bounds);
  const end = rangeEnd(bounds);
  if (end <= start) {
    return { playheadUs: start, stopped: true, wrapped: false };
  }
  const next = currentUs + Math.round(dtUs * rate);
  if (rate > 0) {
    if (next < end) return { playheadUs: next, stopped: false, wrapped: false };
    if (!bounds.loop) return { playheadUs: end, stopped: true, wrapped: false };
    // Wrap, carrying the overshoot so the loop is seamless.
    const span = end - start;
    const wrappedUs = start + ((next - start) % span);
    return { playheadUs: wrappedUs, stopped: false, wrapped: true };
  }
  if (next > start) return { playheadUs: next, stopped: false, wrapped: false };
  if (!bounds.loop) return { playheadUs: start, stopped: true, wrapped: false };
  const span = end - start;
  const wrappedUs = end - ((start - next) % span);
  return { playheadUs: wrappedUs, stopped: false, wrapped: true };
}

/** Shuttle rates, in order. J steps down (reverse), L steps up. */
export const SHUTTLE_RATES = [-4, -2, -1, 0, 1, 2, 4] as const;

/**
 * Next shuttle rate after pressing J (reverse) or L (forward).
 * From stopped/forward, J goes to -1x, then -2x, then -4x, then back
 * to -1x. L mirrors: 1x, 2x, 4x, then back to 1x. K always stops.
 */
export function nextShuttleRate(current: number, key: "j" | "l" | "k"): number {
  if (key === "k") return 0;
  if (key === "j") {
    if (current >= 0) return -1;
    if (current === -1) return -2;
    if (current === -2) return -4;
    return -1;
  }
  if (current <= 0) return 1;
  if (current === 1) return 2;
  if (current === 2) return 4;
  return 1;
}
