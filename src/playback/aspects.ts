/**
 * Output aspect ratios (Step 8, web-only).
 *
 * The TitleBar dropdown picks the Program monitor's output aspect.
 * The component sizes the monitor canvas to that aspect
 * (`canvasSizeForAspect`); the compositor then fits the 16:9 project
 * frame inside it and fills the letterbox bands with a blurred copy
 * of the frame (default) or a solid colour.
 */

export interface AspectDef {
  id: string;
  width: number;
  height: number;
}

export const ASPECTS: AspectDef[] = [
  { id: "16:9", width: 16, height: 9 },
  { id: "9:16", width: 9, height: 16 },
  { id: "1:1", width: 1, height: 1 },
  { id: "4:5", width: 4, height: 5 },
  { id: "21:9", width: 21, height: 9 },
];

export const DEFAULT_ASPECT_ID = "16:9";

export function aspectById(id: string): AspectDef {
  return ASPECTS.find((a) => a.id === id) ?? ASPECTS[0] ?? { id: "16:9", width: 16, height: 9 };
}

export type FillMode = "blur" | "color";

/** A rectangle in canvas pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Backing-store size for the monitor canvas at an output aspect.
 * The long edge is `longEdgePx` (playback quality); the other edge
 * follows the aspect.
 */
export function canvasSizeForAspect(aspect: AspectDef, longEdgePx: number): { width: number; height: number } {
  if (aspect.width >= aspect.height) {
    return { width: longEdgePx, height: Math.round((longEdgePx * aspect.height) / aspect.width) };
  }
  return { width: Math.round((longEdgePx * aspect.width) / aspect.height), height: longEdgePx };
}

/**
 * Fit rect: a frame of `frameAspect` scaled to fit (contain) inside
 * the canvas, centred. The leftover bands are the fill area.
 */
export function fitRect(
  canvasWidth: number,
  canvasHeight: number,
  frameAspect: AspectDef,
): Rect {
  const canvasAspect = canvasWidth / canvasHeight;
  const frameAspectRatio = frameAspect.width / frameAspect.height;
  if (frameAspectRatio >= canvasAspect) {
    const height = canvasWidth / frameAspectRatio;
    return { x: 0, y: (canvasHeight - height) / 2, width: canvasWidth, height };
  }
  const width = canvasHeight * frameAspectRatio;
  return { x: (canvasWidth - width) / 2, y: 0, width, height: canvasHeight };
}

/**
 * Cover rect: a frame of `frameAspect` scaled to cover the whole
 * canvas (cropped). Used for the blurred fill behind the fitted
 * frame.
 */
export function coverRect(
  canvasWidth: number,
  canvasHeight: number,
  frameAspect: AspectDef,
): Rect {
  const canvasAspect = canvasWidth / canvasHeight;
  const frameAspectRatio = frameAspect.width / frameAspect.height;
  if (frameAspectRatio >= canvasAspect) {
    const width = canvasHeight * frameAspectRatio;
    return { x: (canvasWidth - width) / 2, y: 0, width, height: canvasHeight };
  }
  const height = canvasWidth / frameAspectRatio;
  return { x: 0, y: (canvasHeight - height) / 2, width: canvasWidth, height };
}
