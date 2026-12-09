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
  /** One-line description shown in the Transitions tab. */
  description: string;
  /** False when the compositor cannot do this transition yet. */
  implemented: boolean;
  /** Why it is disabled (only when implemented is false). */
  disabledReason?: string;
}

export const TRANSITION_TYPES: TransitionTypeDef[] = [
  { id: "dissolve", label: "Dissolve", description: "Crossfade — one clip melts into the next", implemented: true },
  { id: "wipe", label: "Wipe", description: "The next clip sweeps in from the left", implemented: true },
  { id: "slide", label: "Slide", description: "The next clip slides in from the right", implemented: true },
  { id: "flash", label: "Flash", description: "A white flash at the cut", implemented: true },
  { id: "zoom-blur", label: "Zoom Blur", description: "Zooms in with a blur that settles sharp", implemented: true },
  // Fix round 3: four more, all rendered with the existing
  // Canvas 2D primitives (translate / scale / alpha / clip-path /
  // full-frame overlay) — no new engine needed.
  { id: "push", label: "Push", description: "The next clip pushes the old one off screen", implemented: true },
  { id: "cross-zoom", label: "Cross Zoom", description: "Zooms and crossfades at the same time", implemented: true },
  { id: "iris", label: "Iris", description: "Opens like a camera iris onto the next clip", implemented: true },
  { id: "fade-black", label: "Fade to Black", description: "Dips to black, then back up on the next clip", implemented: true },
  {
    id: "glitch",
    label: "Glitch",
    description: "Digital glitch slices",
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

/**
 * Fix round 3: black-dip alpha for an active Fade to Black
 * transition — same triangle shape as the flash (0 at both ends,
 * 1 at the midpoint, where the frame is fully black).
 */
export function dipToBlackAlphaAt(
  transition: Transition,
  leftClip: Clip,
  timeUs: number,
): number {
  if (transition.shaderId !== "fade-black") return 0;
  const progress = transitionProgressAt(transition, leftClip, timeUs);
  if (progress === null) return 0;
  return 1 - Math.abs(2 * progress - 1);
}
