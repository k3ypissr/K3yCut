import { describe, expect, it } from "vitest";
import {
  EXPORT_PRESETS,
  MIME_TYPE_CANDIDATES,
  containerForMimeType,
  mimeTypeLabel,
  pickMimeType,
  presetById,
  probeExportCapabilities,
  videoBitrateFor,
} from "./presets";

describe("export presets", () => {
  it("defines the five spec presets plus the Draft preset (fix round 7)", () => {
    expect(EXPORT_PRESETS.map((p) => p.id)).toEqual([
      "draft-720p",
      "youtube-1080p",
      "youtube-4k",
      "vertical-9x16",
      "gif",
      "audio-only",
    ]);
  });

  it("Draft 720p is 1280×720 at a lower bitrate than 1080p", () => {
    const preset = presetById("draft-720p");
    expect(preset?.width).toBe(1280);
    expect(preset?.height).toBe(720);
    expect(preset?.videoBitsPerSecond).toBeLessThan(
      presetById("youtube-1080p")?.videoBitsPerSecond ?? 0,
    );
  });

  it("YouTube 1080p is 1920×1080 at 30 fps", () => {
    const preset = presetById("youtube-1080p");
    expect(preset?.width).toBe(1920);
    expect(preset?.height).toBe(1080);
    expect(preset?.fps).toBe(30);
    expect(preset?.available).toBe(true);
  });

  it("4K is 3840×2160 with a higher bitrate than 1080p", () => {
    const p4k = presetById("youtube-4k");
    const p1080 = presetById("youtube-1080p");
    expect(p4k?.width).toBe(3840);
    expect(p4k?.height).toBe(2160);
    expect(p4k?.videoBitsPerSecond).toBeGreaterThan(
      p1080?.videoBitsPerSecond ?? 0,
    );
  });

  it("9:16 is portrait 1080×1920", () => {
    const preset = presetById("vertical-9x16");
    expect(preset?.width).toBe(1080);
    expect(preset?.height).toBe(1920);
  });

  it("GIF is unavailable with an honest reason — never faked", () => {
    const preset = presetById("gif");
    expect(preset?.available).toBe(false);
    expect(preset?.unavailableReason).toMatch(/encoder/i);
    expect(preset?.unavailableReason).toMatch(/coming later/i);
  });

  it("audio-only is a WAV export (no video size)", () => {
    const preset = presetById("audio-only");
    expect(preset?.kind).toBe("audio-only");
    expect(preset?.available).toBe(true);
  });

  it("quality scales the bitrate (low 0.5×, high 2×)", () => {
    const preset = presetById("youtube-1080p");
    if (preset === undefined) throw new Error("preset missing");
    expect(videoBitrateFor(preset, "low")).toBe(4_000_000);
    expect(videoBitrateFor(preset, "medium")).toBe(8_000_000);
    expect(videoBitrateFor(preset, "high")).toBe(16_000_000);
  });
});

describe("mime type probing", () => {
  it("prefers MP4 when the browser offers it", () => {
    const picked = pickMimeType(() => true);
    expect(picked).toBe(MIME_TYPE_CANDIDATES[0]);
  });

  it("falls back to WebM VP9 when MP4 is not offered", () => {
    const picked = pickMimeType((mime) => !mime.startsWith("video/mp4"));
    expect(picked).toBe("video/webm;codecs=vp9,opus");
  });

  it("falls back to bare WebM when no codec mime type is offered", () => {
    const picked = pickMimeType((mime) => mime === "video/webm");
    expect(picked).toBe("video/webm");
  });

  it("returns null when nothing is supported", () => {
    expect(pickMimeType(() => false)).toBeNull();
  });

  it("containerForMimeType never claims MP4 for a WebM mime type", () => {
    expect(containerForMimeType("video/webm;codecs=vp9,opus")).toBe("webm");
    expect(containerForMimeType("video/mp4")).toBe("mp4");
  });

  it("labels mime types honestly", () => {
    expect(mimeTypeLabel("video/webm;codecs=vp9,opus")).toBe(
      "WebM (VP9 + Opus)",
    );
    expect(mimeTypeLabel('video/mp4;codecs="avc1.640028,mp4a.40.2"')).toBe(
      "MP4 (H.264 + AAC)",
    );
  });

  it("probeExportCapabilities reports an unsupported browser honestly", () => {
    const caps = probeExportCapabilities({
      hasMediaRecorder: false,
      hasCanvasCaptureStream: false,
      hasOfflineAudioContext: false,
      hasVideoEncoder: false,
    });
    expect(caps.mediaRecorder).toBe(false);
    expect(caps.supportedMimeTypes).toEqual([]);
  });

  it("probeExportCapabilities lists supported mime types in preference order", () => {
    const caps = probeExportCapabilities({
      hasMediaRecorder: true,
      mediaRecorderSupported: (mime) =>
        mime.includes("vp9") || mime === "video/webm",
      hasCanvasCaptureStream: true,
      hasOfflineAudioContext: true,
      hasVideoEncoder: false,
    });
    expect(caps.supportedMimeTypes).toEqual([
      "video/webm;codecs=vp9,opus",
      "video/webm",
    ]);
    expect(caps.webCodecsVideoEncoder).toBe(false);
  });
});
