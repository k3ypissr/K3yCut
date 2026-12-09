/**
 * Preview proxy tests (Step 7).
 *
 * Eligibility (`isProxyCandidate`) and the 720p downscale math are
 * pure and tested exactly. `captureProxyPreview` is tested with stub
 * elements — a non-candidate returns null without touching the DOM,
 * a 4K candidate returns a 1280×720 preview.
 */

import { describe, expect, it } from "vitest";
import {
  captureProxyPreview,
  isProxyCandidate,
  proxyPreviewSize,
} from "./proxy";
import type { ProxyDeps } from "./proxy";
import type { Asset } from "../project/types";

function asset(partial: Partial<Asset>): Asset {
  return {
    id: "a1",
    sourcePath: "clip.mp4",
    sha256: null,
    mediaType: "video",
    durationUs: 10_000_000,
    width: 1920,
    height: 1080,
    proxyPath: null,
    waveformCacheKey: null,
    codec: null,
    fps: null,
    audioChannels: null,
    sampleRate: null,
    fileSizeBytes: null,
    offline: false,
    isSample: false,
    ...partial,
  };
}

describe("isProxyCandidate", () => {
  it("4K-or-wider video is a candidate", () => {
    expect(isProxyCandidate(asset({ width: 3840, height: 2160 }))).toBe(true);
    expect(isProxyCandidate(asset({ width: 4096, height: 2160 }))).toBe(true);
  });

  it("1080p H.264 is not a candidate", () => {
    expect(isProxyCandidate(asset({ width: 1920, height: 1080, codec: "H.264" }))).toBe(false);
  });

  it("1080p H.265 is a candidate (decode-heavy codec)", () => {
    expect(isProxyCandidate(asset({ width: 1920, height: 1080, codec: "H.265" }))).toBe(true);
    expect(isProxyCandidate(asset({ width: 1920, height: 1080, codec: "H.265 + AAC" }))).toBe(true);
  });

  it("audio and images are never candidates", () => {
    expect(isProxyCandidate(asset({ mediaType: "audio", width: null, height: null }))).toBe(false);
    expect(isProxyCandidate(asset({ mediaType: "image", width: 3840, height: 2160 }))).toBe(false);
  });

  it("unknown width is not a candidate", () => {
    expect(isProxyCandidate(asset({ width: null, height: null }))).toBe(false);
  });
});

describe("proxyPreviewSize", () => {
  it("4K 16:9 downscales to exactly 1280×720", () => {
    expect(proxyPreviewSize(3840, 2160)).toEqual({ width: 1280, height: 720 });
  });

  it("wider than 16:9 fits the width, height follows aspect", () => {
    expect(proxyPreviewSize(4096, 2160)).toEqual({ width: 1280, height: 675 });
  });

  it("smaller frames are never upscaled", () => {
    expect(proxyPreviewSize(720, 480)).toEqual({ width: 720, height: 480 });
    expect(proxyPreviewSize(1280, 720)).toEqual({ width: 1280, height: 720 });
  });
});

describe("captureProxyPreview", () => {
  it("returns null for a non-candidate without touching the DOM", async () => {
    const file = new File(["video"], "clip.mp4", { type: "video/mp4" });
    const result = await captureProxyPreview(file, asset({ width: 1920, height: 1080 }), {
      createVideoElement: () => {
        throw new Error("must not be called for a non-candidate");
      },
    });
    expect(result).toBeNull();
  });

  it("captures a 1280×720 preview for a 4K candidate", async () => {
    const file = new File(["video"], "clip4k.mp4", { type: "video/mp4" });
    const video = {
      preload: "",
      src: "",
      currentTime: 0,
      videoWidth: 3840,
      videoHeight: 2160,
      addEventListener: (_type: string, cb: () => void) => cb(),
      removeEventListener: () => undefined,
    } as unknown as HTMLVideoElement;
    const deps: ProxyDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () => video,
      createCanvas: () =>
        ({
          width: 1280,
          height: 720,
          getContext: () => ({ drawImage: () => undefined }),
          toBlob: (cb: (blob: Blob | null) => void) => {
            cb(new Blob(["proxy"], { type: "image/jpeg" }));
          },
        }) as unknown as HTMLCanvasElement,
    };
    const result = await captureProxyPreview(
      file,
      asset({ width: 3840, height: 2160, durationUs: 10_000_000 }),
      deps,
    );
    expect(result?.width).toBe(1280);
    expect(result?.height).toBe(720);
    expect(result?.blob.type).toBe("image/jpeg");
  });
});
