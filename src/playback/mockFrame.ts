/**
 * Generated frames for sample clips (Step 8, web-only).
 *
 * The 6 seed assets are labelled "Sample" — they have no file to
 * decode. When one is under the playhead the compositor draws a
 * deterministic generated frame instead of a video element: a hue
 * derived from the clip seed, diagonal bars that move with the source
 * time (so motion is visible while playing), the clip name and a
 * timecode. This is honest mock footage — it is labelled "Sample
 * frame" on the canvas — and it exercises the same transform /
 * opacity / blend path as real video.
 *
 * Drawing is deterministic: same seed + same source time = same
 * pixels, which the tests assert through a recording context.
 */

export interface MockFrameOptions {
  width: number;
  height: number;
  seed: number;
  name: string;
  /** Source time within the clip, integer microseconds. */
  sourceTimeUs: number;
  fps: number;
}

/** Hue (0–359) derived from a clip seed. */
export function seedHue(seed: number): number {
  return ((seed * 47) % 360 + 360) % 360;
}

export function drawMockFrame(
  ctx: CanvasRenderingContext2D,
  options: MockFrameOptions,
): void {
  const { width, height, seed, name, sourceTimeUs, fps } = options;
  const hue = seedHue(seed);
  const frame = Math.floor((sourceTimeUs * fps) / 1_000_000);

  // Base: vertical gradient in the seed hue.
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, `hsl(${hue} 55% 22%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 10%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Diagonal bars drifting with the frame number — visible motion.
  // Relative alpha: the bars dim with the layer's opacity (a plain
  // 0.25 here would ignore the layer opacity and stay bright when
  // the clip fades — caught by the Step 10 keyframe check).
  ctx.save();
  ctx.globalAlpha *= 0.25;
  ctx.fillStyle = `hsl(${hue} 80% 60%)`;
  const barWidth = width / 6;
  const offset = ((frame * 6) % Math.round(width)) - width / 2;
  for (let i = -1; i < 4; i += 1) {
    const x = offset + i * barWidth * 2;
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.lineTo(x + barWidth, 0);
    ctx.lineTo(x + barWidth * 2, 0);
    ctx.lineTo(x + barWidth, height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Vignette.
  const vignette = ctx.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.3,
    width / 2, height / 2, Math.max(width, height) * 0.75,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.45)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  // Label: name + frame number + "Sample frame".
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `600 ${Math.max(14, Math.round(height * 0.055))}px Inter, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(name, width / 2, height / 2 - height * 0.04);
  ctx.font = `${Math.max(11, Math.round(height * 0.04))}px "JetBrains Mono", monospace`;
  ctx.fillStyle = "rgba(255,255,255,0.65)";
  const seconds = Math.floor(sourceTimeUs / 1_000_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  ctx.fillText(
    `Sample frame · f${frame} · ${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`,
    width / 2,
    height / 2 + height * 0.05,
  );
}
