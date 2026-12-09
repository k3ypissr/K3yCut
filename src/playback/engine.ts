/**
 * Playback engine (Step 8, web-only).
 *
 * One rAF loop drives the Program monitor:
 *
 * - **Audio master clock** (spec rule 5): an `AudioContext` is the
 *   time source when it is running; `performance.now()` is the
 *   fallback when the context is suspended or unavailable (headless
 *   browsers without autoplay permission). The clock kind is reported
 *   in the run stats, never assumed.
 * - **Video follows the clock**: at forward 1x the video elements
 *   play continuously and the engine corrects drift only when it
 *   exceeds ~80 ms (seeking every frame would force a software
 *   decode seek per frame); paused, shuttle and reverse playback
 *   are seek-driven with the elements paused. A seek issued while a
 *   previous seek is still in flight is coalesced — only the latest
 *   target survives (`pendingSeeks`), which is the stale-job cancel.
 * - **Audio mixing**: each audible clip's file is decoded once with
 *   `decodeAudioData` and scheduled as an `AudioBufferSourceNode`
 *   with the clip's source offset; forward shuttle rates play the
 *   buffers faster (`playbackRate`). Reverse shuttle is video-only:
 *   buffers cannot play backwards, so audio is muted while
 *   rate < 0. Sample clips have no file and are silent.
 * - **Dropped frames**: counted when the presented frame index jumps
 *   by more than one, or when a visible video element is still
 *   seeking when its frame is due (the previous frame is shown).
 *
 * The engine reads the project + playback stores directly (the same
 * `useProjectStore.getState()` pattern the App uses) and is created
 * once by the Program monitor. It is browser-only — there are no
 * Vitest tests for it; the Playwright script measures it for real.
 */

import { usePlaybackStore } from "./store";
import { hiddenTrackIds, isTrackAudible, useTrackFlagsStore } from "./trackFlags";
import type { TrackFlags } from "./trackFlags";
import { useProjectStore } from "../project/store";
import { audioSegments, evaluateFrame, segmentPlaybackOffsets } from "./plan";
import type { FrameLayer } from "./plan";
import { drawCompositedFrame, drawGizmos, layerScreenRect } from "./compositor";
import type { LayerSource } from "./compositor";
import type { Rect } from "./aspects";
import { advancePlayhead, rangeEnd, rangeStart } from "./transport";
import { DropCounter, frameIndexAt } from "./dropped";
import { getImportedFile, getImportedObjectUrl } from "../media/registry";
import type { Asset, Project } from "../project/types";

export interface EngineRunStats {
  droppedFrames: number;
  /** Frames presented while a video source was still seeking. */
  staleFrames: number;
  framesPresented: number;
  maxVideoDriftMs: number;
  lastVideoDriftMs: number;
  clockKind: "audio" | "performance" | "none";
  /** Wall-clock milliseconds the current run has been playing. */
  runWallMs: number;
  audioSkipped: string[];
}

/** Live audio diagnostics for the Program monitor + Playwright. */
export interface AudioDiagnostics {
  /** AudioContext state, or "unavailable" when there is no context. */
  ctxState: string;
  /** Buffer sources currently scheduled/playing. */
  activeSources: number;
  /** Master gain actually applied (0–2). */
  masterGainValue: number;
  /** RMS level at the analyser tap, 0–1 (0 = silent). */
  analyserLevel: number;
  clockKind: "audio" | "performance" | "none";
}

interface ClockBase {
  /** AudioContext time at the base, or performance.now() ms. */
  stamp: number;
  playheadUs: number;
}

let engineInstance: PlaybackEngine | null = null;

function registerEngine(engine: PlaybackEngine | null): void {
  engineInstance = engine;
}

/** The single engine the Program monitor owns (test/debug handle). */
export function getPlaybackEngine(): PlaybackEngine | null {
  return engineInstance;
}

/**
 * Audio-relevant slice of the track flags: only mute/solo change what
 * is audible, so only they are compared for a live reschedule.
 */
function muteSoloKey(flags: Record<string, TrackFlags>): string {
  return Object.keys(flags)
    .sort()
    .map((id) => `${id}:${flags[id]?.muted === true ? 1 : 0}${flags[id]?.solo === true ? 1 : 0}`)
    .join("|");
}

export class PlaybackEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private rafId = 0;
  private running = false;
  private destroyed = false;
  private dirty = true;

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private panner: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array | null = null;
  private lastVolume = 100;
  private lastPan = 0;
  private clockBase: ClockBase | null = null;
  private lastRawUs = 0;
  private clockKind: "audio" | "performance" | "none" = "none";

  private videoElements = new Map<string, HTMLVideoElement>();
  private imageElements = new Map<string, HTMLImageElement>();
  private imageReady = new Set<string>();
  private audioBufferPromises = new Map<string, Promise<AudioBuffer | null>>();
  private reversedAudioBufferPromises = new Map<string, Promise<AudioBuffer | null>>();
  private audioFailed = new Set<string>();
  private activeSources: AudioBufferSourceNode[] = [];
  private scheduleGen = 0;
  private pendingSeeks = new Map<HTMLVideoElement, number>();
  // AUDIT FIX 3 — mute/solo must apply LIVE, mid-playback: the flags
  // were only consulted inside scheduleAudio (play / seek / rate
  // change), so toggling Mute while playing did nothing until the
  // next reschedule. This subscription reschedules the moment a
  // mute/solo flag changes. Eye/lock toggles do not touch audio, so
  // only the muted/solo snapshot is compared.
  private flagsUnsubscribe: (() => void) | null = null;
  private lastMuteSoloKey = "";

  private dropCounter = new DropCounter();
  private framesPresented = 0;
  private maxDriftMs = 0;
  private lastDriftMs = 0;
  private runStartWallMs = 0;
  private lastSeekNonce = -1;
  private lastRate = 0;
  private lastStatsFlushMs = 0;
  private lastGizmo: { clipId: string; rect: Rect } | null = null;
  private lastFrameRect: Rect | null = null;
  private qualityPx = 960;

  constructor() {
    registerEngine(this);
  }

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    // jsdom (Vitest) has no canvas 2D context: the engine stays inert
    // instead of crashing the app — playback is a browser-only path.
    this.ctx = canvas.getContext("2d");
    if (this.ctx === null) return;
    if (this.flagsUnsubscribe === null) {
      // Mute/solo apply live: reschedule audio when those flags
      // change while playing (see the field comment above).
      this.lastMuteSoloKey = muteSoloKey(useTrackFlagsStore.getState().flags);
      this.flagsUnsubscribe = useTrackFlagsStore.subscribe((state) => {
        const key = muteSoloKey(state.flags);
        if (key === this.lastMuteSoloKey) return;
        this.lastMuteSoloKey = key;
        const playback = usePlaybackStore.getState();
        if (playback.playing && playback.rate > 0) {
          void this.scheduleAudio(playback.playheadUs, playback.rate);
        }
      });
    }
    if (!this.running) {
      this.running = true;
      const loop = (nowMs: number) => {
        if (this.destroyed || !this.running) return;
        this.tick(nowMs);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }
    this.requestRedraw();
  }

  detach(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.stopAudioSources();
    if (this.flagsUnsubscribe !== null) {
      this.flagsUnsubscribe();
      this.flagsUnsubscribe = null;
    }
    this.canvas = null;
    this.ctx = null;
  }

  destroy(): void {
    this.detach();
    this.destroyed = true;
    for (const el of this.videoElements.values()) {
      el.removeAttribute("src");
      el.load();
    }
    this.videoElements.clear();
    this.imageElements.clear();
    if (engineInstance === this) registerEngine(null);
  }

  setQuality(qualityPx: number): void {
    this.qualityPx = qualityPx;
    this.requestRedraw();
  }

  requestRedraw(): void {
    this.dirty = true;
  }

  getLastGizmo(): { clipId: string; rect: Rect } | null {
    return this.lastGizmo;
  }

  /** Where the fitted project frame sits on the monitor canvas. */
  getLastFrameRect(): Rect | null {
    return this.lastFrameRect;
  }

  getRunStats(): EngineRunStats {
    return {
      droppedFrames: this.dropCounter.getTotal(),
      staleFrames: this.dropCounter.getStaleTotal(),
      framesPresented: this.framesPresented,
      maxVideoDriftMs: this.maxDriftMs,
      lastVideoDriftMs: this.lastDriftMs,
      clockKind: this.clockKind,
      runWallMs:
        this.runStartWallMs === 0 ? 0 : Math.round(performance.now() - this.runStartWallMs),
      audioSkipped: [...this.audioFailed],
    };
  }

  /** Live audio state for the monitor status line + Playwright. */
  getAudioDiagnostics(): AudioDiagnostics {
    let level = 0;
    if (this.analyser !== null && this.analyserData !== null) {
      this.analyser.getByteTimeDomainData(this.analyserData);
      let sum = 0;
      for (let i = 0; i < this.analyserData.length; i += 1) {
        const v = (this.analyserData[i] - 128) / 128;
        sum += v * v;
      }
      level = Math.sqrt(sum / this.analyserData.length);
    }
    return {
      ctxState: this.audioCtx === null ? "unavailable" : this.audioCtx.state,
      activeSources: this.activeSources.length,
      masterGainValue:
        this.masterGain === null ? 0 : this.masterGain.gain.value,
      analyserLevel: Math.round(level * 1000) / 1000,
      clockKind: this.clockKind,
    };
  }

  /** Apply the playback store's master volume/pan to the gain chain. */
  private applyVolumePan(): void {
    if (this.audioCtx === null || this.masterGain === null) return;
    const { volume, pan } = usePlaybackStore.getState();
    this.lastVolume = volume;
    this.lastPan = pan;
    const t = this.audioCtx.currentTime;
    this.masterGain.gain.setTargetAtTime(volume / 100, t, 0.02);
    if (this.panner !== null) {
      this.panner.pan.setTargetAtTime(pan / 100, t, 0.02);
    }
  }

  // ---- Clock ------------------------------------------------------------

  private ensureAudioContext(): AudioContext | null {
    if (this.audioCtx !== null) return this.audioCtx;
    const Ctor =
      typeof window !== "undefined"
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (Ctor === undefined) return null;
    try {
      this.audioCtx = new Ctor();
      this.masterGain = this.audioCtx.createGain();
      this.panner = this.audioCtx.createStereoPanner();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyserData = new Uint8Array(this.analyser.fftSize);
      this.masterGain.connect(this.panner);
      this.panner.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
      this.applyVolumePan();
    } catch {
      this.audioCtx = null;
      this.masterGain = null;
      this.panner = null;
      this.analyser = null;
      this.analyserData = null;
    }
    return this.audioCtx;
  }

  /** Raw clock time in microseconds at the current clock base. */
  private clockRawUs(): number {
    if (this.clockBase === null) return 0;
    if (this.audioCtx !== null && this.audioCtx.state === "running") {
      return (
        this.clockBase.playheadUs +
        Math.round((this.audioCtx.currentTime - this.clockBase.stamp) * 1_000_000)
      );
    }
    return (
      this.clockBase.playheadUs +
      Math.round((performance.now() - this.clockBase.stamp) * 1000)
    );
  }

  private rebaseClock(playheadUs: number): void {
    if (this.audioCtx !== null && this.audioCtx.state === "running") {
      this.clockBase = { stamp: this.audioCtx.currentTime, playheadUs };
      this.clockKind = "audio";
    } else {
      this.clockBase = { stamp: performance.now(), playheadUs };
      this.clockKind = "performance";
    }
    this.lastRawUs = playheadUs;
  }

  // ---- Sources ----------------------------------------------------------

  private getVideoElement(asset: Asset): HTMLVideoElement | null {
    const existing = this.videoElements.get(asset.id);
    if (existing !== undefined) return existing;
    const url = getImportedObjectUrl(asset.id);
    if (url === undefined) return null;
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.src = url;
    el.addEventListener("seeked", () => {
      const pending = this.pendingSeeks.get(el);
      if (pending !== undefined) {
        this.pendingSeeks.delete(el);
        this.seekElement(el, pending);
      }
      this.requestRedraw();
    });
    el.addEventListener("loadedmetadata", () => this.requestRedraw());
    el.addEventListener("error", () => this.requestRedraw());
    this.videoElements.set(asset.id, el);
    return el;
  }

  private getImageElement(asset: Asset): HTMLImageElement | null {
    const existing = this.imageElements.get(asset.id);
    if (existing !== undefined) return existing;
    const url = getImportedObjectUrl(asset.id);
    if (url === undefined) return null;
    const img = new Image();
    img.addEventListener("load", () => {
      this.imageReady.add(asset.id);
      this.requestRedraw();
    });
    img.addEventListener("error", () => this.requestRedraw());
    img.src = url;
    this.imageElements.set(asset.id, img);
    return img;
  }

  private getAudioBuffer(asset: Asset): Promise<AudioBuffer | null> {
    const cached = this.audioBufferPromises.get(asset.id);
    if (cached !== undefined) return cached;
    const promise = (async (): Promise<AudioBuffer | null> => {
      const ctx = this.ensureAudioContext();
      if (ctx === null) return null;
      const file = getImportedFile(asset.id);
      if (file === undefined) return null;
      try {
        const bytes = await file.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        return buffer;
      } catch {
        this.audioFailed.add(asset.id);
        return null;
      }
    })();
    this.audioBufferPromises.set(asset.id, promise);
    return promise;
  }

  /**
   * Time-reversed copy of an asset's decoded audio, cached per asset.
   * A reversed clip's picture runs backwards (the compositor seeks
   * the video element to a falling source time); its audio must run
   * backwards too. A BufferSource can only play forward, so the clip
   * plays this reversed copy forward from `duration - sourceStart`
   * (see segmentPlaybackOffsets) — one extra buffer per reversed
   * asset, built from the already-decoded forward buffer.
   */
  private getReversedAudioBuffer(asset: Asset): Promise<AudioBuffer | null> {
    const cached = this.reversedAudioBufferPromises.get(asset.id);
    if (cached !== undefined) return cached;
    const promise = (async (): Promise<AudioBuffer | null> => {
      const buffer = await this.getAudioBuffer(asset);
      if (buffer === null) return null;
      const ctx = this.ensureAudioContext();
      if (ctx === null) return null;
      const reversed = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const src = buffer.getChannelData(ch);
        const dst = reversed.getChannelData(ch);
        for (let i = 0; i < src.length; i++) dst[i] = src[src.length - 1 - i];
      }
      return reversed;
    })();
    this.reversedAudioBufferPromises.set(asset.id, promise);
    return promise;
  }

  /** Seek with stale-job cancel: while a seek is in flight, only the latest target is kept. */
  private seekElement(el: HTMLVideoElement, targetUs: number): void {
    const targetSec = targetUs / 1_000_000;
    if (el.seeking) {
      this.pendingSeeks.set(el, targetUs);
      return;
    }
    if (Math.abs(el.currentTime - targetSec) < 0.008) return;
    try {
      el.currentTime = targetSec;
    } catch {
      // Seeking before metadata loads throws in some browsers; the
      // loadedmetadata listener redraws once it is ready.
    }
  }

  private resolveSource(layer: FrameLayer): LayerSource {
    // Step 10: text clips render from the model, not from a file.
    if (layer.text !== undefined) return { kind: "text" };
    const asset = layer.asset;
    if (asset === null || asset.isSample === true) return { kind: "mock" };
    if (asset.mediaType === "image") {
      const img = this.getImageElement(asset);
      if (img !== null && this.imageReady.has(asset.id)) {
        return { kind: "image", source: img, width: img.naturalWidth, height: img.naturalHeight };
      }
      return { kind: "waiting", label: asset.sourcePath };
    }
    const el = this.getVideoElement(asset);
    if (el === null) return { kind: "waiting", label: `${asset.sourcePath} — offline` };
    if (el.readyState >= 2 && el.videoWidth > 0) {
      return { kind: "image", source: el, width: el.videoWidth, height: el.videoHeight };
    }
    return { kind: "waiting", label: asset.sourcePath };
  }

  // ---- Audio scheduling ---------------------------------------------------

  private stopAudioSources(): void {
    this.scheduleGen += 1;
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.activeSources = [];
  }

  private async scheduleAudio(playheadUs: number, rate: number): Promise<void> {
    // AUDIT FIX — two bugs lived here, and together they meant preview
    // audio NEVER played:
    //  (1) the generation counter invalidated itself: `gen` was
    //      captured, then stopAudioSources() bumped scheduleGen again,
    //      so the loop's `gen !== scheduleGen` check aborted on the
    //      first segment, every time. Capture the generation AFTER
    //      stopping the old sources.
    //  (2) when the AudioContext was still suspended (the normal
    //      first-Play path — resume() is async), this returned early
    //      and nothing ever rescheduled once the context reached
    //      "running". Now a resume is awaited and scheduling retries.
    this.stopAudioSources();
    const gen = this.scheduleGen;
    if (rate <= 0) return;
    const ctx = this.ensureAudioContext();
    if (ctx === null || this.masterGain === null) return;
    if (ctx.state !== "running") {
      void ctx
        .resume()
        .then(() => {
          if (gen !== this.scheduleGen) return;
          const playback = usePlaybackStore.getState();
          if (playback.playing && playback.rate > 0) {
            void this.scheduleAudio(playback.playheadUs, playback.rate);
          }
        })
        .catch(() => undefined);
      return;
    }
    const project = useProjectStore.getState().project;
    const playback = usePlaybackStore.getState();
    const flags = useTrackFlagsStore.getState().flags;
    const endUs = rangeEnd({
      inUs: playback.inUs,
      outUs: playback.outUs,
      loop: playback.loop,
      durationUs: evaluateFrame(project, playheadUs).durationUs,
    });
    // Mute/Solo live in the shared track-flags store now — segments
    // on muted (or non-soloed, when a solo exists) tracks are skipped.
    const segments = audioSegments(project, playheadUs, endUs).filter((segment) =>
      isTrackAudible(project, segment.trackId, flags),
    );
    for (const segment of segments) {
      if (gen !== this.scheduleGen) return; // A newer schedule won.
      // Reversed clips play the time-reversed buffer (see
      // getReversedAudioBuffer): scheduling the forward buffer from
      // the reversed source time plays the clip's tail forward and
      // runs out of buffer after `duration - offset` seconds.
      const buffer = segment.reverse === true
        ? await this.getReversedAudioBuffer(segment.asset)
        : await this.getAudioBuffer(segment.asset);
      if (gen !== this.scheduleGen) return;
      if (buffer === null) continue;
      const { offsetSec, durationSec } = segmentPlaybackOffsets(
        segment.sourceStartUs,
        segment.endUs - segment.startUs,
        segment.reverse,
        buffer.duration,
      );
      if (durationSec <= 0) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      source.connect(this.masterGain);
      // AUDIT FIX 2 — a segment must start when the playhead
      // REACHES it, not immediately: the old code passed `when = 0`
      // for every segment, so audio from clips later in the timeline
      // played from the moment Play was pressed. The playhead covers
      // (segment.startUs - playheadUs) timeline-microseconds at
      // `rate`, so the wall-clock delay is that span / rate.
      const delaySec = Math.max(
        0,
        (segment.startUs - playheadUs) / 1_000_000 / rate,
      );
      try {
        source.start(ctx.currentTime + delaySec, offsetSec, durationSec);
      } catch {
        continue;
      }
      this.activeSources.push(source);
    }
  }

  // ---- Frame loop ---------------------------------------------------------

  private tick(nowMs: number): void {
    const ctx = this.ctx;
    const canvas = this.canvas;
    if (ctx === null || canvas === null) return;
    const project: Project = useProjectStore.getState().project;
    const playback = usePlaybackStore.getState();
    const fps = project.canvas.fps;

    // An explicit seek (scrub / step / goto) re-bases the clock.
    // Audit fix: when no run is in progress (clockBase === null) the
    // re-base is left to the first-frame block below — it also
    // rewinds to the range start when the playhead sits past the end
    // of the project. The old order re-based here first, so that
    // rewind never ran and pressing Play past the end stopped
    // instantly at the end instead of playing from the start.
    if (playback.seekNonce !== this.lastSeekNonce) {
      this.lastSeekNonce = playback.seekNonce;
      this.pendingSeeks.clear();
      if (playback.playing && this.clockBase !== null) {
        this.rebaseClock(playback.playheadUs);
        void this.scheduleAudio(playback.playheadUs, playback.rate);
      }
      this.dirty = true;
    }
    // A rate change re-bases the clock and reschedules audio.
    if (playback.rate !== this.lastRate) {
      const wasRate = this.lastRate;
      this.lastRate = playback.rate;
      if (playback.playing && wasRate !== 0) {
        this.rebaseClock(playback.playheadUs);
        void this.scheduleAudio(playback.playheadUs, playback.rate);
      }
    }

    if (playback.playing) {
      if (this.runStartWallMs === 0) this.runStartWallMs = performance.now();
      if (this.clockBase === null) {
        // First frame of a run: make sure the context is running
        // (it needs a user gesture in real browsers; the verify
        // script launches with autoplay allowed).
        const audioCtx = this.ensureAudioContext();
        if (audioCtx !== null && audioCtx.state !== "running") {
          void audioCtx.resume().catch(() => undefined);
        }
        // Start from the range start when pressing play at the end.
        const plan0 = evaluateFrame(project, playback.playheadUs);
        const end0 = rangeEnd({
          inUs: playback.inUs,
          outUs: playback.outUs,
          loop: playback.loop,
          durationUs: plan0.durationUs,
        });
        if (playback.playheadUs >= end0 && playback.rate > 0) {
          const start0 = rangeStart({
            inUs: playback.inUs,
            outUs: playback.outUs,
            loop: playback.loop,
            durationUs: plan0.durationUs,
          });
          usePlaybackStore.getState().seekTo(start0);
        }
        this.rebaseClock(usePlaybackStore.getState().playheadUs);
        void this.scheduleAudio(usePlaybackStore.getState().playheadUs, playback.rate);
      }
      // The AudioContext may finish resuming after playback started
      // on the performance clock: re-base the moment it is running,
      // so a performance timestamp is never read as audio time —
      // and RESCHEDULE the audio (audit fix: the old code only
      // re-based here, so a first Play that started suspended stayed
      // silent even after the context reached "running").
      if (
        this.clockKind === "performance" &&
        this.audioCtx !== null &&
        this.audioCtx.state === "running"
      ) {
        this.rebaseClock(playback.playheadUs);
        void this.scheduleAudio(playback.playheadUs, playback.rate);
      }
      // Master volume/pan changed in the Inspector: apply live.
      if (
        this.audioCtx !== null &&
        (playback.volume !== this.lastVolume || playback.pan !== this.lastPan)
      ) {
        this.applyVolumePan();
      }
      const rawUs = this.clockRawUs();
      const dtUs = Math.max(0, rawUs - this.lastRawUs);
      this.lastRawUs = rawUs;
      const plan = evaluateFrame(project, playback.playheadUs);
      const bounds = {
        inUs: playback.inUs,
        outUs: playback.outUs,
        loop: playback.loop,
        durationUs: plan.durationUs,
      };
      const advanced = advancePlayhead(playback.playheadUs, dtUs, playback.rate, bounds);
      if (advanced.wrapped) {
        this.rebaseClock(advanced.playheadUs);
        void this.scheduleAudio(advanced.playheadUs, playback.rate);
      }
      if (advanced.stopped) {
        this.stopAudioSources();
        this.clockBase = null;
        this.clockKind = "none";
        usePlaybackStore.getState().seekTo(advanced.playheadUs);
        usePlaybackStore.getState().setPlaying(false);
        this.flushStats();
      } else {
        usePlaybackStore.getState().setPlayhead(advanced.playheadUs);
      }
      const frameIndex = frameIndexAt(advanced.playheadUs, fps);
      this.dropCounter.observe(frameIndex);
      this.framesPresented += 1;
      this.presentFrame(project, advanced.playheadUs);
    } else {
      if (this.clockBase !== null) {
        this.stopAudioSources();
        this.clockBase = null;
        this.clockKind = "none";
        this.runStartWallMs = 0;
      }
      if (this.dirty) {
        this.dirty = false;
        this.presentFrame(project, playback.playheadUs);
      }
    }

    // Throttled stats flush so the status bar is not re-rendered
    // every animation frame.
    if (nowMs - this.lastStatsFlushMs >= 250) {
      this.lastStatsFlushMs = nowMs;
      this.flushStats();
    }
  }

  private flushStats(): void {
    const stats = this.getRunStats();
    usePlaybackStore.getState().updateStats({
      droppedFrames: stats.droppedFrames,
      staleFrames: stats.staleFrames,
      framesPresented: stats.framesPresented,
      maxVideoDriftMs: stats.maxVideoDriftMs,
      lastVideoDriftMs: stats.lastVideoDriftMs,
      clockKind: stats.clockKind,
      audioSkipped: stats.audioSkipped,
    });
  }

  private presentFrame(project: Project, timeUs: number): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const playback = usePlaybackStore.getState();
    // Audit fix: the eye toggle lives in the shared track-flags
    // store, not on the project tracks — hide those layers here.
    const hidden = hiddenTrackIds(project, useTrackFlagsStore.getState().flags);
    const plan = evaluateFrame(project, timeUs);
    const visiblePlan = hidden.size === 0
      ? plan
      : { ...plan, layers: plan.layers.filter((l) => !hidden.has(l.trackId)) };
    const planForFrame = visiblePlan;
    let stale = false;
    const resolveSource = (layer: FrameLayer): LayerSource => {
      const source = this.resolveSource(layer);
      if (layer.asset !== null && layer.asset.isSample !== true) {
        const el = this.videoElements.get(layer.asset.id);
        if (el !== undefined) {
          if (playback.playing && playback.rate === 1) {
            // Forward 1x: let the element decode continuously and
            // correct drift only when it exceeds ~2.4 frames. Seeking
            // every frame would force a software decode seek per
            // frame; the audio clock still governs via the correction.
            if (el.paused && el.readyState >= 2) {
              void el.play().catch(() => undefined);
            }
            if (el.readyState >= 2) {
              const driftMs = Math.abs(el.currentTime * 1_000_000 - layer.sourceTimeUs) / 1000;
              if (driftMs > 80) {
                // Out of sync (e.g. just after a loop wrap): seek and
                // count the frame stale instead of recording the
                // pre-seek transient as sync drift.
                this.seekElement(el, layer.sourceTimeUs);
                stale = true;
              } else {
                this.lastDriftMs = driftMs;
                this.maxDriftMs = Math.max(this.maxDriftMs, driftMs);
              }
            }
            if (el.seeking || el.readyState < 2) stale = true;
          } else {
            // Paused, shuttle, or reverse: seek-driven, paused.
            if (!el.paused) el.pause();
            const beforeSeek = el.seeking;
            this.seekElement(el, layer.sourceTimeUs);
            if (el.readyState >= 2 && !el.seeking && !beforeSeek) {
              const driftMs = Math.abs(el.currentTime * 1_000_000 - layer.sourceTimeUs) / 1000;
              this.lastDriftMs = driftMs;
              this.maxDriftMs = Math.max(this.maxDriftMs, driftMs);
            }
            if (el.seeking || el.readyState < 2) stale = true;
          }
        }
      }
      return source;
    };
    const info = drawCompositedFrame(ctx, planForFrame, resolveSource, {
      fillMode: playback.fillMode,
      projectWidth: project.canvas.width,
      projectHeight: project.canvas.height,
      projectFps: project.canvas.fps,
      qualityPx: this.qualityPx,
    });
    this.lastFrameRect = info.frameRect;
    if (stale) this.dropCounter.observeStale();

    // Transform gizmo for the selected clip, when it is visible.
    this.lastGizmo = null;
    const selectedId = useProjectStore.getState().selectedClipId;
    if (selectedId !== null) {
      const layer = planForFrame.layers.find((l) => l.clipId === selectedId);
      if (layer !== undefined) {
        const source = this.resolveSource(layer);
        const sw = source.kind === "image" ? source.width : project.canvas.width;
        const sh = source.kind === "image" ? source.height : project.canvas.height;
        const rect = layerScreenRect(
          layer,
          sw,
          sh,
          project.canvas.width,
          project.canvas.height,
          info.frameRect,
        );
        // layerScreenRect works in fitted-size space; drawCompositedFrame
        // uses the same fit, so the rect is already in canvas pixels.
        drawGizmos(ctx, rect);
        this.lastGizmo = { clipId: selectedId, rect };
      }
    }
  }
}
