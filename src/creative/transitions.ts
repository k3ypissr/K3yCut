/**
 * Transitions (Step 10, web-only).
 *
 * A transition is stored on the project (`Transition` in
 * `src/project/types.ts`) between two adjacent clips on one track.
 * The window is centred on the left clip's end:
 * [end − duration/2, end + duration/2]; during it the compositor
 * draws both clips, the incoming one with the transition applied.
 *
 * The registry is honest about what the Canvas 2D compositor can
 * do: Dissolve, Wipe, Slide, Flash and Zoom Blur are implemented
 * (Zoom Blur as scale + canvas blur on the incoming clip); Glitch
 * needs per-slice displacement and is disabled with its reason —
 * never faked.
 */

import { clipEndUs } from "../project/types";
import type { Clip, Transition } from "../project/types";

export interface TransitionTypeDef {
  id: string;
  label: string;
  /** False when the compositor cannot do this transition yet. */
  implemented: boolean;
  /** Why it is disabled (only when implemented is false). */
  disabledReason?: string;
}

export const TRANSITION_TYPES: TransitionTypeDef[] = [
  { id: "dissolve", label: "Dissolve", implemented: true },
  { id: "wipe", label: "Wipe", implemented: true },
  { id: "slide", label: "Slide", implemented: true },
  { id: "flash", label: "Flash", implemented: true },
  { id: "zoom-blur", label: "Zoom Blur", implemented: true },
  {
    id: "glitch",
    label: "Glitch",
    implemented: false,
    disabledReason:
      "Not implemented — needs per-slice displacement of the incoming frame, which the Canvas 2D compositor cannot do faithfully. Planned with the WebGL2 compositor.",
  },
];

export function transitionTypeById(id: string): TransitionTypeDef | null {
  return TRANSITION_TYPES.find((t) => t.id === id) ?? null;
}

/** Window [startUs, endUs) of a transition, centred on the left clip's end. */
export function transitionWindowUs(
  transition: Transition,
  leftClip: Clip,
): { startUs: number; endUs: number } {
  const boundary = clipEndUs(leftClip);
  const half = Math.floor(transition.durationUs / 2);
  return { startUs: boundary - half, endUs: boundary + half };
}

/**
 * Progress of a transition at `timeUs` (0..1), or null when the time
 * is outside the window. Progress 0 is the start (outgoing clip
 * fully visible), 1 is the end (incoming clip fully visible).
 */
export function transitionProgressAt(
  transition: Transition,
  leftClip: Clip,
  timeUs: number,
): number | null {
  const window = transitionWindowUs(transition, leftClip);
  if (timeUs < window.startUs || timeUs >= window.endUs) return null;
  const span = window.endUs - window.startUs;
  if (span <= 0) return null;
  return (timeUs - window.startUs) / span;
}

/**
 * White-flash alpha for an active Flash transition (0 when no Flash
 * transition is active at this time): peaks at the midpoint and
 * falls to 0 at both ends.
 */
export function flashAlphaAt(
  transition: Transition,
  leftClip: Clip,
  timeUs: number,
): number {
  if (transition.shaderId !== "flash") return 0;
  const progress = transitionProgressAt(transition, leftClip, timeUs);
  if (progress === null) return 0;
  return (1 - Math.abs(2 * progress - 1)) * 0.85;
}
