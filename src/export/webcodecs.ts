/**
 * WebCodecs export path (fix round 7, web-only).
 *
 * Why this exists: the old export records the composited canvas
 * with `MediaRecorder` — a software VP9 encoder that runs in real
 * time and, on a phone, is heavy enough to make the tab stutter
 * or crash. WebCodecs (`VideoEncoder` / `AudioEncoder`) lets the
 * export use the device's own encoder instead: on Android Chrome
 * that is usually a hardware H.264 encoder (MediaCodec); on
 * desktop it is the platform encoder; where neither exists the
 * browser's software VP9/VP8 encoder is still used — but the
 * frame-by-frame encode is driven by the app, not by a real-time
 * recorder, and the encoder queue is bounded (backpressure), so
 * memory stays under control.
 *
 * What this module owns: capability probing, codec-pair selection
 * (pure — unit-tested), the device-default helpers (Draft preset
 * on low-memory / small screens), and the "device encoder failed"
 * error type the job uses to fall back to MediaRecorder. The
 * actual encode loop lives in `exporter.ts` (it shares the source
 * pool and the compositor draw with the MediaRecorder path).
 *
 * Honest limits:
 * - WebCodecs can only *ask* for hardware (`hardwareAcceleration:
 *   "prefer-hardware"`); the browser does not report whether the
 *   encoder it gave us is hardware or software, so the UI says
 *   "device encoder" and names the codec — never "hardware".
 * - The muxers (`mp4-muxer`, `webm-muxer`) stream their output
 *   through a `StreamTarget` with `fastStart: false`, so the file
 *   is assembled chunk-by-chunk instead of held twice in memory;
 *   the finished file still has to live in memory once (it is a
 *   Blob the user downloads), so very long 4K exports stay a
 *   memory risk — the Draft preset and the pre-flight size
 *   warning are the mitigation.
 * - H.264 + AAC (MP4) is only available where the browser ships
 *   those encoders — Android Chrome does; this VM's Linux
 *   Chromium does not, so the VM verifies the VP9 + Opus → WebM
 *   pair and the H.264 branch is "needs user test" on a phone.
 */

export type WebCodecsVideoKind = "h264" | "vp9" | "vp8";
export type WebCodecsAudioKind = "aac" | "opus";

export interface WebCodecsPair {
  videoCodec: string;
  videoKind: WebCodecsVideoKind;
  audioCodec: string;
  audioKind: WebCodecsAudioKind;
  container: "mp4" | "webm";
  /** True when the encoder was granted with hardware
   * acceleration — i.e. this really is the device's hardware
   * encoder, not the browser's software one. */
  hardware: boolean;
}

export interface WebCodecsVideoCandidate {
  codec: string;
  kind: WebCodecsVideoKind;
}

export interface WebCodecsAudioCandidate {
  codec: string;
  kind: WebCodecsAudioKind;
}

/**
 * Video encoder configs, in preference order. H.264 first: it is
 * the codec Android's MediaCodec accelerates, and MP4 is the most
 * shareable container. VP9 next (software on most desktops, but
 * hardware on some phones), VP8 last.
 */
export const WEBCODECS_VIDEO_CANDIDATES: WebCodecsVideoCandidate[] = [
  { codec: "avc1.640028", kind: "h264" },
  { codec: "avc1.4d0028", kind: "h264" },
  { codec: "vp09.00.10.08", kind: "vp9" },
  { codec: "vp8", kind: "vp8" },
];

export const WEBCODECS_AUDIO_CANDIDATES: WebCodecsAudioCandidate[] = [
  { codec: "mp4a.40.2", kind: "aac" },
  { codec: "opus", kind: "opus" },
];

/** Container a video kind lands in (H.264 → MP4, VP9/VP8 → WebM). */
export function containerForVideoKind(
  kind: WebCodecsVideoKind,
): "mp4" | "webm" {
  return kind === "h264" ? "mp4" : "webm";
}

/**
 * Pick the best codec pair from probed support maps. A pair is
 * only valid when BOTH its codecs are supported: H.264 needs AAC
 * (MP4), VP9/VP8 need Opus (WebM). Pure — the support maps are
 * injected so tests can drive every combination. `videoHardware`
 * (optional) records, per video codec, whether the hardware-
 * accelerated probe succeeded, so the pair can say honestly
 * whether the encoder is hardware or software.
 */
export function chooseWebCodecsPair(
  videoSupported: Record<string, boolean>,
  audioSupported: Record<string, boolean>,
  videoHardware: Record<string, boolean> = {},
): WebCodecsPair | null {
  for (const video of WEBCODECS_VIDEO_CANDIDATES) {
    if (videoSupported[video.codec] !== true) continue;
    const container = containerForVideoKind(video.kind);
    for (const audio of WEBCODECS_AUDIO_CANDIDATES) {
      if (audioSupported[audio.codec] !== true) continue;
      // AAC only pairs with H.264/MP4; Opus only with VP9/VP8/WebM.
      if (container === "mp4" && audio.kind !== "aac") continue;
      if (container === "webm" && audio.kind !== "opus") continue;
      return {
        videoCodec: video.codec,
        videoKind: video.kind,
        audioCodec: audio.codec,
        audioKind: audio.kind,
        container,
        hardware: videoHardware[video.codec] === true,
      };
    }
  }
  return null;
}

export interface WebCodecsSupport {
  pair: WebCodecsPair | null;
  video: Record<string, boolean>;
  audio: Record<string, boolean>;
}

export interface WebCodecsProbe {
  isVideoConfigSupported?: (
    config: VideoEncoderConfig,
  ) => Promise<{ supported: boolean }>;
  isAudioConfigSupported?: (
    config: AudioEncoderConfig,
  ) => Promise<{ supported: boolean }>;
  hasVideoEncoder?: boolean;
  hasAudioEncoder?: boolean;
}

function defaultVideoProbe(
  config: VideoEncoderConfig,
): Promise<{ supported: boolean }> {
  return VideoEncoder.isConfigSupported(config).then((result) => ({
    supported: result.supported === true,
  }));
}

function defaultAudioProbe(
  config: AudioEncoderConfig,
): Promise<{ supported: boolean }> {
  return AudioEncoder.isConfigSupported(config).then((result) => ({
    supported: result.supported === true,
  }));
}

/**
 * Probe the real browser for WebCodecs encode support. For each
 * video codec the probe first asks with
 * `hardwareAcceleration: "prefer-hardware"` — and, crucially,
 * that call returns `supported: false` when the device has NO
 * hardware encoder for the codec (it does not fall back to
 * software), so a second probe with no preference follows to
 * detect the browser's software encoder. The pair records which
 * it was, so the UI can say "hardware encoder" only when one was
 * actually granted. A config that throws is treated as
 * unsupported, never fatal.
 */
export async function probeWebCodecsSupport(
  probe: WebCodecsProbe = {},
): Promise<WebCodecsSupport> {
  const video: Record<string, boolean> = {};
  const videoHardware: Record<string, boolean> = {};
  const audio: Record<string, boolean> = {};
  const hasVideoEncoder =
    probe.hasVideoEncoder ??
    (probe.isVideoConfigSupported !== undefined
      ? true
      : typeof window !== "undefined" &&
        typeof (window as unknown as { VideoEncoder?: unknown })
          .VideoEncoder === "function");
  const hasAudioEncoder =
    probe.hasAudioEncoder ??
    (probe.isAudioConfigSupported !== undefined
      ? true
      : typeof window !== "undefined" &&
        typeof (window as unknown as { AudioEncoder?: unknown })
          .AudioEncoder === "function");
  if (hasVideoEncoder) {
    const isSupported = probe.isVideoConfigSupported ?? defaultVideoProbe;
    for (const candidate of WEBCODECS_VIDEO_CANDIDATES) {
      const base = {
        codec: candidate.codec,
        width: 1920,
        height: 1080,
        bitrate: 8_000_000,
        framerate: 30,
      };
      let hardware = false;
      let supported = false;
      try {
        const result = await isSupported({
          ...base,
          hardwareAcceleration: "prefer-hardware",
        });
        hardware = result.supported;
        supported = result.supported;
      } catch {
        hardware = false;
        supported = false;
      }
      if (!supported) {
        try {
          const result = await isSupported(base);
          supported = result.supported;
        } catch {
          supported = false;
        }
      }
      video[candidate.codec] = supported;
      videoHardware[candidate.codec] = hardware;
    }
  }
  if (hasAudioEncoder) {
    const isSupported = probe.isAudioConfigSupported ?? defaultAudioProbe;
    for (const candidate of WEBCODECS_AUDIO_CANDIDATES) {
      try {
        const result = await isSupported({
          codec: candidate.codec,
          sampleRate: 48_000,
          numberOfChannels: 2,
          bitrate: 128_000,
        });
        audio[candidate.codec] = result.supported;
      } catch {
        audio[candidate.codec] = false;
      }
    }
  }
  return {
    pair: chooseWebCodecsPair(video, audio, videoHardware),
    video,
    audio,
  };
}

/** Human label for a pair, e.g. "H.264 + AAC → MP4". */
export function webCodecsPairLabel(pair: WebCodecsPair): string {
  const video =
    pair.videoKind === "h264" ? "H.264" : pair.videoKind.toUpperCase();
  const audio = pair.audioKind === "aac" ? "AAC" : "Opus";
  return `${video} + ${audio} → ${pair.container.toUpperCase()}`;
}

/** Short codec label for the result panel, e.g. "H.264". */
export function webCodecsVideoLabel(pair: WebCodecsPair): string {
  return pair.videoKind === "h264" ? "H.264" : pair.videoKind.toUpperCase();
}

/** Short audio label for the result panel, e.g. "AAC". */
export function webCodecsAudioLabel(pair: WebCodecsPair): string {
  return pair.audioKind === "aac" ? "AAC" : "Opus";
}

/** Thrown when the WebCodecs encode itself fails — the job falls
 * back to the MediaRecorder path instead of failing the export. */
export class WebCodecsFailedError extends Error {}

// ---- Device defaults (crash-safety on phones) ------------------------------

/** `navigator.deviceMemory` is 4 GB or less — a phone-class device. */
export function isLowMemoryDevice(deviceMemory: number | undefined): boolean {
  return deviceMemory !== undefined && deviceMemory <= 4;
}

/**
 * Default preset for this device: the light Draft (720p) preset
 * when the device reports ≤ 4 GB RAM or the viewport is phone-
 * narrow (≤ 480 px); otherwise the 1080p default. This is a
 * default, not a lock — every preset stays one tap away. Pure
 * (the values are injected) so tests can drive it.
 */
export function pickDefaultPresetId(
  deviceMemory: number | undefined,
  viewportWidth: number,
): string {
  if (isLowMemoryDevice(deviceMemory) || viewportWidth <= 480)
    return "draft-720p";
  return "youtube-1080p";
}

/** Read the real device values (guarded for SSR/tests). */
export function deviceDefaults(): {
  deviceMemory: number | undefined;
  viewportWidth: number;
} {
  const deviceMemory =
    typeof navigator !== "undefined"
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const viewportWidth =
    typeof window !== "undefined" ? window.innerWidth : 1920;
  return { deviceMemory, viewportWidth };
}
