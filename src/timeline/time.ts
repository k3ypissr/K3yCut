/**
 * Timeline time math (Step 3).
 *
 * Spec rule 1: time is INTEGER microseconds — never float seconds.
 * Every value here is a whole number of microseconds (`number` in TS,
 * the i64 equivalent). Frames are derived from the project frame rate
 * (30 fps in Step 3; the rate lives in one place so Step 4 can wire it
 * to the project model).
 */

export const FPS = 30;

/** Microseconds in one second. */
export const US_PER_SECOND = 1_000_000;

/** Microseconds per frame at the project frame rate, rounded — an
 * approximation only. Exact frame math uses rational arithmetic
 * (us * FPS / 1_000_000) in usToFrames/framesToUs below, because
 * 1_000_000 / 30 is not an integer and flooring it drifts ~1 frame
 * every 33 s. */
export const US_PER_FRAME = Math.round(US_PER_SECOND / FPS); // 33_333

/** Pixels per second at 100% zoom — matches the Step 2 mock width
 * (60 s of timeline = 960 px). */
export const PX_PER_SECOND_AT_100 = 16;

export const MIN_ZOOM_PCT = 25;
export const MAX_ZOOM_PCT = 400;

/** Whole seconds → integer microseconds. */
export function secondsToUs(seconds: number): number {
  return Math.round(seconds * US_PER_SECOND);
}

/** Integer microseconds → whole frames (floor), exact rational math. */
export function usToFrames(us: number): number {
  return Math.floor((us * FPS) / US_PER_SECOND);
}

/** Whole frames → integer microseconds. Uses Math.ceil so frame N
 * starts at or after its exact boundary (frame 1 starts at
 * 33,333.33 µs, i.e. 33,334 µs) — with Math.round, framesToUs(1)
 * would return 33,333 µs, which is still inside frame 0. */
export function framesToUs(frames: number): number {
  return Math.ceil((frames * US_PER_SECOND) / FPS);
}

/**
 * Snap a time to the nearest frame boundary (fix round 10 — the
 * playhead scrub and the razor preview/cut both land on exact
 * frames, never between them). Ties round to the later frame,
 * matching Math.round on the frame count.
 */
export function snapToFrameUs(us: number): number {
  if (us <= 0) return 0;
  return framesToUs(Math.round((us * FPS) / US_PER_SECOND));
}

/** Pixels per second for a zoom percentage. */
export function pxPerSecond(zoomPct: number): number {
  return (PX_PER_SECOND_AT_100 * zoomPct) / 100;
}

/** Pixels per microsecond for a zoom percentage. */
export function pxPerUs(zoomPct: number): number {
  return pxPerSecond(zoomPct) / US_PER_SECOND;
}

/** Integer microseconds → pixels at a zoom (rounded, for drawing). */
export function usToPx(us: number, zoomPct: number): number {
  return Math.round((us * pxPerSecond(zoomPct)) / US_PER_SECOND);
}

/** Pixels → integer microseconds at a zoom (rounded). */
export function pxToUs(px: number, zoomPct: number): number {
  return Math.round((px * US_PER_SECOND) / pxPerSecond(zoomPct));
}

export function clampZoom(zoomPct: number): number {
  return Math.min(MAX_ZOOM_PCT, Math.max(MIN_ZOOM_PCT, Math.round(zoomPct)));
}

/**
 * Format integer microseconds as a timecode `HH:MM:SS:FF`
 * (JetBrains Mono in the UI). Frames are floored, never rounded up.
 */
export function formatTimecode(us: number, fps: number = FPS): string {
  const clamped = Math.max(0, Math.floor(us));
  const totalFrames = Math.floor((clamped * fps) / US_PER_SECOND);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}

/**
 * Pick a ruler tick interval (in microseconds) so ticks are at least
 * ~64 px apart at the current zoom. Intervals are whole seconds so
 * labels stay on round timecodes.
 */
export function chooseTickIntervalUs(zoomPct: number): number {
  const pxPerSec = pxPerSecond(zoomPct);
  const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const seconds of candidates) {
    if (seconds * pxPerSec >= 64) return seconds * US_PER_SECOND;
  }
  return 300 * US_PER_SECOND;
}
