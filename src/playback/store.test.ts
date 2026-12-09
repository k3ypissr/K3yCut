import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_STATS, usePlaybackStore } from "./store";

describe("playback store", () => {
  beforeEach(() => {
    usePlaybackStore.setState({
      playheadUs: 0,
      playing: false,
      rate: 0,
      inUs: null,
      outUs: null,
      loop: false,
      aspect: "16:9",
      fillMode: "blur",
      seekNonce: 0,
      stats: { ...EMPTY_STATS, audioSkipped: [] },
    });
  });

  it("seekTo moves the playhead and bumps the seek nonce", () => {
    const before = usePlaybackStore.getState().seekNonce;
    usePlaybackStore.getState().seekTo(2_500_000);
    const state = usePlaybackStore.getState();
    expect(state.playheadUs).toBe(2_500_000);
    expect(state.seekNonce).toBe(before + 1);
  });

  it("setPlayhead does not bump the seek nonce (engine's own advance)", () => {
    const before = usePlaybackStore.getState().seekNonce;
    usePlaybackStore.getState().setPlayhead(1_000_000);
    expect(usePlaybackStore.getState().seekNonce).toBe(before);
  });

  it("setPlaying(true) starts at 1x, setPlaying(false) stops the rate", () => {
    const store = usePlaybackStore.getState();
    store.setPlaying(true);
    expect(usePlaybackStore.getState().playing).toBe(true);
    expect(usePlaybackStore.getState().rate).toBe(1);
    usePlaybackStore.getState().setPlaying(false);
    expect(usePlaybackStore.getState().playing).toBe(false);
    expect(usePlaybackStore.getState().rate).toBe(0);
  });

  it("shuttle J/K/L cycles the rate", () => {
    const store = usePlaybackStore.getState();
    store.shuttle("l");
    expect(usePlaybackStore.getState().rate).toBe(1);
    expect(usePlaybackStore.getState().playing).toBe(true);
    usePlaybackStore.getState().shuttle("l");
    expect(usePlaybackStore.getState().rate).toBe(2);
    usePlaybackStore.getState().shuttle("j");
    expect(usePlaybackStore.getState().rate).toBe(-1);
    usePlaybackStore.getState().shuttle("k");
    expect(usePlaybackStore.getState().rate).toBe(0);
    expect(usePlaybackStore.getState().playing).toBe(false);
  });

  it("in/out points clear each other when they cross", () => {
    const store = usePlaybackStore.getState();
    store.setInPoint(10_000_000);
    store.setOutPoint(5_000_000);
    const state = usePlaybackStore.getState();
    expect(state.outUs).toBe(5_000_000);
    expect(state.inUs).toBeNull();
    usePlaybackStore.getState().setOutPoint(20_000_000);
    usePlaybackStore.getState().setInPoint(25_000_000);
    expect(usePlaybackStore.getState().inUs).toBe(25_000_000);
    expect(usePlaybackStore.getState().outUs).toBeNull();
  });

  it("clearInOut and toggleLoop", () => {
    const store = usePlaybackStore.getState();
    store.setInPoint(1_000_000);
    store.setOutPoint(2_000_000);
    store.toggleLoop();
    expect(usePlaybackStore.getState().loop).toBe(true);
    usePlaybackStore.getState().clearInOut();
    expect(usePlaybackStore.getState().inUs).toBeNull();
    expect(usePlaybackStore.getState().outUs).toBeNull();
  });

  it("updateStats merges, resetStats clears", () => {
    usePlaybackStore.getState().updateStats({ droppedFrames: 7, clockKind: "audio" });
    const state = usePlaybackStore.getState();
    expect(state.stats.droppedFrames).toBe(7);
    expect(state.stats.clockKind).toBe("audio");
    expect(state.stats.framesPresented).toBe(0);
    usePlaybackStore.getState().resetStats();
    expect(usePlaybackStore.getState().stats).toEqual(EMPTY_STATS);
  });
});
