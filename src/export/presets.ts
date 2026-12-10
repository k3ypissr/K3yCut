/**
 * Export presets and format probing (Step 9, web-only).
 *
 * Web adaptation of the spec's Step 9 export: there is no FFmpeg
 * sidecar and no NVENC/QSV/AMF in a browser, so export is
 * **in-browser software-only** — composited canvas frames +
 * OfflineAudioContext mix, recorded by `MediaRecorder` (WebM) or,
 * where the browser offers it, MP4. The container/codec actually
 * delivered is probed at runtime and reported in the result — this
 * module never claims MP4 when MediaRecorder delivered WebM.
 *
 * The GIF preset is intentionally unavailable: no GIF encoder is
 * bundled or verified, so the UI shows it disabled with the reason
 * instead of faking a GIF export (spec rule 6).
 */

export type ExportKind = "video" | "audio-only" | "gif";

export interface ExportPreset {
  id: string;
  label: string;
  description: string;
  kind: ExportKind;
  /** Output frame size (video presets). */
  width: number;
  height: number;
  /** Default frame rate. */
  fps: number;
  /** Video bitrate at "Medium" quality, bits per second. */
  videoBitsPerSecond: number;
  /** Audio bitrate, bits per second. */
  audioBitsPerSecond: number;
  /** False when the preset cannot be produced yet (GIF). */
  available: boolean;
  /** Why the preset is unavailable (shown in the UI). */
  unavailableReason?: string;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: "draft-720p",
    label: "Draft 720p",
    description:
      "1280×720, 30 fps — light on phones: hardware encode, small file, fast export. Pick this first on a phone.",
    kind: "video",
    width: 1280,
    height: 720,
    fps: 30,
    videoBitsPerSecond: 2_500_000,
    audioBitsPerSecond: 128_000,
    available: true,
  },
  {
    id: "youtube-1080p",
    label: "YouTube 1080p",
    description: "1920×1080, 30 fps — the default share-ready export.",
    kind: "video",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
    available: true,
  },
  {
    id: "youtube-4k",
    label: "YouTube 4K",
    description:
      "3840×2160, 30 fps — large files; heavy on phones, prefer Draft 720p there.",
    kind: "video",
    width: 3840,
    height: 2160,
    fps: 30,
    videoBitsPerSecond: 35_000_000,
    audioBitsPerSecond: 320_000,
    available: true,
  },
  {
    id: "vertical-9x16",
    label: "Vertical 9:16",
    description: "1080×1920, 30 fps — Shorts / Reels / TikTok.",
    kind: "video",
    width: 1080,
    height: 1920,
    fps: 30,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
    available: true,
  },
  {
    id: "gif",
    label: "GIF",
    description: "Short looping GIF — no audio.",
    kind: "gif",
    width: 480,
    height: 270,
    fps: 15,
    videoBitsPerSecond: 0,
    audioBitsPerSecond: 0,
    available: false,
    unavailableReason:
      "GIF export needs a dedicated encoder — coming later. No GIF encoder is bundled yet, so this preset stays disabled rather than faking a GIF.",
  },
  {
    id: "audio-only",
    label: "Audio only",
    description: "WAV, 48 kHz 16-bit stereo — the timeline mix, no video.",
    kind: "audio-only",
    width: 0,
    height: 0,
    fps: 0,
    videoBitsPerSecond: 0,
    audioBitsPerSecond: 0,
    available: true,
  },
];

export function presetById(id: string): ExportPreset | undefined {
  return EXPORT_PRESETS.find((preset) => preset.id === id);
}

export type ExportQuality = "low" | "medium" | "high";

export const QUALITY_MULTIPLIERS: Record<ExportQuality, number> = {
  low: 0.5,
  medium: 1,
  high: 2,
};

export const EXPORT_FPS_OPTIONS = [24, 25, 30, 60] as const;

/** Video bitrate for a preset at a quality level. */
export function videoBitrateFor(
  preset: ExportPreset,
  quality: ExportQuality,
): number {
  return Math.round(preset.videoBitsPerSecond * QUALITY_MULTIPLIERS[quality]);
}

// ---- Format probing -------------------------------------------------------

/** Mime types tried in preference order: MP4 first (where offered),
 * then WebM VP9, VP8, then bare WebM. */
export const MIME_TYPE_CANDIDATES = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
] as const;

export interface ExportCapabilities {
  /** MediaRecorder exists at all. */
  mediaRecorder: boolean;
  /** canvas.captureStream exists. */
  canvasCaptureStream: boolean;
  /** OfflineAudioContext exists (offline mix + WAV). */
  offlineAudioContext: boolean;
  /** VideoEncoder exists (WebCodecs — reported, not used for muxing). */
  webCodecsVideoEncoder: boolean;
  /** Mime types this browser's MediaRecorder accepts, in preference order. */
  supportedMimeTypes: string[];
}

export interface CapabilityProbe {
  mediaRecorderSupported?: (mimeType: string) => boolean;
  hasMediaRecorder?: boolean;
  hasCanvasCaptureStream?: boolean;
  hasOfflineAudioContext?: boolean;
  hasVideoEncoder?: boolean;
}

/**
 * Pick the first candidate mime type the browser accepts.
 * Pure (the support predicate is injected) so tests can drive it.
 */
export function pickMimeType(
  isSupported: (mimeType: string) => boolean,
): string | null {
  for (const candidate of MIME_TYPE_CANDIDATES) {
    if (isSupported(candidate)) return candidate;
  }
  return null;
}

/** Probe the real browser (or an injected probe, for tests). */
export function probeExportCapabilities(
  probe: CapabilityProbe = {},
): ExportCapabilities {
  const hasMediaRecorder =
    probe.hasMediaRecorder ??
    (typeof window !== "undefined" &&
      typeof window.MediaRecorder === "function");
  const isSupported =
    probe.mediaRecorderSupported ??
    ((mimeType: string): boolean => {
      try {
        return (
          typeof window !== "undefined" &&
          typeof window.MediaRecorder === "function" &&
          window.MediaRecorder.isTypeSupported(mimeType)
        );
      } catch {
        return false;
      }
    });
  const supportedMimeTypes = hasMediaRecorder
    ? MIME_TYPE_CANDIDATES.filter((candidate) => isSupported(candidate))
    : [];
  return {
    mediaRecorder: hasMediaRecorder,
    canvasCaptureStream:
      probe.hasCanvasCaptureStream ??
      (typeof HTMLCanvasElement !== "undefined" &&
        typeof HTMLCanvasElement.prototype.captureStream === "function"),
    offlineAudioContext:
      probe.hasOfflineAudioContext ??
      (typeof window !== "undefined" &&
        typeof window.OfflineAudioContext === "function"),
    webCodecsVideoEncoder:
      probe.hasVideoEncoder ??
      (typeof window !== "undefined" &&
        typeof (window as unknown as { VideoEncoder?: unknown })
          .VideoEncoder === "function"),
    supportedMimeTypes,
  };
}

/** Container a mime type delivers. */
export function containerForMimeType(mimeType: string): "mp4" | "webm" {
  return mimeType.startsWith("video/mp4") ? "mp4" : "webm";
}

/** File extension for a container. */
export function extensionForContainer(
  container: "mp4" | "webm" | "wav",
): string {
  return container;
}

/** Human label for a mime type, e.g. "WebM (VP9 + Opus)". */
export function mimeTypeLabel(mimeType: string): string {
  if (mimeType.includes("avc1")) return "MP4 (H.264 + AAC)";
  if (mimeType === "video/mp4") return "MP4 (browser default codecs)";
  if (mimeType.includes("vp9")) return "WebM (VP9 + Opus)";
  if (mimeType.includes("vp8")) return "WebM (VP8 + Opus)";
  return "WebM (browser default codecs)";
}
