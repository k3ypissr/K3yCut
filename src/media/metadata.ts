/**
 * Media import metadata (Step 6, web-only).
 *
 * Web adaptation of spec §5 Step 6: there is no ffprobe binary and no
 * FFmpeg sidecar in the browser build. Metadata comes from the HTML5
 * media elements instead — a `<video>` / `<audio>` element's
 * `loadedmetadata` event gives duration (and video resolution), an
 * `<img>` element gives still-image dimensions, and the codec is a
 * *guess* from the file's MIME type / `codecs` parameter (the browser
 * never reports the real codec). Audio channels / sample rate come
 * from `AudioContext.decodeAudioData`, but only for audio-only files
 * under `AUDIO_DECODE_MAX_BYTES` — decoding a whole video's audio
 * track just for channel counts would be wasteful, so video files
 * leave those fields null.
 *
 * What the browser cannot tell us (documented, not faked):
 * - fps: no HTML media element exposes a frame count or frame rate,
 *   so `fps` stays null until a decoder can derive it (Step 7+).
 * - rotation: not exposed by `loadedmetadata` either.
 *
 * All times are integer microseconds (spec rule 1). `probeMediaFile`
 * takes injectable element/context factories so the Vitest suite can
 * drive it with mocked elements instead of real decoding.
 */

import { secondsToUs } from "../timeline/time";
import type { Asset, MediaType } from "../project/types";

/** Still images have no duration; the panel/timeline use 5 s. */
export const IMAGE_DEFAULT_DURATION_US = 5_000_000;

/**
 * AudioContext decoding is only attempted for audio-only files at or
 * under this size — decoding is whole-file and in-memory, so a large
 * file would stall the import. Above the cap the channels / sample
 * rate stay unknown (null) instead of blocking.
 */
export const AUDIO_DECODE_MAX_BYTES = 50 * 1024 * 1024;

export interface ProbedMedia {
  mediaType: MediaType;
  /** Full source duration, integer microseconds. */
  durationUs: number;
  width: number | null;
  height: number | null;
  /** Codec guess from MIME type / codecs parameter (never certain). */
  codec: string | null;
  /** Always null in Step 6: the browser exposes no frame rate. */
  fps: null;
  audioChannels: number | null;
  sampleRate: number | null;
}

/** Factories the probe uses — overridden in tests with mocked elements. */
export interface ProbeDeps {
  createVideoElement?: () => HTMLVideoElement;
  createAudioElement?: () => HTMLAudioElement;
  createImageElement?: () => HTMLImageElement;
  /** Return null when no AudioContext is available (jsdom, or denied). */
  createAudioContext?: () => AudioContext | null;
  createObjectUrl?: (file: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  probeTimeoutMs?: number;
}

const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "mkv", "webm", "avi", "ogv"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac"]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"]);

export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1 || dot === fileName.length - 1) return "";
  return fileName.slice(dot + 1).toLowerCase();
}

/**
 * Media type from the MIME type first, falling back to the file
 * extension (some pickers / drag sources report an empty MIME type).
 * Returns null for anything that is not video, audio, or an image.
 */
export function guessMediaType(file: { name: string; type: string }): MediaType | null {
  const mime = file.type.toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  const ext = fileExtension(file.name);
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  return null;
}

const CODEC_NAMES: Record<string, string> = {
  avc1: "H.264",
  avc3: "H.264",
  hev1: "H.265",
  hvc1: "H.265",
  vp8: "VP8",
  vp09: "VP9",
  vp9: "VP9",
  av01: "AV1",
  mp4a: "AAC",
  mp3: "MP3",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  alac: "ALAC",
  "mp4v-es": "MPEG-4",
  theora: "Theora",
};

const EXTENSION_CODECS: Record<string, string> = {
  mp4: "H.264",
  m4v: "H.264",
  mov: "H.264",
  mkv: "H.264",
  webm: "VP9",
  mp3: "MP3",
  wav: "PCM",
  ogg: "Vorbis",
  oga: "Vorbis",
  opus: "Opus",
  flac: "FLAC",
  m4a: "AAC",
  aac: "AAC",
  png: "PNG",
  jpg: "JPEG",
  jpeg: "JPEG",
  webp: "WebP",
  gif: "GIF",
};

/**
 * Codec *guess* — never a certainty. Prefers the `codecs="..."`
 * parameter when the MIME type carries one (e.g.
 * `video/mp4; codecs="avc1.42E01E, mp4a.40.2"` → "H.264 + AAC"),
 * otherwise falls back to a per-extension guess, otherwise null.
 */
export function guessCodec(mimeType: string, fileName: string): string | null {
  const codecsMatch = /codecs\s*=\s*"([^"]+)"/i.exec(mimeType);
  if (codecsMatch !== null) {
    const names: string[] = [];
    for (const raw of (codecsMatch[1] ?? "").split(",")) {
      const key = raw.trim().split(".")[0]?.toLowerCase() ?? "";
      const name = CODEC_NAMES[key];
      if (name !== undefined && !names.includes(name)) names.push(name);
    }
    if (names.length > 0) return names.join(" + ");
  }
  const mime = mimeType.toLowerCase();
  if (mime === "video/mp4" || mime === "video/quicktime") return "H.264";
  if (mime === "video/webm") return "VP9";
  if (mime === "audio/mpeg") return "MP3";
  if (mime === "audio/wav" || mime === "audio/x-wav") return "PCM";
  if (mime === "audio/ogg") return "Vorbis";
  if (mime === "audio/opus") return "Opus";
  if (mime === "audio/flac") return "FLAC";
  if (mime === "audio/mp4" || mime === "audio/aac") return "AAC";
  if (mime === "image/png") return "PNG";
  if (mime === "image/jpeg") return "JPEG";
  if (mime === "image/webp") return "WebP";
  if (mime === "image/gif") return "GIF";
  return EXTENSION_CODECS[fileExtension(fileName)] ?? null;
}

/** Integer microseconds → `MM:SS` (or `H:MM:SS` past one hour). */
export function formatDurationLabel(durationUs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationUs / 1_000_000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number): string => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

/** `1920×1080`, or null when either dimension is unknown. */
export function formatResolution(width: number | null, height: number | null): string | null {
  if (width === null || height === null) return null;
  return `${width}×${height}`;
}

/** Bytes → `18.2 MB` / `640 KB` / `512 B`. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** One-line detail for the Project panel list view, e.g.
 * `1920×1080 · H.264 · 18.2 MB` or `2 ch · 44.1 kHz · 3.1 MB`. */
export function formatAssetMeta(asset: Asset): string {
  const parts: string[] = [];
  const resolution = formatResolution(asset.width, asset.height);
  if (resolution !== null) parts.push(resolution);
  if (asset.codec !== undefined && asset.codec !== null) parts.push(asset.codec);
  if (asset.audioChannels !== undefined && asset.audioChannels !== null) {
    parts.push(`${asset.audioChannels} ch`);
  }
  if (asset.sampleRate !== undefined && asset.sampleRate !== null) {
    const khz = asset.sampleRate / 1000;
    parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
  }
  if (asset.fileSizeBytes !== undefined && asset.fileSizeBytes !== null) {
    parts.push(formatFileSize(asset.fileSizeBytes));
  }
  return parts.join(" · ");
}

function defaultCreateObjectUrl(file: Blob): string {
  try {
    return URL.createObjectURL(file);
  } catch {
    // jsdom has no createObjectURL; real browsers always do.
    return "";
  }
}

function defaultRevokeObjectUrl(url: string): void {
  try {
    if (url !== "") URL.revokeObjectURL(url);
  } catch {
    // Revoking is best-effort cleanup only.
  }
}

/**
 * Wait for `loadedmetadata` (or `load` for images) on an element,
 * rejecting on `error` or after the timeout. Listeners are removed
 * on settle so a timed-out element cannot resolve later.
 */
function waitForMetadata(
  element: HTMLElement,
  eventName: "loadedmetadata" | "load",
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Timed out waiting for media metadata"));
    }, timeoutMs);
    const cleanup = (): void => {
      window.clearTimeout(timer);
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
      reject(new Error("Could not read the file — it may be corrupt or unsupported"));
    };
    element.addEventListener(eventName, onReady);
    element.addEventListener("error", onError);
  });
}

function durationToUs(durationSeconds: number, fileName: string): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(
      `Could not read a duration for "${fileName}" — the file may be corrupt or use an unsupported codec`,
    );
  }
  return secondsToUs(durationSeconds);
}

/**
 * Probe one file's metadata. Throws an Error with a human-readable
 * reason for unsupported files and unreadable media; the caller
 * (see `import.ts`) turns that into a skipped-file toast, never a
 * crash. The temporary object URL is always revoked before returning.
 */
export async function probeMediaFile(file: File, deps: ProbeDeps = {}): Promise<ProbedMedia> {
  const mediaType = guessMediaType(file);
  if (mediaType === null) {
    throw new Error(`"${file.name}" is not a video, audio, or image file`);
  }
  const codec = guessCodec(file.type, file.name);
  const createObjectUrl = deps.createObjectUrl ?? defaultCreateObjectUrl;
  const revokeObjectUrl = deps.revokeObjectUrl ?? defaultRevokeObjectUrl;
  const timeoutMs = deps.probeTimeoutMs ?? 15_000;
  const url = createObjectUrl(file);

  try {
    if (mediaType === "image") {
      const img = (deps.createImageElement ?? (() => document.createElement("img")))();
      img.src = url;
      await waitForMetadata(img, "load", timeoutMs);
      const width = img.naturalWidth > 0 ? img.naturalWidth : null;
      const height = img.naturalHeight > 0 ? img.naturalHeight : null;
      return {
        mediaType,
        durationUs: IMAGE_DEFAULT_DURATION_US,
        width,
        height,
        codec,
        fps: null,
        audioChannels: null,
        sampleRate: null,
      };
    }

    if (mediaType === "video") {
      const video = (deps.createVideoElement ?? (() => document.createElement("video")))();
      video.preload = "metadata";
      video.src = url;
      await waitForMetadata(video, "loadedmetadata", timeoutMs);
      return {
        mediaType,
        durationUs: durationToUs(video.duration, file.name),
        width: video.videoWidth > 0 ? video.videoWidth : null,
        height: video.videoHeight > 0 ? video.videoHeight : null,
        codec,
        fps: null,
        audioChannels: null,
        sampleRate: null,
      };
    }

    // Audio: duration from the element; channels / sample rate from a
    // decode, but only when that is cheap (small file, context
    // available). A failed decode never fails the import.
    const audio = (deps.createAudioElement ?? (() => document.createElement("audio")))();
    audio.preload = "metadata";
    audio.src = url;
    await waitForMetadata(audio, "loadedmetadata", timeoutMs);
    let durationUs: number | null = null;
    try {
      durationUs = durationToUs(audio.duration, file.name);
    } catch {
      durationUs = null;
    }
    let audioChannels: number | null = null;
    let sampleRate: number | null = null;
    let decodedDurationUs: number | null = null;
    if (file.size <= AUDIO_DECODE_MAX_BYTES) {
      try {
        const context =
          deps.createAudioContext ??
          ((): AudioContext | null => {
            try {
              return new AudioContext();
            } catch {
              return null;
            }
          });
        const ctx = context();
        if (ctx !== null) {
          const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
          audioChannels = buffer.numberOfChannels;
          sampleRate = buffer.sampleRate;
          if (Number.isFinite(buffer.duration) && buffer.duration > 0) {
            decodedDurationUs = secondsToUs(buffer.duration);
          }
          await ctx.close();
        }
      } catch {
        // Decoding is best-effort metadata only; the element's
        // duration (or the error below) still decides the import.
      }
    }
    const finalDurationUs = durationUs ?? decodedDurationUs;
    if (finalDurationUs === null) {
      throw new Error(
        `Could not read a duration for "${file.name}" — the file may be corrupt or use an unsupported codec`,
      );
    }
    return {
      mediaType,
      durationUs: finalDurationUs,
      width: null,
      height: null,
      codec,
      fps: null,
      audioChannels,
      sampleRate,
    };
  } finally {
    revokeObjectUrl(url);
  }
}

/** Asset id for an import: a UUID when available, else a fallback. */
export function createAssetId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `asset-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to the timestamp fallback.
  }
  return `asset-${Date.now().toString(36)}-${Math.floor(Math.random() * 1_000_000).toString(36)}`;
}

/** Build the store `Asset` for a probed file (Step 6 import). */
export function buildImportedAsset(file: File, probed: ProbedMedia, id?: string): Asset {
  return {
    id: id ?? createAssetId(),
    sourcePath: file.name,
    sha256: null,
    mediaType: probed.mediaType,
    durationUs: probed.durationUs,
    width: probed.width,
    height: probed.height,
    proxyPath: null,
    waveformCacheKey: null,
    codec: probed.codec,
    fps: probed.fps,
    audioChannels: probed.audioChannels,
    sampleRate: probed.sampleRate,
    fileSizeBytes: file.size,
    offline: false,
    isSample: false,
  };
}
