/**
 * Preview proxies (Step 7, web-only).
 *
 * Spec §5 Step 7 asks for optional 720p proxies for 4K/HEVC clips.
 * The honest web adaptation, stated plainly everywhere it is shown:
 * there is no re-encode here. A **preview proxy** is a single
 * downscaled frame (≤1280×720, JPEG) captured from the source with a
 * canvas — the same capture path as the filmstrip thumbnails, just
 * bigger. It is what the Project panel shows for a 4K/HEVC asset
 * instead of the 96px thumb, and it is labelled "Proxy" with the
 * tooltip "720p preview — a downscaled still, not a re-encoded
 * video". A real re-encoded proxy video (MediaRecorder / WebCodecs)
 * is not attempted in this step: recording one is real-time and
 * would block the import of exactly the long 4K clips proxies are
 * for.
 *
 * A proxy is generated only for candidates: 4K-or-wider video, or
 * video whose codec guess is H.265/HEVC (which many browsers cannot
 * decode smoothly even at 1080p). Anything else does not need one.
 */

import type { Asset } from "../project/types";
import { THUMB_JPEG_QUALITY, warmUpVideoElement } from "./thumbnails";

/** The proxy preview fits inside 1280×720 (spec: "720p proxy"). */
export const PROXY_WIDTH_PX = 1280;
export const PROXY_HEIGHT_PX = 720;

/** 4K and wider counts as needing a proxy. */
export const PROXY_MIN_WIDTH = 3840;

/** Source time the preview frame is taken from (25% into the clip). */
export const PROXY_PREVIEW_FRACTION = 0.25;

/** True when the asset is a 4K-or-wider video or an H.265/HEVC video. */
export function isProxyCandidate(asset: {
  mediaType: string;
  width: number | null;
  codec?: string | null;
}): boolean {
  if (asset.mediaType !== "video") return false;
  const is4k = asset.width !== null && asset.width >= PROXY_MIN_WIDTH;
  const codec = asset.codec ?? "";
  const isHevc = /H\.265|HEVC/i.test(codec);
  return is4k || isHevc;
}

/** Downscale dimensions that fit inside 1280×720, keeping aspect, never upscaling. */
export function proxyPreviewSize(
  width: number,
  height: number,
): { width: number; height: number } {
  const scale = Math.min(1, PROXY_WIDTH_PX / width, PROXY_HEIGHT_PX / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export interface ProxyPreview {
  canvas: HTMLCanvasElement;
  blob: Blob;
  width: number;
  height: number;
}

export interface ProxyDeps {
  createVideoElement?: () => HTMLVideoElement;
  createImageElement?: () => HTMLImageElement;
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
  createObjectUrl?: (file: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

function defaultCreateObjectUrl(file: Blob): string {
  try {
    return URL.createObjectURL(file);
  } catch {
    return "";
  }
}

function defaultRevokeObjectUrl(url: string): void {
  try {
    if (url !== "") URL.revokeObjectURL(url);
  } catch {
    // Best-effort cleanup only.
  }
}

function waitForReady(
  element: HTMLElement,
  eventName: "loadedmetadata" | "load" | "seeked",
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);
    const cleanup = (): void => {
      clearTimeout(timer);
      element.removeEventListener(eventName, onReady);
      element.removeEventListener("error", onError);
    };
    const onReady = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Could not read the media while capturing the proxy preview"));
    };
    element.addEventListener(eventName, onReady);
    element.addEventListener("error", onError);
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) reject(new Error("Could not encode the proxy preview"));
        else resolve(blob);
      },
      "image/jpeg",
      THUMB_JPEG_QUALITY,
    );
  });
}

/**
 * Capture the 720p preview proxy for one asset (video only — audio
 * has no picture, images are already small). Returns null when the
 * capture fails; the caller treats that as "no proxy", never as an
 * import failure.
 */
export async function captureProxyPreview(
  file: File,
  asset: Asset,
  deps: ProxyDeps = {},
): Promise<ProxyPreview | null> {
  if (!isProxyCandidate(asset)) return null;
  const createObjectUrl = deps.createObjectUrl ?? defaultCreateObjectUrl;
  const revokeObjectUrl = deps.revokeObjectUrl ?? defaultRevokeObjectUrl;
  const createCanvas =
    deps.createCanvas ??
    ((w: number, h: number): HTMLCanvasElement => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      return canvas;
    });
  const url = createObjectUrl(file);
  try {
    const video = (deps.createVideoElement ?? (() => document.createElement("video")))();
    video.preload = "metadata";
    video.src = url;
    await waitForReady(video, "loadedmetadata", 10_000);
    const videoWidth = video.videoWidth > 0 ? video.videoWidth : 0;
    const videoHeight = video.videoHeight > 0 ? video.videoHeight : 0;
    if (videoWidth === 0 || videoHeight === 0) return null;
    const size = proxyPreviewSize(videoWidth, videoHeight);
    // Warm up (see warmUpVideoElement in thumbnails.ts): the first
    // frame is decoded + uploaded on the media threads so the
    // 1280×720 capture below does not pay the first-frame cost.
    await warmUpVideoElement(video);
    // Seek to 25% in (a more representative frame than the first),
    // unless the video is already there.
    const targetSeconds = Math.max(0, asset.durationUs / 1_000_000) * PROXY_PREVIEW_FRACTION;
    if (Math.abs(video.currentTime - targetSeconds) >= 0.001) {
      const wait = waitForReady(video, "seeked", 10_000);
      video.currentTime = targetSeconds;
      await wait;
    }
    const canvas = createCanvas(size.width, size.height);
    const context = canvas.getContext("2d");
    if (context === null) return null;
    // Direct drawImage (same reasoning as the thumbnails): the
    // createImageBitmap resize path forces a CPU readback + scale
    // in the software renderer (~80–160 ms for a 4K frame), while
    // a direct draw after the warm-up seek costs ~40–70 ms.
    context.drawImage(video, 0, 0, size.width, size.height);
    const blob = await canvasToBlob(canvas);
    return { canvas, blob, width: size.width, height: size.height };
  } catch {
    return null;
  } finally {
    revokeObjectUrl(url);
  }
}
