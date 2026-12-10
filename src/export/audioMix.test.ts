import { describe, expect, it } from "vitest";
import { encodeWav, mixPlan, renderOfflineMix } from "./audioMix";
import type { AudioBufferLike } from "./audioMix";
import { buildEmptyProject } from "../project/seed";
import type { Project } from "../project/types";

/** jsdom's Blob has no arrayBuffer() — read it via FileReader. */
function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("FileReader failed"));
    reader.readAsArrayBuffer(blob);
  });
}

function fakeBuffer(
  channels: number,
  frames: number,
  sampleRate: number,
): AudioBufferLike {
  const data = Array.from({ length: channels }, () =>
    new Float32Array(frames).fill(0.5),
  );
  return {
    numberOfChannels: channels,
    length: frames,
    sampleRate,
    getChannelData: (channel: number) =>
      data[channel] ?? new Float32Array(frames),
  };
}

describe("encodeWav", () => {
  it("writes a valid RIFF/WAVE header for stereo 48 kHz", async () => {
    const blob = encodeWav(fakeBuffer(2, 48_000, 48_000));
    expect(blob.type).toBe("audio/wav");
    expect(blob.size).toBe(44 + 48_000 * 2 * 2);
    const bytes = new Uint8Array(await blobToArrayBuffer(blob));
    const text = (offset: number, length: number): string =>
      String.fromCharCode(...bytes.slice(offset, offset + length));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 4)).toBe("WAVE");
    expect(text(12, 4)).toBe("fmt ");
    expect(text(36, 4)).toBe("data");
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2); // stereo
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint16(34, true)).toBe(16);
    // 0.5 amplitude → 16383/16384 in 16-bit.
    expect(view.getInt16(44, true)).toBe(16384);
  });

  it("clips samples to [-1, 1]", async () => {
    const buffer = fakeBuffer(1, 2, 8000);
    const data = buffer.getChannelData(0);
    data[0] = 2;
    data[1] = -2;
    const blob = encodeWav(buffer);
    const view = new DataView(await blobToArrayBuffer(blob));
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32767);
  });
});

describe("mixPlan", () => {
  it("offsets segments relative to the export range start", () => {
    const project: Project = buildEmptyProject();
    const asset = {
      id: "asset-audio",
      sourcePath: "audio.wav",
      sha256: null,
      mediaType: "audio" as const,
      durationUs: 10_000_000,
      width: null,
      height: null,
      proxyPath: null,
      waveformCacheKey: null,
    };
    project.assets.push(asset);
    const a1 = project.tracks.find((t) => t.id === "A1");
    a1?.clips.push({
      id: "clip-a1",
      assetId: "asset-audio",
      name: "Audio",
      timelineStartUs: 2_000_000,
      timelineDurationUs: 4_000_000,
      sourceInUs: 500_000,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 1,
    });
    const plan = mixPlan(project, 1_000_000, 8_000_000);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.whenSec).toBe(1);
    expect(plan[0]?.offsetSec).toBe(0.5);
    expect(plan[0]?.durationSec).toBe(4);
  });

  it("returns no segments for a range with no audio", () => {
    expect(mixPlan(buildEmptyProject(), 0, 5_000_000)).toEqual([]);
  });

  it("skips muted tracks", () => {
    const project: Project = buildEmptyProject();
    project.assets.push({
      id: "asset-audio",
      sourcePath: "audio.wav",
      sha256: null,
      mediaType: "audio",
      durationUs: 10_000_000,
      width: null,
      height: null,
      proxyPath: null,
      waveformCacheKey: null,
    });
    const a1 = project.tracks.find((t) => t.id === "A1");
    if (a1 !== undefined) a1.muted = true;
    a1?.clips.push({
      id: "clip-a1",
      assetId: "asset-audio",
      name: "Audio",
      timelineStartUs: 0,
      timelineDurationUs: 4_000_000,
      sourceInUs: 0,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 1,
    });
    expect(mixPlan(project, 0, 5_000_000)).toEqual([]);
  });

  it("passes the reverse flag through for reversed clips", () => {
    const project: Project = buildEmptyProject();
    project.assets.push({
      id: "asset-audio",
      sourcePath: "audio.wav",
      sha256: null,
      mediaType: "audio",
      durationUs: 10_000_000,
      width: null,
      height: null,
      proxyPath: null,
      waveformCacheKey: null,
    });
    const a1 = project.tracks.find((t) => t.id === "A1");
    a1?.clips.push({
      id: "clip-a1",
      assetId: "asset-audio",
      name: "Audio",
      timelineStartUs: 0,
      timelineDurationUs: 4_000_000,
      sourceInUs: 0,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 1,
      reverse: true,
    });
    const plan = mixPlan(project, 0, 5_000_000);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.reverse).toBe(true);
  });
});

describe("renderOfflineMix with reversed clips", () => {
  it("schedules the time-reversed buffer for a reversed clip", async () => {
    // jsdom's Blob has no arrayBuffer() — polyfill it (same
    // workaround as blobToArrayBuffer above).
    if (typeof Blob.prototype.arrayBuffer !== "function") {
      Blob.prototype.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
        return blobToArrayBuffer(this);
      };
    }
    // Decoded buffer: mono 8 s at 48 kHz, channel data is a ramp so
    // the reversed copy is distinguishable from the original.
    const frames = 8 * 48_000;
    const decodedData = new Float32Array(frames);
    for (let i = 0; i < frames; i++) decodedData[i] = i / frames;
    const decoded = {
      numberOfChannels: 1,
      length: frames,
      sampleRate: 48_000,
      duration: 8,
      getChannelData: () => decodedData,
    };
    const created: Array<{ data: Float32Array }> = [];
    const starts: Array<{
      when: number;
      offset: number;
      duration: number;
      buffer: unknown;
    }> = [];
    const fakeCtx = {
      destination: {},
      decodeAudioData: async () => decoded,
      createBuffer: (ch: number, len: number, rate: number) => {
        const data = new Float32Array(len);
        created.push({ data });
        return {
          numberOfChannels: ch,
          length: len,
          sampleRate: rate,
          duration: len / rate,
          getChannelData: () => data,
        };
      },
      createBufferSource: () => {
        const src: {
          buffer: unknown;
          connect: () => void;
          start: (w: number, o: number, d: number) => void;
        } = {
          buffer: null,
          connect: () => undefined,
          start: (when, offset, duration) => {
            starts.push({ when, offset, duration, buffer: src.buffer });
          },
        };
        return src;
      },
      startRendering: async () => decoded,
    };
    const project: Project = buildEmptyProject();
    project.assets.push({
      id: "asset-audio",
      sourcePath: "audio.wav",
      sha256: null,
      mediaType: "audio",
      durationUs: 8_000_000,
      width: null,
      height: null,
      proxyPath: null,
      waveformCacheKey: null,
    });
    const a1 = project.tracks.find((t) => t.id === "A1");
    a1?.clips.push({
      id: "clip-a1",
      assetId: "asset-audio",
      name: "Audio",
      timelineStartUs: 1_500_000,
      timelineDurationUs: 8_000_000,
      sourceInUs: 0,
      speedCurve: [],
      transform: {
        x: 0,
        y: 0,
        scale: 100,
        rotation: 0,
        anchorX: 960,
        anchorY: 540,
      },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: 1,
      reverse: true,
    });
    const result = await renderOfflineMix(project, 0, 10_000_000, {
      getFile: () => new File([new Uint8Array([0])], "audio.wav"),
      createOfflineContext: () => fakeCtx as unknown as OfflineAudioContext,
    });
    expect(result).not.toBeNull();
    expect(result?.skipped).toEqual([]);
    expect(starts).toHaveLength(1);
    // Reversed clip starting at 1.5 s: source time at the slice
    // start is 8 s, so the reversed buffer starts at 8 - 8 = 0 s
    // and runs the full 8 s — the old code scheduled the forward
    // buffer at offset 8 s, which is past the end (silence).
    expect(starts[0]?.when).toBe(1.5);
    expect(starts[0]?.offset).toBe(0);
    expect(starts[0]?.duration).toBe(8);
    // The scheduled buffer is the reversed copy, not the decoded one.
    expect(starts[0]?.buffer).not.toBe(decoded);
    expect(created).toHaveLength(1);
    expect(created[0]?.data[0]).toBeCloseTo(decodedData[frames - 1], 6);
    expect(created[0]?.data[frames - 1]).toBeCloseTo(decodedData[0], 6);
  });
});
