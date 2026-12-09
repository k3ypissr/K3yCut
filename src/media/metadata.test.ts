/**
 * Metadata probing tests (Step 6).
 *
 * The probe reads HTML media elements, so these tests drive it with
 * fake elements instead of real decoding: each factory returns a
 * `FakeMediaElement` whose `loadedmetadata` / `load` / `error` events
 * the test fires by hand. The codec guess, media-type guess, and
 * formatters are pure functions and are tested directly.
 */

import { describe, expect, it, vi } from "vitest";
import {
  AUDIO_DECODE_MAX_BYTES,
  buildImportedAsset,
  formatAssetMeta,
  formatDurationLabel,
  formatFileSize,
  formatResolution,
  guessCodec,
  guessMediaType,
  probeMediaFile,
} from "./metadata";
import type { ProbeDeps } from "./metadata";

class FakeMediaElement {
  preload = "";
  src = "";
  duration = 0;
  videoWidth = 0;
  videoHeight = 0;
  naturalWidth = 0;
  naturalHeight = 0;
  private listeners = new Map<string, Array<() => void>>();

  addEventListener(type: string, callback: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(callback);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, callback: () => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((entry) => entry !== callback),
    );
  }

  fire(type: string): void {
    for (const callback of this.listeners.get(type) ?? []) callback();
  }
}

function makeFile(name: string, type: string, size = 1024): File {
  const file = new File(["x".repeat(16)], name, { type });
  // File sizes are read-only; override the reported size for tests
  // that need a specific size (e.g. the decode cap) without
  // allocating that many bytes.
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function stubUrls(): { deps: ProbeDeps; revoked: string[] } {
  const revoked: string[] = [];
  const deps: ProbeDeps = {
    createObjectUrl: () => "blob:test",
    revokeObjectUrl: (url) => {
      revoked.push(url);
    },
  };
  return { deps, revoked };
}

describe("guessMediaType", () => {
  it("trusts the MIME type first", () => {
    expect(guessMediaType({ name: "a.bin", type: "video/mp4" })).toBe("video");
    expect(guessMediaType({ name: "a.bin", type: "audio/mpeg" })).toBe("audio");
    expect(guessMediaType({ name: "a.bin", type: "image/png" })).toBe("image");
  });

  it("falls back to the extension when the MIME type is empty", () => {
    expect(guessMediaType({ name: "clip.MP4", type: "" })).toBe("video");
    expect(guessMediaType({ name: "song.flac", type: "" })).toBe("audio");
    expect(guessMediaType({ name: "photo.webp", type: "" })).toBe("image");
  });

  it("returns null for anything that is not media", () => {
    expect(guessMediaType({ name: "notes.txt", type: "text/plain" })).toBeNull();
    expect(guessMediaType({ name: "archive.zip", type: "" })).toBeNull();
    expect(guessMediaType({ name: "noext", type: "" })).toBeNull();
  });
});

describe("guessCodec", () => {
  it("parses the codecs parameter, de-duplicated and joined", () => {
    expect(guessCodec('video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "clip.mp4")).toBe(
      "H.264 + AAC",
    );
    expect(guessCodec('video/webm; codecs="vp09.00.10.08"', "clip.webm")).toBe("VP9");
    expect(guessCodec('video/mp4; codecs="avc1.42E01E, avc1.42E01E"', "clip.mp4")).toBe(
      "H.264",
    );
  });

  it("falls back to MIME type, then extension", () => {
    expect(guessCodec("video/mp4", "clip.mp4")).toBe("H.264");
    expect(guessCodec("audio/mpeg", "song.mp3")).toBe("MP3");
    expect(guessCodec("audio/wav", "take.wav")).toBe("PCM");
    expect(guessCodec("", "song.flac")).toBe("FLAC");
    expect(guessCodec("", "photo.png")).toBe("PNG");
  });

  it("returns null when nothing can be guessed", () => {
    expect(guessCodec("video/x-msvideo", "clip.avi")).toBeNull();
    expect(guessCodec("", "clip.xyz")).toBeNull();
  });
});

describe("formatters", () => {
  it("formats durations as MM:SS, H:MM:SS past one hour", () => {
    expect(formatDurationLabel(0)).toBe("00:00");
    expect(formatDurationLabel(5_000_000)).toBe("00:05");
    expect(formatDurationLabel(65_000_000)).toBe("01:05");
    expect(formatDurationLabel(3_661_000_000)).toBe("1:01:01");
  });

  it("formats resolution and file size", () => {
    expect(formatResolution(1920, 1080)).toBe("1920×1080");
    expect(formatResolution(null, 1080)).toBeNull();
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(19_000_000)).toBe("18.1 MB");
  });

  it("builds the list-view meta line, skipping unknowns", () => {
    const video = buildImportedAsset(makeFile("a.mp4", "video/mp4", 19_000_000), {
      mediaType: "video",
      durationUs: 5_000_000,
      width: 1280,
      height: 720,
      codec: "H.264",
      fps: null,
      audioChannels: null,
      sampleRate: null,
    });
    expect(formatAssetMeta(video)).toBe("1280×720 · H.264 · 18.1 MB");
    const audio = buildImportedAsset(makeFile("s.mp3", "audio/mpeg", 3_145_728), {
      mediaType: "audio",
      durationUs: 3_000_000,
      width: null,
      height: null,
      codec: "MP3",
      fps: null,
      audioChannels: 2,
      sampleRate: 44100,
    });
    expect(formatAssetMeta(audio)).toBe("MP3 · 2 ch · 44.1 kHz · 3.0 MB");
  });
});

describe("probeMediaFile with mocked elements", () => {
  it("reads video duration + resolution from loadedmetadata", async () => {
    const fake = new FakeMediaElement();
    fake.duration = 5.04;
    fake.videoWidth = 1280;
    fake.videoHeight = 720;
    const { deps } = stubUrls();
    deps.createVideoElement = () => fake as unknown as HTMLVideoElement;
    const promise = probeMediaFile(makeFile("test.mp4", "video/mp4"), deps);
    fake.fire("loadedmetadata");
    await expect(promise).resolves.toEqual({
      mediaType: "video",
      durationUs: 5_040_000,
      width: 1280,
      height: 720,
      codec: "H.264",
      fps: null,
      audioChannels: null,
      sampleRate: null,
    });
  });

  it("rejects a video with no readable duration", async () => {
    const fake = new FakeMediaElement();
    fake.duration = Number.NaN;
    const { deps } = stubUrls();
    deps.createVideoElement = () => fake as unknown as HTMLVideoElement;
    const promise = probeMediaFile(makeFile("broken.mp4", "video/mp4"), deps);
    fake.fire("loadedmetadata");
    await expect(promise).rejects.toThrow(/Could not read a duration/);
  });

  it("rejects when the element errors (corrupt / unsupported)", async () => {
    const fake = new FakeMediaElement();
    const { deps } = stubUrls();
    deps.createVideoElement = () => fake as unknown as HTMLVideoElement;
    const promise = probeMediaFile(makeFile("bad.mp4", "video/mp4"), deps);
    fake.fire("error");
    await expect(promise).rejects.toThrow(/Could not read the file/);
  });

  it("reads audio duration + channels/sample rate via decode", async () => {
    const fake = new FakeMediaElement();
    fake.duration = 3.5;
    const file = makeFile("song.mp3", "audio/mpeg");
    Object.defineProperty(file, "arrayBuffer", {
      value: () => Promise.resolve(new ArrayBuffer(8)),
    });
    const { deps } = stubUrls();
    deps.createAudioElement = () => fake as unknown as HTMLAudioElement;
    deps.createAudioContext = () =>
      ({
        decodeAudioData: () =>
          Promise.resolve({ numberOfChannels: 2, sampleRate: 44100, duration: 3.5 }),
        close: () => Promise.resolve(),
      }) as unknown as AudioContext;
    const promise = probeMediaFile(file, deps);
    fake.fire("loadedmetadata");
    await expect(promise).resolves.toEqual({
      mediaType: "audio",
      durationUs: 3_500_000,
      width: null,
      height: null,
      codec: "MP3",
      fps: null,
      audioChannels: 2,
      sampleRate: 44100,
    });
  });

  it("a failed audio decode still imports with the element duration", async () => {
    const fake = new FakeMediaElement();
    fake.duration = 2;
    const file = makeFile("song.mp3", "audio/mpeg");
    Object.defineProperty(file, "arrayBuffer", {
      value: () => Promise.resolve(new ArrayBuffer(8)),
    });
    const { deps } = stubUrls();
    deps.createAudioElement = () => fake as unknown as HTMLAudioElement;
    deps.createAudioContext = () =>
      ({
        decodeAudioData: () => Promise.reject(new Error("decode failed")),
        close: () => Promise.resolve(),
      }) as unknown as AudioContext;
    const promise = probeMediaFile(file, deps);
    fake.fire("loadedmetadata");
    const result = await promise;
    expect(result.durationUs).toBe(2_000_000);
    expect(result.audioChannels).toBeNull();
    expect(result.sampleRate).toBeNull();
  });

  it("falls back to the decoded duration when the element has none", async () => {
    const fake = new FakeMediaElement();
    fake.duration = Number.NaN;
    const file = makeFile("song.mp3", "audio/mpeg");
    Object.defineProperty(file, "arrayBuffer", {
      value: () => Promise.resolve(new ArrayBuffer(8)),
    });
    const { deps } = stubUrls();
    deps.createAudioElement = () => fake as unknown as HTMLAudioElement;
    deps.createAudioContext = () =>
      ({
        decodeAudioData: () =>
          Promise.resolve({ numberOfChannels: 1, sampleRate: 48000, duration: 4.25 }),
        close: () => Promise.resolve(),
      }) as unknown as AudioContext;
    const promise = probeMediaFile(file, deps);
    fake.fire("loadedmetadata");
    const result = await promise;
    expect(result.durationUs).toBe(4_250_000);
    expect(result.audioChannels).toBe(1);
    expect(result.sampleRate).toBe(48000);
  });

  it("does not decode audio over the size cap", async () => {
    const fake = new FakeMediaElement();
    fake.duration = 60;
    const file = makeFile("huge.mp3", "audio/mpeg", AUDIO_DECODE_MAX_BYTES + 1);
    const { deps } = stubUrls();
    deps.createAudioElement = () => fake as unknown as HTMLAudioElement;
    const createAudioContext = vi.fn(() => null);
    deps.createAudioContext = createAudioContext;
    const promise = probeMediaFile(file, deps);
    fake.fire("loadedmetadata");
    const result = await promise;
    expect(result.durationUs).toBe(60_000_000);
    expect(createAudioContext).not.toHaveBeenCalled();
  });

  it("reads image dimensions and uses the 5 s still duration", async () => {
    const fake = new FakeMediaElement();
    fake.naturalWidth = 1920;
    fake.naturalHeight = 1080;
    const { deps } = stubUrls();
    deps.createImageElement = () => fake as unknown as HTMLImageElement;
    const promise = probeMediaFile(makeFile("still.png", "image/png"), deps);
    fake.fire("load");
    await expect(promise).resolves.toEqual({
      mediaType: "image",
      durationUs: 5_000_000,
      width: 1920,
      height: 1080,
      codec: "PNG",
      fps: null,
      audioChannels: null,
      sampleRate: null,
    });
  });

  it("rejects non-media files", async () => {
    const { deps } = stubUrls();
    await expect(
      probeMediaFile(makeFile("notes.txt", "text/plain"), deps),
    ).rejects.toThrow(/not a video, audio, or image/);
  });

  it("revokes the temporary object URL", async () => {
    const fake = new FakeMediaElement();
    fake.duration = 1;
    fake.videoWidth = 640;
    fake.videoHeight = 360;
    const { deps, revoked } = stubUrls();
    deps.createVideoElement = () => fake as unknown as HTMLVideoElement;
    const promise = probeMediaFile(makeFile("a.mp4", "video/mp4"), deps);
    fake.fire("loadedmetadata");
    await promise;
    expect(revoked).toEqual(["blob:test"]);
  });
});

describe("buildImportedAsset", () => {
  it("builds a store Asset from a file + probe result", () => {
    const file = makeFile("test.mp4", "video/mp4", 12_345);
    const asset = buildImportedAsset(
      file,
      {
        mediaType: "video",
        durationUs: 5_040_000,
        width: 1280,
        height: 720,
        codec: "H.264",
        fps: null,
        audioChannels: null,
        sampleRate: null,
      },
      "asset-fixed-id",
    );
    expect(asset).toEqual({
      id: "asset-fixed-id",
      sourcePath: "test.mp4",
      sha256: null,
      mediaType: "video",
      durationUs: 5_040_000,
      width: 1280,
      height: 720,
      proxyPath: null,
      waveformCacheKey: null,
      codec: "H.264",
      fps: null,
      audioChannels: null,
      sampleRate: null,
      fileSizeBytes: 12_345,
      offline: false,
      isSample: false,
    });
  });
});
