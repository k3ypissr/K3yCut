import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
} from "lucide-react";
import PanelHeader from "./PanelHeader";
import type { PanelId } from "./PanelHeader";
import { formatTimecode, framesToUs, usToFrames } from "../timeline/time";
import { projectDurationUs, setClipPropertyCommand, useProjectStore } from "../project";
import type { Transform } from "../project/types";
import { aspectById, canvasSizeForAspect } from "../playback/aspects";
import type { FillMode } from "../playback/aspects";
import { hitTestGizmo } from "../playback/compositor";
import type { GizmoHit } from "../playback/compositor";
import { PlaybackEngine } from "../playback/engine";
import type { AudioDiagnostics } from "../playback/engine";
import { getPlaybackEngine } from "../playback/engine";
import { usePlaybackStore } from "../playback/store";
import { audioSegments } from "../playback/plan";
import { useTrackFlagsStore, isTrackAudible } from "../playback/trackFlags";
import { getImportedFile } from "../media/registry";

interface ProgramMonitorProps {
  maximized: boolean;
  onToggleMaximize: () => void;
  onToast: (message: string) => void;
}

/** Playback quality → long edge of the compositor's offscreen canvas. */
const QUALITY_PX: Record<string, number> = { Full: 960, "1/2": 480, "1/4": 240 };

interface GizmoDrag {
  clipId: string;
  hit: Exclude<GizmoHit, null>;
  /** Pointer position in canvas backing-store pixels at drag start. */
  startX: number;
  startY: number;
  /** Clip transform at drag start. */
  origTransform: Transform;
  /** Gizmo rect centre (backing-store px) — the scale pivot. */
  centreX: number;
  centreY: number;
  /** Distance from the pivot to the pointer at drag start. */
  startDistance: number;
}

/**
 * Program monitor (Step 8): the live composited canvas.
 *
 * The static "No clip loaded" frame from Steps 2–7 is gone — the
 * canvas is drawn every frame by the playback engine
 * (`src/playback/engine.ts`): the frame evaluation plan from the
 * store, video elements seek-driven by the audio master clock, and
 * Canvas 2D compositing (transform / opacity / blend). Sample clips
 * draw deterministic generated frames; real imports draw their video
 * element; a not-ready element draws a "loading…" placeholder.
 *
 * Transport (Space, J/K/L, arrows, Home/End, I/O) lives in the
 * playback store; this component renders it and the gizmo layer:
 * dragging inside the selected clip's outline moves it, dragging a
 * corner handle scales it — both dispatch undoable
 * `SetClipProperty` commands (one undo step per drag, coalesced).
 *
 * The audio meter strip that sat under the transport was removed in
 * Step 4 at the user's request — the preview frame takes that space.
 */
export default function ProgramMonitor({
  maximized,
  onToggleMaximize,
  onToast,
}: ProgramMonitorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const monitorRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PlaybackEngine | null>(null);
  const dragRef = useRef<GizmoDrag | null>(null);
  const [fit, setFit] = useState("Fit");
  const [quality, setQuality] = useState("Full");

  const project = useProjectStore((s) => s.project);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const playing = usePlaybackStore((s) => s.playing);
  const rate = usePlaybackStore((s) => s.rate);
  const inUs = usePlaybackStore((s) => s.inUs);
  const outUs = usePlaybackStore((s) => s.outUs);
  const loop = usePlaybackStore((s) => s.loop);
  const aspect = usePlaybackStore((s) => s.aspect);
  const fillMode = usePlaybackStore((s) => s.fillMode);
  const stats = usePlaybackStore((s) => s.stats);
  const flags = useTrackFlagsStore((s) => s.flags);

  // Audit fix: live audio diagnostics, polled so the status line
  // below can say whether sound is actually playing — and, when it
  // is not, why (no audio under the playhead / decode failed).
  const [audioDiag, setAudioDiag] = useState<AudioDiagnostics | null>(null);
  useEffect(() => {
    const poll = () => setAudioDiag(getPlaybackEngine()?.getAudioDiagnostics() ?? null);
    poll();
    const id = window.setInterval(poll, 500);
    return () => window.clearInterval(id);
  }, []);

  // AUDIT FIX — the Fullscreen button was a disabled "Coming soon —
  // Step 8" even though Step 8 shipped. It now really fullscreens
  // the monitor (Esc exits, as usual); the icon follows the state.
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () =>
      setIsFullscreen(document.fullscreenElement === monitorRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = () => {
    const el = monitorRef.current;
    if (el === null) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => undefined);
    } else if (typeof el.requestFullscreen === "function") {
      void el
        .requestFullscreen()
        .catch(() => onToast("Fullscreen is not available in this browser"));
    }
  };

  const audioStatus = (() => {
    if (stats.audioSkipped.length > 0) {
      return "Audio decode failed — re-import the file or relink it";
    }
    if (!playing) return null;
    const segments = audioSegments(
      project,
      playheadUs,
      Math.min(playheadUs + 2_000_000, projectDurationUs(project)),
    ).filter(
      (segment) =>
        isTrackAudible(project, segment.trackId, flags) &&
        segment.asset.isSample !== true &&
        getImportedFile(segment.asset.id) !== undefined,
    );
    if (segments.length > 0) {
      return audioDiag !== null && audioDiag.activeSources > 0
        ? `Audio playing · ${audioDiag.activeSources} source${audioDiag.activeSources === 1 ? "" : "s"} · level ${audioDiag.analyserLevel.toFixed(2)}`
        : "Audio playing";
    }
    const hasRealMedia = project.assets.some(
      (a) => a.isSample !== true && getImportedFile(a.id) !== undefined,
    );
    if (!hasRealMedia) {
      return "No audio here — sample clips have no sound. Import a video with audio.";
    }
    return "No audio under the playhead — check the track is not muted, or move to a clip with sound.";
  })();

  const durationUs = projectDurationUs(project);
  const fps = project.canvas.fps;
  const qualityPx = QUALITY_PX[quality] ?? 960;
  const canvasSize = canvasSizeForAspect(aspectById(aspect), qualityPx);

  // The engine owns the canvas; created once, attached on mount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const engine = new PlaybackEngine();
    engineRef.current = engine;
    engine.attach(canvas);
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Canvas size follows the aspect / quality — re-attach the context
  // (React swaps the width/height attributes; the engine keeps its
  // 2D context, which survives a resize) and redraw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    engineRef.current?.requestRedraw();
  }, [canvasSize.width, canvasSize.height]);

  // Quality changes flow into the engine's offscreen resolution.
  useEffect(() => {
    engineRef.current?.setQuality(qualityPx);
  }, [qualityPx]);

  // Redraw when paused and anything the frame depends on changes.
  // (While playing, the engine's rAF loop draws every frame.)
  useEffect(() => {
    if (!playing) engineRef.current?.requestRedraw();
  }, [playing, playheadUs, project, aspect, fillMode, selectedClipId]);

  const stepFrame = (direction: 1 | -1) => {
    const store = usePlaybackStore.getState();
    store.setPlaying(false);
    store.seekTo(
      Math.min(
        durationUs,
        Math.max(0, framesToUs(usToFrames(store.playheadUs) + direction)),
      ),
    );
  };

  const setInPoint = () => {
    usePlaybackStore.getState().setInPoint(playheadUs);
    onToast(`In point ${formatTimecode(playheadUs, fps)}`);
  };
  const setOutPoint = () => {
    usePlaybackStore.getState().setOutPoint(playheadUs);
    onToast(`Out point ${formatTimecode(playheadUs, fps)}`);
  };

  // ---- Transform gizmos -------------------------------------------------
  // Pointer coords are CSS pixels; the gizmo rect is in canvas
  // backing-store pixels, so scale by canvas.width / rect.width.

  const toCanvasPoint = (event: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (canvas === null) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    const gizmo = engine?.getLastGizmo() ?? null;
    if (engine === null || gizmo === null || selectedClipId === null) return;
    const point = toCanvasPoint(event);
    if (point === null) return;
    const hit = hitTestGizmo(point, gizmo.rect);
    if (hit === null) return;
    const location = useProjectStore
      .getState()
      .project.tracks.flatMap((t) => t.clips)
      .find((c) => c.id === gizmo.clipId);
    if (location === undefined) return;
    event.preventDefault();
    usePlaybackStore.getState().setPlaying(false);
    const centreX = gizmo.rect.x + gizmo.rect.width / 2;
    const centreY = gizmo.rect.y + gizmo.rect.height / 2;
    dragRef.current = {
      clipId: gizmo.clipId,
      hit,
      startX: point.x,
      startY: point.y,
      origTransform: { ...location.transform },
      centreX,
      centreY,
      startDistance: Math.hypot(point.x - centreX, point.y - centreY),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const engine = engineRef.current;
    if (drag === null || engine === null) return;
    const point = toCanvasPoint(event);
    const frameRect = engine.getLastFrameRect();
    if (point === null || frameRect === null) return;
    const store = useProjectStore.getState();
    if (drag.hit.kind === "move") {
      // Backing-store px → project-canvas px via the fitted frame.
      const project = store.project;
      const scaleX = project.canvas.width / frameRect.width;
      const scaleY = project.canvas.height / frameRect.height;
      const dx = (point.x - drag.startX) * scaleX;
      const dy = (point.y - drag.startY) * scaleY;
      store.dispatch(
        setClipPropertyCommand(drag.clipId, {
          transform: {
            x: Math.round(drag.origTransform.x + dx),
            y: Math.round(drag.origTransform.y + dy),
          },
        }),
        { coalesceKey: `gizmo-${drag.clipId}` },
      );
    } else {
      const distance = Math.hypot(point.x - drag.centreX, point.y - drag.centreY);
      if (drag.startDistance <= 0 || distance <= 0) return;
      const scale = Math.min(
        400,
        Math.max(10, (drag.origTransform.scale * distance) / drag.startDistance),
      );
      store.dispatch(
        setClipPropertyCommand(drag.clipId, {
          transform: { scale: Math.round(scale) },
        }),
        { coalesceKey: `gizmo-${drag.clipId}` },
      );
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const rateLabel =
    rate === 0 ? "" : rate > 0 ? `${rate}×` : `−${Math.abs(rate)}×`;
  const clockLabel =
    stats.clockKind === "audio"
      ? "Audio clock"
      : stats.clockKind === "performance"
        ? "Performance clock (audio unavailable)"
        : "Stopped";

  return (
    <div
      ref={monitorRef}
      className={`flex min-h-0 flex-col bg-panel ${isFullscreen ? "h-screen w-screen" : "h-full"}`}
    >
      <PanelHeader
        panel={"monitor" as PanelId}
        title="Program"
        maximized={maximized}
        onToggleMaximize={onToggleMaximize}
      />

      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-workspace p-3">
        <canvas
          ref={canvasRef}
          data-testid="program-canvas"
          width={canvasSize.width}
          height={canvasSize.height}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="max-h-full max-w-full rounded-panel border border-hairline bg-black"
          style={{ aspectRatio: `${canvasSize.width} / ${canvasSize.height}` }}
          aria-label="Program monitor — live composited preview"
          title={
            selectedClipId === null
              ? "Program monitor — click a clip on the timeline to show its transform gizmo"
              : "Program monitor — drag inside the outline to move the clip, drag a corner handle to scale it"
          }
        />
      </div>

      <div className="shrink-0 border-t border-hairline px-2 py-2">
        <div className="flex items-center justify-center gap-1">
          <button
            type="button"
            aria-label="Go to start"
            title="Go to start (Home)"
            onClick={() => {
              usePlaybackStore.getState().setPlaying(false);
              usePlaybackStore.getState().seekTo(0);
            }}
            className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Previous frame"
            title="Previous frame (←)"
            onClick={() => stepFrame(-1)}
            className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={playing ? "Pause" : "Play"}
            aria-pressed={playing}
            title={playing ? "Pause (Space / K)" : "Play (Space)"}
            onClick={() => usePlaybackStore.getState().togglePlay()}
            className="rounded-control bg-accent/15 p-2 text-accent transition-colors duration-ui ease-out hover:bg-accent/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {playing ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            aria-label="Next frame"
            title="Next frame (→)"
            onClick={() => stepFrame(1)}
            className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Go to end"
            title="Go to end (End)"
            onClick={() => {
              usePlaybackStore.getState().setPlaying(false);
              usePlaybackStore.getState().seekTo(durationUs);
            }}
            className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          </button>

          <span className="mx-1 h-5 w-px bg-hairline" aria-hidden="true" />

          <button
            type="button"
            aria-label="Set in point"
            aria-pressed={inUs !== null}
            title="Set in point (I)"
            onClick={setInPoint}
            className={`rounded-control px-2 py-1 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
              inUs !== null ? "bg-accent/15 text-accent" : "text-ink-secondary hover:bg-raised hover:text-ink"
            }`}
          >
            In
          </button>
          <button
            type="button"
            aria-label="Set out point"
            aria-pressed={outUs !== null}
            title="Set out point (O)"
            onClick={setOutPoint}
            className={`rounded-control px-2 py-1 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
              outUs !== null ? "bg-accent/15 text-accent" : "text-ink-secondary hover:bg-raised hover:text-ink"
            }`}
          >
            Out
          </button>
          <button
            type="button"
            aria-label="Loop playback"
            aria-pressed={loop}
            title="Loop the in/out range (or the whole project)"
            onClick={() => usePlaybackStore.getState().toggleLoop()}
            className={`rounded-control p-1.5 transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
              loop ? "bg-accent/15 text-accent" : "text-ink-secondary hover:bg-raised hover:text-ink"
            }`}
          >
            <Repeat className="h-4 w-4" aria-hidden="true" />
          </button>
          {(inUs !== null || outUs !== null) && (
            <button
              type="button"
              aria-label="Clear in/out points"
              title="Clear in/out points"
              onClick={() => usePlaybackStore.getState().clearInOut()}
              className="rounded-control px-1.5 py-1 text-xs text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Clear
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <span
            className="rounded-control bg-raised px-2 py-1 font-mono text-xs tracking-wider text-ink"
            aria-label="Timecode"
            title="Playhead timecode"
          >
            {formatTimecode(playheadUs, fps)}
          </span>
          {playing && rateLabel !== "" && (
            <span
              className="rounded-control bg-accent/15 px-1.5 py-1 font-mono text-[11px] text-accent"
              title="Shuttle rate"
            >
              {rateLabel}
            </span>
          )}
          <label className="sr-only" htmlFor="monitor-fit">
            Zoom fit
          </label>
          <select
            id="monitor-fit"
            value={fit}
            onChange={(event) => setFit(event.target.value)}
            title="Fit — visual only in Step 2"
            className="h-7 rounded-control border border-hairline bg-raised px-1.5 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {["Fit", "50%", "100%", "200%"].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="monitor-quality">
            Playback quality
          </label>
          <select
            id="monitor-quality"
            value={quality}
            onChange={(event) => setQuality(event.target.value)}
            title="Playback quality — offscreen render resolution (Full 960px long edge)"
            className="h-7 rounded-control border border-hairline bg-raised px-1.5 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {["Full", "1/2", "1/4"].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="monitor-fill">
            Aspect fill
          </label>
          <select
            id="monitor-fill"
            value={fillMode}
            onChange={(event) =>
              usePlaybackStore.getState().setFillMode(event.target.value as FillMode)
            }
            title="Fill for the letterbox bands when the aspect differs from 16:9 — blurred frame or solid colour"
            className="h-7 rounded-control border border-hairline bg-raised px-1.5 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="blur">Blur fill</option>
            <option value="color">Colour fill</option>
          </select>
          <button
            type="button"
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            aria-pressed={isFullscreen}
            title={
              isFullscreen
                ? "Exit fullscreen (Esc)"
                : "Fullscreen — make the Program monitor fill the screen"
            }
            onClick={toggleFullscreen}
            className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <div
          className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-ink-disabled"
          data-testid="playback-stats"
          title="Playback run stats — dropped frames, video sync drift vs the audio master clock, and which clock is driving the playhead"
        >
          <span>
            Dropped: {stats.droppedFrames}
          </span>
          {stats.staleFrames > 0 && (
            <span title="Frames presented while a video source was still seeking">
              Stale: {stats.staleFrames}
            </span>
          )}
          <span>
            Presented: {stats.framesPresented}
          </span>
          <span>
            Drift: {stats.lastVideoDriftMs.toFixed(1)} ms (max {stats.maxVideoDriftMs.toFixed(1)} ms)
          </span>
          <span>{clockLabel}</span>
          {stats.audioSkipped.length > 0 && (
            <span title={`Audio decode failed for: ${stats.audioSkipped.join(", ")}`}>
              Audio skipped: {stats.audioSkipped.length}
            </span>
          )}
        </div>

        {audioStatus !== null && (
          <div
            data-testid="audio-status"
            className="mt-1 text-center text-[11px] text-ink-secondary"
            title="Playback audio status — what is (or is not) making sound right now"
          >
            {audioStatus}
          </div>
        )}
      </div>
    </div>
  );
}
