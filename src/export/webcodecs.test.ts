import { describe, expect, it } from "vitest";
import {
  chooseWebCodecsPair,
  isLowMemoryDevice,
  pickDefaultPresetId,
  probeWebCodecsSupport,
  webCodecsPairLabel,
} from "./webcodecs";

describe("chooseWebCodecsPair", () => {
  it("prefers H.264 + AAC → MP4 when both are supported", () => {
    const pair = chooseWebCodecsPair(
      { "avc1.640028": true, "vp09.00.10.08": true, vp8: true },
      { "mp4a.40.2": true, opus: true },
      { "avc1.640028": true },
    );
    expect(pair).toEqual({
      videoCodec: "avc1.640028",
      videoKind: "h264",
      audioCodec: "mp4a.40.2",
      audioKind: "aac",
      container: "mp4",
      hardware: true,
    });
    expect(webCodecsPairLabel(pair!)).toBe("H.264 + AAC → MP4");
  });

  it("falls to VP9 + Opus → WebM when H.264 or AAC is missing", () => {
    expect(
      chooseWebCodecsPair(
        { "avc1.640028": false, "vp09.00.10.08": true },
        { "mp4a.40.2": true, opus: true },
      ),
    ).toEqual({
      videoCodec: "vp09.00.10.08",
      videoKind: "vp9",
      audioCodec: "opus",
      audioKind: "opus",
      container: "webm",
      hardware: false,
    });
    // H.264 video with no AAC must not pair with Opus (MP4/Opus).
    expect(
      chooseWebCodecsPair(
        { "avc1.640028": true, "vp09.00.10.08": false },
        { "mp4a.40.2": false, opus: true },
      ),
    ).toBeNull();
  });

  it("falls to VP8 when VP9 is missing, and null when nothing pairs", () => {
    expect(
      chooseWebCodecsPair(
        { "vp09.00.10.08": false, vp8: true },
        { "mp4a.40.2": false, opus: true },
      ),
    ).toMatchObject({ videoKind: "vp8", container: "webm" });
    expect(chooseWebCodecsPair({}, {})).toBeNull();
    expect(
      chooseWebCodecsPair({ "vp09.00.10.08": true }, { opus: false }),
    ).toBeNull();
  });
});

describe("probeWebCodecsSupport", () => {
  it("returns the best pair from injected probes and treats throws as unsupported", async () => {
    const support = await probeWebCodecsSupport({
      isVideoConfigSupported: async (config) => {
        if (config.codec === "avc1.640028") throw new Error("nope");
        return { supported: config.codec === "vp09.00.10.08" };
      },
      isAudioConfigSupported: async () => ({ supported: true }),
    });
    expect(support.pair?.videoKind).toBe("vp9");
    expect(support.pair?.hardware).toBe(true);
    expect(support.video["avc1.640028"]).toBe(false);
  });

  it("returns a null pair when there is no encoder at all", async () => {
    const support = await probeWebCodecsSupport({
      hasVideoEncoder: false,
      hasAudioEncoder: false,
    });
    expect(support.pair).toBeNull();
  });
});

describe("device defaults", () => {
  it("low memory (≤ 4 GB) picks the Draft preset", () => {
    expect(isLowMemoryDevice(4)).toBe(true);
    expect(isLowMemoryDevice(8)).toBe(false);
    expect(isLowMemoryDevice(undefined)).toBe(false);
    expect(pickDefaultPresetId(2, 1920)).toBe("draft-720p");
    expect(pickDefaultPresetId(8, 1920)).toBe("youtube-1080p");
  });

  it("a phone-narrow viewport picks the Draft preset even with unknown memory", () => {
    expect(pickDefaultPresetId(undefined, 360)).toBe("draft-720p");
    expect(pickDefaultPresetId(undefined, 1280)).toBe("youtube-1080p");
  });
});
