/**
 * Dropped-frame counting (Step 8, web-only).
 *
 * Pure logic, so it is unit-testable without a browser. Two counters
 * are kept apart because they mean different things:
 *
 * - **Gap drops**: the presented frame index jumps by more than one
 *   (the compositor did not run at the project frame rate — e.g. the
 *   rAF cadence in a headless/software-rendered browser).
 * - **Stale presents**: a visible video element was still seeking
 *   when its frame was due, so the compositor showed the previous
 *   frame instead (the decoder is behind the clock).
 *
 * Frame index = floor(timeUs * fps / 1_000_000), integer math only.
 */

export function frameIndexAt(timeUs: number, fps: number): number {
  return Math.floor((timeUs * fps) / 1_000_000);
}

/** Frames skipped between two presented frame indices. */
export function droppedBetween(previousIndex: number, nextIndex: number): number {
  if (nextIndex <= previousIndex) return 0;
  return nextIndex - previousIndex - 1;
}

/**
 * Stateful counter the engine keeps across a playback run. `observe`
 * returns how many frames were dropped since the previous presented
 * frame; `observeStale` counts one stale present. The two totals
 * stay separate — a stale present is not a dropped frame.
 */
export class DropCounter {
  private lastIndex: number | null = null;
  private total = 0;
  private staleTotal = 0;

  /** Observe a newly presented frame index; returns new gap drops. */
  observe(frameIndex: number): number {
    let drops = 0;
    if (this.lastIndex !== null) {
      drops = droppedBetween(this.lastIndex, frameIndex);
    }
    this.lastIndex = frameIndex;
    this.total += drops;
    return drops;
  }

  /** One stale present: the frame reused previous video data. */
  observeStale(): number {
    this.staleTotal += 1;
    return 1;
  }

  getTotal(): number {
    return this.total;
  }

  getStaleTotal(): number {
    return this.staleTotal;
  }

  reset(): void {
    this.lastIndex = null;
    this.total = 0;
    this.staleTotal = 0;
  }
}
