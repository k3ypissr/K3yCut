/**
 * Canvas compositor (Step 8, web-only).
 *
 * Draws a frame evaluation plan (`src/playback/plan.ts`) onto the
 * Program monitor canvas. Web adaptation of the spec's WebGL2
 * compositor: Canvas 2D `globalCompositeOperation` covers the six
 * blend modes in the model, and `ctx.filter = blur()` provides the
 * blurred aspect fill.
 *
 * Pipeline per frame:
 * 1. Composite every visible layer (bottom-to-top) onto an offscreen
 *    canvas at project resolution, applying each clip's transform
 *    (position / scale / rotation about its anchor), opacity and
 *    blend mode. The bottom layer always uses `source-over` — a
 *    blend mode only has meaning against a layer beneath it.
 * 2. Draw the offscreen frame onto the monitor canvas, fitted into
 *    the output aspect; the letterbox bands get a blurred copy of
 *    the frame (`blur` fill) or a solid colour (`color` fill).
 * 3. When a clip is selected, draw its transform gizmo (outline +
 *    corner handles) so it can be dragged — gizmo drags dispatch
 *    undoable `SetClipProperty` commands (see ProgramMonitor).
 *
 * Transform semantics (matches the Inspector): position x/y is in
 * canvas pixels relative to the canvas centre; anchor x/y is in
 * canvas pixels from the top-left (default = canvas centre), and
 * rotation/scale pivot around the anchor.
 */

import { coverRect, fitRect } from "./aspects";
import type { AspectDef, FillMode, Rect } from "./aspects";
import { drawMockFrame } from "./mockFrame";
import type { FrameLayer, FramePlan } from "./plan";
import type { BlendMode } from "../project/types";
import {
  BG_REMOVE_SHADER_ID,
  LUT_SHADER_ID,
  VIGNETTE_SHADER_ID,
  adjustmentFilterString,
  adjustmentFromEffects,
  lutIntensityOfEffect,
} from "../creative/effects";
import { getBgMask, BG_SEGMENT_SIZE, noteMaskApplied, requestBgMask } from "../ai/background";
import { applyLutToImageData, parseCube } from "../creative/lut";
import type { ParsedLut } from "../creative/lut";
import { textAnimationState } from "../creative/textPresets";

/** Map a model blend mode to a canvas composite operation. */
export function blendModeToComposite(blend: BlendMode): GlobalCompositeOperation {
  switch (blend) {
    case "Normal":
      return "source-over";
    case "Multiply":
      return "multiply";
    case "Screen":
      return "screen";
    case "Overlay":
      return "overlay";
    case "Darken":
      return "darken";
    case "Lighten":
      return "lighten";
  }
}

/** What the engine resolved a layer's pixels to. */
export type LayerSource =
  | {
      kind: "image";
      source: CanvasImageSource;
      width: number;
      height: number;
    }
  | { kind: "mock" }
  | { kind: "text" }
  | { kind: "waiting"; label: string };

export type SourceResolver = (layer: FrameLayer) => LayerSource;

export interface CompositorOptions {
  fillMode: FillMode;
  /** Project canvas size (the frame is composited at this size). */
  projectWidth: number;
  projectHeight: number;
  projectFps: number;
  /** Playback quality: long edge of the offscreen canvas. */
  qualityPx?: number;
  /** Test seam: defaults to document.createElement("canvas"). */
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
}

export interface CompositedFrameInfo {
  /** Where the fitted project frame sits on the monitor canvas. */
  frameRect: Rect;
  /** Screen rect of the topmost layer (gizmo target), if any. */
  topLayerRect: Rect | null;
  topLayer: FrameLayer | null;
}

function defaultCreateCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

type CanvasFactory = (width: number, height: number) => HTMLCanvasElement;

/**
 * Reused offscreen canvases, keyed by factory (the default factory in
 * the app; a fresh factory per test in Vitest, so tests never share
 * a canvas). Allocating a canvas per frame would churn the GC at
 * 30 fps; the cached canvases are resized only when the size changes.
 */
const canvasCache = new WeakMap<CanvasFactory, Map<string, HTMLCanvasElement>>();

function cachedCanvas(
  factory: CanvasFactory,
  key: string,
  width: number,
  height: number,
): HTMLCanvasElement {
  let byKey = canvasCache.get(factory);
  if (byKey === undefined) {
    byKey = new Map<string, HTMLCanvasElement>();
    canvasCache.set(factory, byKey);
  }
  const existing = byKey.get(key);
  if (existing !== undefined && existing.width === width && existing.height === height) {
    return existing;
  }
  const canvas = factory(width, height);
  byKey.set(key, canvas);
  return canvas;
}

/**
 * Size of a layer's source fitted inside the project canvas
 * (contain), before the clip transform is applied.
 */
export function fittedLayerSize(
  sourceWidth: number,
  sourceHeight: number,
  projectWidth: number,
  projectHeight: number,
): { width: number; height: number } {
  const scale = Math.min(projectWidth / sourceWidth, projectHeight / sourceHeight);
  return { width: sourceWidth * scale, height: sourceHeight * scale };
}

/**
 * Axis-aligned bounding box of a layer's transformed quad, in
 * monitor-canvas pixels. Used for the gizmo and its hit test.
 */
export function layerScreenRect(
  layer: FrameLayer,
  sourceWidth: number,
  sourceHeight: number,
  projectWidth: number,
  projectHeight: number,
  frameRect: Rect,
): Rect {
  const { width, height } = fittedLayerSize(sourceWidth, sourceHeight, projectWidth, projectHeight);
  const t = layer.transform;
  const scale = t.scale / 100;
  const rotation = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rotation) * scale;
  const sin = Math.sin(rotation) * scale;
  // Quad corners in project-canvas pixels, relative to the anchor.
  const anchorX = t.anchorX - projectWidth / 2;
  const anchorY = t.anchorY - projectHeight / 2;
  const corners = [
    [-width / 2 - anchorX, -height / 2 - anchorY],
    [width / 2 - anchorX, -height / 2 - anchorY],
    [width / 2 - anchorX, height / 2 - anchorY],
    [-width / 2 - anchorX, height / 2 - anchorY],
  ];
  const centreX = projectWidth / 2 + t.x;
  const centreY = projectHeight / 2 + t.y;
  const scaleToScreenX = frameRect.width / projectWidth;
  const scaleToScreenY = frameRect.height / projectHeight;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [cx, cy] of corners) {
    const px = centreX + cx * cos - cy * sin;
    const py = centreY + cx * sin + cy * cos;
    const sx = frameRect.x + px * scaleToScreenX;
    const sy = frameRect.y + py * scaleToScreenY;
    minX = Math.min(minX, sx);
    minY = Math.min(minY, sy);
    maxX = Math.max(maxX, sx);
    maxY = Math.max(maxY, sy);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Draw one layer onto the offscreen (project-space) context. */
function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  source: LayerSource,
  projectWidth: number,
  projectHeight: number,
  isBottom: boolean,
  pixelScale: number,
  createCanvas: CanvasFactory,
  projectFps: number,
): void {
  const t = layer.transform;
  let sourceWidth = projectWidth;
  let sourceHeight = projectHeight;
  if (source.kind === "image") {
    sourceWidth = source.width;
    sourceHeight = source.height;
  }
  const { width, height } = fittedLayerSize(sourceWidth, sourceHeight, projectWidth, projectHeight);
  const anchorX = t.anchorX - projectWidth / 2;
  const anchorY = t.anchorY - projectHeight / 2;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, layer.opacity / 100));
  ctx.globalCompositeOperation = isBottom
    ? "source-over"
    : blendModeToComposite(layer.blendMode);
  ctx.translate(projectWidth / 2 + t.x, projectHeight / 2 + t.y);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scale / 100, t.scale / 100);
  ctx.translate(-anchorX, -anchorY);
  applyTransition(ctx, layer, width, height);
  applyLayerFilter(ctx, layer);
  if (source.kind === "image") {
    const lut = lutForLayer(layer);
    const hasBgRemove =
      layer.effects.some((e) => e.shaderId === BG_REMOVE_SHADER_ID) &&
      layer.assetId !== null;
    if (hasBgRemove) {
      // Step 11 (experimental): background removal — the frame with
      // the ONNX person mask applied when one is cached for this
      // source frame, the plain frame while it computes. A LUT on
      // the same clip applies on top of the masked frame; the LUT
      // cache key carries the mask state so a late mask invalidates
      // the stale LUT pass.
      const bgCanvas = bgRemovedCanvas(
        layer,
        source,
        width,
        height,
        pixelScale,
        createCanvas,
      );
      const maskSuffix =
        getBgMask(layer.assetId ?? layer.clipId, bgFrameIndex(layer)) === undefined
          ? "nomask"
          : "mask";
      if (lut !== null) {
        const processed = lutProcessedCanvas(
          layer,
          { kind: "image", source: bgCanvas, width: source.width, height: source.height },
          width,
          height,
          pixelScale,
          createCanvas,
          projectFps,
          lut,
          maskSuffix,
        );
        ctx.drawImage(processed, -width / 2, -height / 2, width, height);
      } else {
        ctx.drawImage(bgCanvas, -width / 2, -height / 2, width, height);
      }
    } else if (lut !== null) {
      const processed = lutProcessedCanvas(
        layer,
        source,
        width,
        height,
        pixelScale,
        createCanvas,
        projectFps,
        lut,
      );
      ctx.drawImage(processed, -width / 2, -height / 2, width, height);
    } else {
      ctx.drawImage(source.source, -width / 2, -height / 2, width, height);
    }
  } else {
    // "waiting" (a real asset whose element is not ready yet), or a
    // "mock" layer routed here by mistake — a dark placeholder either
    // way; the mock path is drawn by drawMockLayer instead.
    ctx.fillStyle = "#14161C";
    ctx.fillRect(-width / 2, -height / 2, width, height);
    ctx.fillStyle = "rgba(232,234,240,0.8)";
    ctx.font = `${Math.max(14, Math.round(height * 0.05))}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      source.kind === "waiting" ? `${source.label} — loading…` : layer.clipName,
      0,
      0,
    );
  }
  // Fix round 3: vignette sits on top of the layer's own pixels.
  applyVignette(ctx, layer, width, height);
  ctx.restore();
}

export function drawCompositedFrame(
  ctx: CanvasRenderingContext2D,
  plan: FramePlan,
  resolveSource: SourceResolver,
  options: CompositorOptions,
): CompositedFrameInfo {
  const canvasWidth = ctx.canvas.width;
  const canvasHeight = ctx.canvas.height;
  // The canvas is sized to the output aspect by the component; the
  // project frame (projectWidth × projectHeight) is fitted inside it.
  const frameAspect: AspectDef = {
    id: "project",
    width: options.projectWidth,
    height: options.projectHeight,
  };
  const frameRect = fitRect(canvasWidth, canvasHeight, frameAspect);
  const qualityPx = options.qualityPx ?? 960;
  const offscreenScale = Math.min(1, qualityPx / Math.max(options.projectWidth, options.projectHeight));
  const offWidth = Math.max(2, Math.round(options.projectWidth * offscreenScale));
  const offHeight = Math.max(2, Math.round(options.projectHeight * offscreenScale));
  const createCanvas = options.createCanvas ?? defaultCreateCanvas;
  const offscreen = cachedCanvas(createCanvas, "offscreen", offWidth, offHeight);
  const offCtx = offscreen.getContext("2d");
  if (offCtx === null) {
    throw new Error("Compositor: offscreen canvas has no 2D context");
  }
  // The offscreen canvas is smaller than the project canvas when a
  // quality below Full is picked — draw in offscreen space.
  const ow = offWidth;
  const oh = offHeight;
  const scaleX = ow / options.projectWidth;
  const scaleY = oh / options.projectHeight;
  offCtx.clearRect(0, 0, ow, oh);
  offCtx.save();
  offCtx.scale(scaleX, scaleY);
  plan.layers.forEach((layer, index) => {
    const source = resolveSource(layer);
    if (source.kind === "text" && layer.text !== undefined) {
      drawTextLayer(offCtx, layer, options, index === 0);
    } else if (source.kind === "mock") {
      // Mock frames are drawn centred on the transformed origin, so
      // draw them with an explicit centred translation instead of
      // drawLayer's origin-based call.
      drawMockLayer(offCtx, layer, options, index === 0, offscreenScale, createCanvas);
    } else {
      drawLayer(
        offCtx,
        layer,
        source,
        options.projectWidth,
        options.projectHeight,
        index === 0,
        offscreenScale,
        createCanvas,
        options.projectFps,
      );
    }
  });
  offCtx.restore();

  // Step 10: Flash transition — a white overlay over the composited
  // frame, peaking at the transition midpoint.
  if (plan.flashAlpha > 0) {
    offCtx.save();
    offCtx.fillStyle = `rgba(255,255,255,${plan.flashAlpha})`;
    offCtx.fillRect(0, 0, ow, oh);
    offCtx.restore();
  }

  // Fix round 3: Fade to Black — a black overlay over the composited
  // frame, full black at the transition midpoint.
  const dipAlpha = plan.dipAlpha ?? 0;
  if (dipAlpha > 0) {
    offCtx.save();
    offCtx.fillStyle = `rgba(0,0,0,${dipAlpha})`;
    offCtx.fillRect(0, 0, ow, oh);
    offCtx.restore();
  }

  // --- Monitor canvas: fill, then the fitted frame. ---
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  if (options.fillMode === "blur" && plan.layers.length > 0) {
    const cover = coverRect(canvasWidth, canvasHeight, frameAspect);
    // Blur at low resolution: downscale the frame, then blur the
    // small copy while upscaling it — far cheaper than blurring the
    // full-size frame every frame in software raster, same visible
    // result (the fill is out of focus by design).
    const blurWidth = 240;
    const blurHeight = Math.max(2, Math.round((blurWidth * canvasHeight) / canvasWidth));
    const blurCanvas = cachedCanvas(createCanvas, "blur", blurWidth, blurHeight);
    const blurCtx = blurCanvas.getContext("2d");
    if (blurCtx !== null) {
      blurCtx.drawImage(offscreen, 0, 0, blurWidth, blurHeight);
      ctx.save();
      try {
        ctx.filter = "blur(24px)";
      } catch {
        // Older canvas implementations ignore filter; the solid fill
        // below the blur is still black, so the frame stays readable.
      }
      ctx.drawImage(blurCanvas, cover.x, cover.y, cover.width, cover.height);
      ctx.restore();
    }
  } else if (plan.layers.length > 0) {
    ctx.fillStyle = "#0B0C10";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }
  ctx.drawImage(offscreen, frameRect.x, frameRect.y, frameRect.width, frameRect.height);
  ctx.restore();

  let topLayerRect: Rect | null = null;
  let topLayer: FrameLayer | null = null;
  const top = plan.layers[plan.layers.length - 1];
  if (top !== undefined) {
    const source = resolveSource(top);
    const sw = source.kind === "image" ? source.width : options.projectWidth;
    const sh = source.kind === "image" ? source.height : options.projectHeight;
    topLayerRect = layerScreenRect(top, sw, sh, options.projectWidth, options.projectHeight, frameRect);
    topLayer = top;
  }

  if (plan.layers.length === 0) {
    ctx.fillStyle = "rgba(232,234,240,0.55)";
    ctx.font = "14px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("No clip at playhead", canvasWidth / 2, canvasHeight / 2 - 10);
    ctx.fillStyle = "rgba(154,160,176,0.8)";
    ctx.font = "12px Inter, sans-serif";
    ctx.fillText("Scrub the timeline or press Space to play", canvasWidth / 2, canvasHeight / 2 + 12);
  }

  return { frameRect, topLayerRect, topLayer };
}

/**
 * Mock-frame layer drawn centred on the transformed origin.
 * drawMockFrame renders at (0,0) in the current transform, so this
 * wrapper translates by half the fitted size first.
 */
function drawMockLayer(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  options: CompositorOptions,
  isBottom: boolean,
  pixelScale: number,
  createCanvas: CanvasFactory,
): void {
  const t = layer.transform;
  const { width, height } = fittedLayerSize(
    options.projectWidth,
    options.projectHeight,
    options.projectWidth,
    options.projectHeight,
  );
  const anchorX = t.anchorX - options.projectWidth / 2;
  const anchorY = t.anchorY - options.projectHeight / 2;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, layer.opacity / 100));
  ctx.globalCompositeOperation = isBottom
    ? "source-over"
    : blendModeToComposite(layer.blendMode);
  ctx.translate(options.projectWidth / 2 + t.x, options.projectHeight / 2 + t.y);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scale / 100, t.scale / 100);
  ctx.translate(-anchorX, -anchorY);
  ctx.translate(-width / 2, -height / 2);
  applyTransition(ctx, layer, width, height);
  applyLayerFilter(ctx, layer);
  const lut = lutForLayer(layer);
  if (lut !== null) {
    // LUT on a mock frame: render the frame into a temp canvas at
    // the drawn size, run the LUT over its pixels, then draw it.
    const processed = lutProcessedCanvas(
      layer,
      { kind: "mock" },
      width,
      height,
      pixelScale,
      createCanvas,
      options.projectFps,
      lut,
    );
    ctx.drawImage(processed, 0, 0, width, height);
  } else {
    drawMockFrame(ctx, {
      width,
      height,
      seed: layer.seed,
      name: layer.clipName,
      sourceTimeUs: layer.sourceTimeUs,
      fps: options.projectFps,
    });
  }
  // Fix round 3: vignette sits on top of the mock frame too.
  applyVignette(ctx, layer, width, height);
  ctx.restore();
}

/**
 * Step 10: text layer. Drawn in project space, centred on the
 * layer origin: background pill, stroke, shadow, fill — with the
 * animation preset's draw state applied.
 */
function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  options: CompositorOptions,
  isBottom: boolean,
): void {
  const style = layer.text;
  if (style === undefined) return;
  const t = layer.transform;
  const anim = textAnimationState(
    style.animationPresetId,
    style.text,
    layer.localTimeUs,
    layer.clipDurationUs,
  );
  const anchorX = t.anchorX - options.projectWidth / 2;
  const anchorY = t.anchorY - options.projectHeight / 2;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, layer.opacity / 100)) * anim.opacity;
  ctx.globalCompositeOperation = isBottom
    ? "source-over"
    : blendModeToComposite(layer.blendMode);
  ctx.translate(options.projectWidth / 2 + t.x, options.projectHeight / 2 + t.y);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scale / 100, t.scale / 100);
  ctx.translate(-anchorX, -anchorY);
  applyTransition(ctx, layer, options.projectWidth, options.projectHeight);
  ctx.translate(anim.offsetX, anim.offsetY);
  ctx.scale(anim.scale, anim.scale);
  ctx.font = `${style.fontSize}px ${style.fontFamily}`;
  ctx.textAlign = style.align;
  ctx.textBaseline = "middle";
  const textWidth = ctx.measureText(anim.visibleText).width;
  const alignX =
    style.align === "left"
      ? -options.projectWidth / 2 + style.backgroundPadding
      : style.align === "right"
        ? options.projectWidth / 2 - style.backgroundPadding
        : 0;
  if (style.backgroundColor !== null) {
    const pad = style.backgroundPadding;
    const pillWidth = textWidth + pad * 2;
    const pillHeight = style.fontSize + pad * 2;
    const pillX =
      style.align === "left"
        ? alignX - pad
        : style.align === "right"
          ? alignX - textWidth - pad
          : -pillWidth / 2;
    ctx.fillStyle = style.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(pillX, -pillHeight / 2, pillWidth, pillHeight, pillHeight / 2);
    ctx.fill();
  }
  if (style.shadowColor !== null) {
    ctx.shadowColor = style.shadowColor;
    ctx.shadowBlur = style.shadowBlur;
    ctx.shadowOffsetX = style.shadowOffsetX;
    ctx.shadowOffsetY = style.shadowOffsetY;
  }
  if (style.strokeColor !== null && style.strokeWidth > 0) {
    ctx.lineWidth = style.strokeWidth;
    ctx.lineJoin = "round";
    ctx.strokeStyle = style.strokeColor;
    ctx.strokeText(anim.visibleText, alignX, 0);
  }
  ctx.fillStyle = style.color;
  ctx.fillText(anim.visibleText, alignX, 0);
  ctx.restore();
}

// ---- Step 10: transitions, adjustments, LUTs ----------------------------

/**
 * Per-layer transition effect, applied inside the layer's transform
 * (local coordinates, origin at the layer centre). Dissolve scales
 * alpha; Wipe clips the incoming layer to a growing left-to-right
 * rect; Slide translates the incoming layer in from the right;
 * Zoom Blur scales the incoming layer up and blurs it, settling
 * to 1:1 sharp. Flash is a full-frame overlay (plan.flashAlpha),
 * Fade to Black a black one (plan.dipAlpha), not per-layer effects.
 * Fix round 3: Push moves both layers (outgoing slides out left,
 * incoming slides in from the right); Cross Zoom scales the
 * incoming layer down to 1:1 while crossfading; Iris clips the
 * incoming layer to a growing circle.
 */
function applyTransition(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  width: number,
  height: number,
): void {
  const tr = layer.transition;
  if (tr === undefined) return;
  const p = tr.progress;
  switch (tr.typeId) {
    case "dissolve":
      ctx.globalAlpha *= tr.role === "incoming" ? p : 1 - p;
      break;
    case "wipe":
      if (tr.role === "incoming") {
        ctx.beginPath();
        ctx.rect(-width / 2, -height / 2, Math.max(0, width * p), height);
        ctx.clip();
      }
      break;
    case "slide":
      if (tr.role === "incoming") {
        ctx.translate((1 - p) * width, 0);
      }
      break;
    case "zoom-blur":
      if (tr.role === "incoming") {
        const scale = 1 + 0.25 * (1 - p);
        ctx.scale(scale, scale);
      }
      break;
    case "push":
      if (tr.role === "incoming") {
        ctx.translate((1 - p) * width, 0);
      } else {
        ctx.translate(-p * width, 0);
      }
      break;
    case "cross-zoom":
      if (tr.role === "incoming") {
        ctx.globalAlpha *= p;
        const scale = 1 + 0.25 * (1 - p);
        ctx.scale(scale, scale);
      }
      break;
    case "iris":
      if (tr.role === "incoming") {
        const radius = Math.max(0, p) * Math.max(width, height) * 0.75;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.clip();
      }
      break;
    default:
      break;
  }
}

/**
 * Fix round 3: vignette overlay for a layer — a radial gradient,
 * transparent in the middle and dark at the corners, drawn over
 * the layer's own rect (inside its transform, so it tracks scale /
 * rotation). The layer filter is reset first so the gradient
 * itself is not blurred or colour-shifted by the clip's own
 * adjustments.
 */
function applyVignette(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  width: number,
  height: number,
): void {
  const effect = layer.effects.find((e) => e.shaderId === VIGNETTE_SHADER_ID);
  if (effect === undefined) return;
  const strength = effect.params.strength;
  if (typeof strength !== "number" || strength <= 0) return;
  const alpha = (Math.min(100, strength) / 100) * 0.75;
  const radius = Math.max(width, height) * 0.75;
  const gradient = ctx.createRadialGradient(
    0,
    0,
    Math.min(width, height) * 0.35,
    0,
    0,
    radius,
  );
  gradient.addColorStop(0, "rgba(0,0,0,0)");
  gradient.addColorStop(1, `rgba(0,0,0,${alpha.toFixed(3)})`);
  try {
    ctx.filter = "";
  } catch {
    // Older canvas implementations ignore filter; the gradient is
    // still drawn, just possibly filtered — harmless.
  }
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = gradient;
  ctx.fillRect(-width / 2, -height / 2, width, height);
  ctx.restore();
}

/**
 * Canvas `filter` for a layer: the clip's adjustments, plus the
 * Zoom Blur blur when that transition is active on the layer.
 * Empty when nothing applies — the compositor leaves `ctx.filter`
 * alone in that case (a no-op filter string would still cost a
 * filter pass in some browsers).
 */
function applyLayerFilter(ctx: CanvasRenderingContext2D, layer: FrameLayer): void {
  const adjustment = adjustmentFromEffects(layer.effects);
  let filter = adjustmentFilterString(adjustment);
  const tr = layer.transition;
  if (tr !== undefined && tr.typeId === "zoom-blur" && tr.role === "incoming") {
    const blurPx = Math.round((1 - tr.progress) * 8);
    if (blurPx > 0) filter = `${filter} blur(${blurPx}px)`.trim();
  }
  if (filter !== "") {
    try {
      ctx.filter = filter;
    } catch {
      // Older canvas implementations ignore filter; the frame is
      // still drawn, just without the adjustment.
    }
  }
}

/** Parsed LUT cache, keyed by a hash of the cube text. */
const lutParseCache = new Map<string, ParsedLut | null>();

function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (Math.imul(hash, 31) + (text.charCodeAt(i) ?? 0)) | 0;
  }
  return `${text.length}:${hash}`;
}

/**
 * The LUT effect on a layer, parsed (cached). Null when the layer
 * has no LUT effect, no cube text, or the text does not parse —
 * a broken LUT never breaks the frame, it is just skipped.
 */
function lutForLayer(layer: FrameLayer): ParsedLut | null {
  const effect = layer.effects.find((e) => e.shaderId === LUT_SHADER_ID);
  if (effect === undefined) return null;
  // Strength 0% is the plain frame. Returning null here (rather
  // than routing through lutProcessedCanvas) also avoids the
  // processed-canvas resample, so 0% is pixel-identical to no LUT.
  if (lutIntensityOfEffect(effect) <= 0) return null;
  const cubeText = effect.params.cubeText;
  if (typeof cubeText !== "string" || cubeText === "") return null;
  const key = hashText(cubeText);
  if (lutParseCache.has(key)) return lutParseCache.get(key) ?? null;
  let parsed: ParsedLut | null = null;
  try {
    parsed = parseCube(cubeText);
  } catch {
    parsed = null;
  }
  lutParseCache.set(key, parsed);
  return parsed;
}

/**
 * LUT-processed frame cache: one processed canvas per (clip, source
 * frame, LUT, size, intensity), so a LUT clip is not re-processed
 * pixel by pixel on every redraw — the same source frame maps to
 * the same pixels. Bounded to 16 entries (oldest dropped).
 *
 * Fix round 5: LUT intensity. The LUT is applied to a temp copy of
 * the frame and blended over the unprocessed frame by
 * `intensity / 100` — 0% is the plain frame (no LUT pass at all),
 * 100% the full LUT. The cache key carries the intensity so a
 * slider move never serves a stale blend.
 */
const lutFrameCache = new WeakMap<CanvasFactory, Map<string, HTMLCanvasElement>>();

function lutProcessedCanvas(
  layer: FrameLayer,
  source: LayerSource,
  width: number,
  height: number,
  pixelScale: number,
  createCanvas: CanvasFactory,
  projectFps: number,
  lut: ParsedLut,
  sourceKeySuffix = "",
): HTMLCanvasElement {
  const tw = Math.max(2, Math.round(width * pixelScale));
  const th = Math.max(2, Math.round(height * pixelScale));
  const frameIndex = Math.floor((layer.sourceTimeUs * projectFps) / 1_000_000);
  const effect = layer.effects.find((e) => e.shaderId === LUT_SHADER_ID);
  const cubeText = typeof effect?.params.cubeText === "string" ? effect.params.cubeText : "";
  const intensity = lutIntensityOfEffect(effect);
  const key = `${layer.clipId}:${frameIndex}:${hashText(cubeText)}:${tw}x${th}:${sourceKeySuffix}:${intensity}`;
  let byKey = lutFrameCache.get(createCanvas);
  if (byKey === undefined) {
    byKey = new Map<string, HTMLCanvasElement>();
    lutFrameCache.set(createCanvas, byKey);
  }
  const cached = byKey.get(key);
  if (cached !== undefined) return cached;
  const canvas = createCanvas(tw, th);
  const tctx = canvas.getContext("2d");
  if (tctx === null) return canvas;
  if (source.kind === "image") {
    tctx.drawImage(source.source, 0, 0, tw, th);
  } else {
    // Mock frame: render the deterministic generated frame at this size.
    drawMockFrame(tctx, {
      width: tw,
      height: th,
      seed: layer.seed,
      name: layer.clipName,
      sourceTimeUs: layer.sourceTimeUs,
      fps: projectFps,
    });
  }
  if (intensity > 0) {
    if (intensity >= 100) {
      const imageData = tctx.getImageData(0, 0, tw, th);
      applyLutToImageData(imageData.data, lut);
      tctx.putImageData(imageData, 0, 0);
    } else {
      // Partial strength: LUT the frame on a temp canvas, then
      // blend it over the unprocessed frame.
      const lutCanvas = createCanvas(tw, th);
      const lctx = lutCanvas.getContext("2d");
      if (lctx !== null) {
        lctx.drawImage(canvas, 0, 0);
        const imageData = lctx.getImageData(0, 0, tw, th);
        applyLutToImageData(imageData.data, lut);
        lctx.putImageData(imageData, 0, 0);
        tctx.save();
        tctx.globalAlpha = intensity / 100;
        tctx.drawImage(lutCanvas, 0, 0);
        tctx.restore();
      }
    }
  }
  if (byKey.size >= 16) {
    const oldest = byKey.keys().next().value;
    if (oldest !== undefined) byKey.delete(oldest);
  }
  byKey.set(key, canvas);
  return canvas;
}

// ---- Step 11: ONNX background removal (experimental) --------------------

/** Source frame bucket for masks: one mask per 500 ms of source
 * time, not per frame — during playback the compositor asks every
 * frame, and a mask per frame would mean 30 inferences a second.
 * A person moves little in half a second, so the bucket's mask
 * stays valid across it. */
function bgFrameIndex(layer: FrameLayer): number {
  return Math.floor(layer.sourceTimeUs / 500_000);
}

/**
 * Mask canvases, one per (clip, source frame): the BgMask alpha
 * matte painted white-with-alpha, so `destination-in` keeps the
 * person and drops the background. Bounded to 16 entries.
 */
const bgMaskCanvasCache = new WeakMap<CanvasFactory, Map<string, HTMLCanvasElement>>();

function bgMaskCanvas(
  createCanvas: CanvasFactory,
  key: string,
  data: Uint8Array,
  width: number,
  height: number,
): HTMLCanvasElement {
  let byKey = bgMaskCanvasCache.get(createCanvas);
  if (byKey === undefined) {
    byKey = new Map<string, HTMLCanvasElement>();
    bgMaskCanvasCache.set(createCanvas, byKey);
  }
  const cached = byKey.get(key);
  if (cached !== undefined) return cached;
  const canvas = createCanvas(width, height);
  const mctx = canvas.getContext("2d");
  if (mctx !== null) {
    const imageData = mctx.createImageData(width, height);
    for (let i = 0; i < width * height; i += 1) {
      const alpha = data[i] ?? 0;
      imageData.data[i * 4] = 255;
      imageData.data[i * 4 + 1] = 255;
      imageData.data[i * 4 + 2] = 255;
      imageData.data[i * 4 + 3] = alpha;
    }
    mctx.putImageData(imageData, 0, 0);
  }
  if (byKey.size >= 16) {
    const oldest = byKey.keys().next().value;
    if (oldest !== undefined) byKey.delete(oldest);
  }
  byKey.set(key, canvas);
  return canvas;
}

/**
 * Frame with the background removed when a mask is cached for this
 * source frame — otherwise the plain frame, plus a fire-and-forget
 * mask request so the mask appears on a later draw (the engine
 * redraws every frame while playing). Always returns a canvas;
 * never throws when the model is unavailable.
 */
function bgRemovedCanvas(
  layer: FrameLayer,
  source: { source: CanvasImageSource; width: number; height: number },
  width: number,
  height: number,
  pixelScale: number,
  createCanvas: CanvasFactory,
): HTMLCanvasElement {
  const tw = Math.max(2, Math.round(width * pixelScale));
  const th = Math.max(2, Math.round(height * pixelScale));
  const frameIndex = bgFrameIndex(layer);
  const assetKey = layer.assetId ?? layer.clipId;
  const canvas = createCanvas(tw, th);
  const tctx = canvas.getContext("2d");
  if (tctx === null) return canvas;
  tctx.drawImage(source.source, 0, 0, tw, th);
  const mask = getBgMask(assetKey, frameIndex);
  if (mask === undefined) {
    // No mask yet: ask for one (async, cached, fire-and-forget)
    // and draw the frame unmasked this time.
    try {
      const frameCanvas = createCanvas(BG_SEGMENT_SIZE, BG_SEGMENT_SIZE);
      const fctx = frameCanvas.getContext("2d");
      if (fctx !== null) {
        fctx.drawImage(source.source, 0, 0, BG_SEGMENT_SIZE, BG_SEGMENT_SIZE);
        requestBgMask(assetKey, frameIndex, frameCanvas, () => undefined);
      }
    } catch {
      // A frame that cannot be read for segmentation just stays
      // unmasked; the effect never breaks the frame.
    }
    return canvas;
  }
  const maskCanvas = bgMaskCanvas(
    createCanvas,
    `${assetKey}:${frameIndex}`,
    mask.data,
    mask.width,
    mask.height,
  );
  tctx.save();
  tctx.globalCompositeOperation = "destination-in";
  tctx.drawImage(maskCanvas, 0, 0, tw, th);
  tctx.restore();
  noteMaskApplied();
  return canvas;
}

// ---- Gizmos ---------------------------------------------------------------

export const GIZMO_HANDLE_PX = 10;

export type GizmoHit =
  | { kind: "move" }
  | { kind: "scale"; corner: "nw" | "ne" | "sw" | "se" }
  | null;

/** Corner handle centres for a screen rect. */
export function gizmoHandles(rect: Rect): Record<"nw" | "ne" | "sw" | "se", { x: number; y: number }> {
  return {
    nw: { x: rect.x, y: rect.y },
    ne: { x: rect.x + rect.width, y: rect.y },
    sw: { x: rect.x, y: rect.y + rect.height },
    se: { x: rect.x + rect.width, y: rect.y + rect.height },
  };
}

export function hitTestGizmo(point: { x: number; y: number }, rect: Rect): GizmoHit {
  const half = GIZMO_HANDLE_PX / 2 + 2;
  const handles = gizmoHandles(rect);
  for (const corner of ["nw", "ne", "sw", "se"] as const) {
    const handle = handles[corner];
    if (Math.abs(point.x - handle.x) <= half && Math.abs(point.y - handle.y) <= half) {
      return { kind: "scale", corner };
    }
  }
  if (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  ) {
    return { kind: "move" };
  }
  return null;
}

export function drawGizmos(ctx: CanvasRenderingContext2D, rect: Rect): void {
  ctx.save();
  ctx.strokeStyle = "#00D4FF";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.fillStyle = "#0B0C10";
  const handles = gizmoHandles(rect);
  for (const corner of ["nw", "ne", "sw", "se"] as const) {
    const handle = handles[corner];
    ctx.beginPath();
    ctx.rect(
      handle.x - GIZMO_HANDLE_PX / 2,
      handle.y - GIZMO_HANDLE_PX / 2,
      GIZMO_HANDLE_PX,
      GIZMO_HANDLE_PX,
    );
    ctx.fill();
    ctx.stroke();
  }
  // Centre cross: the move affordance.
  ctx.beginPath();
  ctx.moveTo(rect.x + rect.width / 2 - 6, rect.y + rect.height / 2);
  ctx.lineTo(rect.x + rect.width / 2 + 6, rect.y + rect.height / 2);
  ctx.moveTo(rect.x + rect.width / 2, rect.y + rect.height / 2 - 6);
  ctx.lineTo(rect.x + rect.width / 2, rect.y + rect.height / 2 + 6);
  ctx.stroke();
  ctx.restore();
}
