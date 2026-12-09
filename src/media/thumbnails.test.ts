/**
 * Filmstrip thumbnail tests (Step 7).
 *
 * `thumbnailTimesUs` is pure and tested exactly. `captureThumbnails`
 * is tested with stub `<video>` / `<img>` / canvas elements (the
 * stubs fire `loadedmetadata` / `seeked` / `load` immediately on
 * listener registration, the same pattern as `metadata.test.ts`) —
 * no real decoding runs in jsdom.
 */

import { describe, expect, it } from "vitest";
import { captureThumbnails, thumbnailTimesUs } from "./thumbnails";
import type { ThumbnailDeps } from "./thumbnails";

describe("thumbnailTimesUs", () => {
  it("is one frame per second from 0", () => {
    expect(thumbnailTimesUs(5_000_000)).toEqual([
      0, 1_000_000, 2_000_000, 3_000_000, 4_000_000,
    ]);
  });

  it("stops at the duration (no frame at exactly the end)", () => {
    expect(thumbnailTimesUs(3_000_000)).toEqual([0, 1_000_000, 2_000_000]);
  });

  it("caps at the max frame count", () => {
    expect(thumbnailTimesUs(300_000_000, 1_000_000, 3)).toEqual([
      0, 1_000_000, 2_000_000,
    ]);
  });

  it("accepts a custom interval", () => {
    expect(thumbnailTimesUs(5_000_000, 2_000_000)).toEqual([
      0, 2_000_000, 4_000_000,
    ]);
  });

  it("returns no frames for a zero or non-finite duration", () => {
    expect(thumbnailTimesUs(0)).toEqual([]);
    expect(thumbnailTimesUs(-100)).toEqual([]);
    expect(thumbnailTimesUs(Number.NaN)).toEqual([]);
    expect(thumbnailTimesUs(Number.POSITIVE_INFINITY)).toEqual([]);
  });
});

type Listener = () => void;

function stubMediaElement(
  extra: Record<string, unknown>,
): HTMLElement & { currentTime: number; videoWidth: number; videoHeight: number } {
  const listeners = new Map<string, Listener[]>();
  const element = {
    preload: "",
    src: "",
    currentTime: 0,
    videoWidth: 1280,
    videoHeight: 720,
    naturalWidth: 1920,
    naturalHeight: 1080,
    addEventListener: (type: string, cb: Listener) => {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
      // Fire immediately, as the existing metadata tests do. A
      // playing video fires `timeupdate` repeatedly, so fire it
      // three times — the warm-up waits for three ticks.
      if (type === "timeupdate") {
        cb();
        cb();
        cb();
      } else {
        cb();
      }
    },
    removeEventListener: () => undefined,
    ...extra,
  } as unknown as HTMLElement & {
    currentTime: number;
    videoWidth: number;
    videoHeight: number;
  };
  return element;
}

function stubCanvas(): HTMLCanvasElement {
  const drawn: string[] = [];
  return {
    width: 96,
    height: 54,
    getContext: () => ({
      drawImage: () => {
        drawn.push("drawImage");
      },
    }),
    toBlob: (cb: (blob: Blob | null) => void) => {
      cb(new Blob(["thumb"], { type: "image/jpeg" }));
    },
    __drawn: drawn,
  } as unknown as HTMLCanvasElement;
}

describe("captureThumbnails", () => {
  it("captures one frame per second of video, progressively", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const seen: number[] = [];
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () =>
        stubMediaElement({}) as unknown as HTMLVideoElement,
      createCanvas: () => stubCanvas(),
    };
    const frames = await captureThumbnails(file, "video", 3_000_000, (frame) => {
      seen.push(frame.timeUs);
    }, { deps });
    expect(frames).toHaveLength(3);
    expect(seen).toEqual([0, 1_000_000, 2_000_000]);
    expect(frames[0]?.canvas.width).toBe(96);
    expect(frames[0]?.blob.type).toBe("image/jpeg");
  });

  it("forces a seek for the first frame so it is decoded before drawing", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const video = stubMediaElement({}) as unknown as HTMLVideoElement;
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () => video,
      createCanvas: () => stubCanvas(),
    };
    const frames = await captureThumbnails(file, "video", 1_000_000, () => undefined, {
      deps,
    });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.timeUs).toBe(0);
    // The first frame's planned time is 0, but the video was already
    // at 0 — the capture nudges the seek to 1 ms so a real seek
    // happens and the frame is decoded (the same 30 fps frame).
    expect(video.currentTime).toBeCloseTo(0.001, 5);
  });

  it("warms the video up by playing it muted briefly before capturing", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    let played = 0;
    let paused = 0;
    const video = stubMediaElement({
      play: () => {
        played += 1;
        return Promise.resolve();
      },
      pause: () => {
        paused += 1;
      },
    }) as unknown as HTMLVideoElement;
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () => video,
      createCanvas: () => stubCanvas(),
    };
    const frames = await captureThumbnails(file, "video", 1_000_000, () => undefined, {
      deps,
    });
    expect(frames).toHaveLength(1);
    expect(played).toBe(1);
    expect(paused).toBe(1);
    expect(video.muted).toBe(true);
  });

  it("skips the warm-up when the video has no play method", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const video = stubMediaElement({}) as unknown as HTMLVideoElement;
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () => video,
      createCanvas: () => stubCanvas(),
    };
    const frames = await captureThumbnails(file, "video", 1_000_000, () => undefined, {
      deps,
    });
    expect(frames).toHaveLength(1);
  });

  it("captures exactly one frame for an image", async () => {
    const file = new File(["image"], "photo.png", { type: "image/png" });
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createImageElement: () =>
        stubMediaElement({}) as unknown as HTMLImageElement,
      createCanvas: () => stubCanvas(),
    };
    const frames = await captureThumbnails(file, "image", 5_000_000, () => undefined, {
      deps,
    });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.timeUs).toBe(0);
  });

  it("reports progress per frame", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const progress: Array<{ done: number; total: number }> = [];
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () =>
        stubMediaElement({}) as unknown as HTMLVideoElement,
      createCanvas: () => stubCanvas(),
    };
    await captureThumbnails(file, "video", 2_000_000, () => undefined, {
      deps,
      onProgress: (p) => progress.push({ ...p }),
    });
    expect(progress).toEqual([
      { done: 1, total: 2 },
      { done: 2, total: 2 },
    ]);
  });

  it("aborts mid-capture when the signal fires", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const controller = new AbortController();
    const deps: ThumbnailDeps = {
      createObjectUrl: () => "blob:test",
      revokeObjectUrl: () => undefined,
      createVideoElement: () =>
        stubMediaElement({}) as unknown as HTMLVideoElement,
      createCanvas: () => stubCanvas(),
    };
    await expect(
      captureThumbnails(file, "video", 5_000_000, () => controller.abort(), {
        deps,
        signal: controller.signal,
      }),
    ).rejects.toThrow("Thumbnail capture cancelled");
  });

  it("returns no frames for a zero duration", async () => {
    const file = new File(["video"], "clip.webm", { type: "video/webm" });
    const frames = await captureThumbnails(file, "video", 0, () => undefined, {
      deps: {},
    });
    expect(frames).toEqual([]);
  });
});
