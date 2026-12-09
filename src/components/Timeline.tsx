import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import {
  Captions,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Hand,
  Layers,
  Lock,
  LockOpen,
  Magnet,
  Maximize2,
  Minimize2,
  MousePointer2,
  Plus,
  Scissors,
  Slice,
  Trash2,
  Volume2,
  VolumeX,
  Waves,
  ZoomIn,
} from "lucide-react";
import {
  addClipCommand,
  addClipOnNewTrackCommand,
  addTrackCommand,
  deleteClipCommand,
  moveClipCommand,
  moveKeyframeCommand,
  rippleDeleteCommand,
  splitClipCommand,
  trimClipCommand,
  findClipLocation,
  projectToTimelineClips,
  projectToTimelineTracks,
  useProjectStore,
} from "../project";
import { createTrackForKind } from "../project/tracks";
import type { TrackKind } from "../project";
import { useCreativeUiStore } from "../creative/ui";
import type { Clip } from "../project";
import { buildClipFromAsset } from "../media/dragdrop";
import { useMediaCacheVersion } from "../media/indexer";
import { usePlaybackStore } from "../playback/store";
import { useTrackFlagsStore } from "../playback/trackFlags";
import { useBeatStore } from "../ai/beatStore";
import {
  RULER_HEIGHT_PX,
  TIMELINE_TRACKS,
  buildDebugClips,
  moveClip,
  timelineDurationUs,
  trimClip,
} from "../timeline/model";
import type { TimelineClip } from "../timeline/model";
import {
  clampZoom,
  formatTimecode,
  framesToUs,
  pxPerSecond,
  pxPerUs,
  pxToUs,
  usToFrames,
} from "../timeline/time";
import TimelineCanvas from "./TimelineCanvas";

export type ToolId = "select" | "razor" | "hand" | "zoom";

const TOOLS: { id: ToolId; label: string; shortcut: string; Icon: typeof MousePointer2 }[] = [
  { id: "select", label: "Select", shortcut: "V", Icon: MousePointer2 },
  { id: "razor", label: "Razor", shortcut: "B", Icon: Slice },
  { id: "hand", label: "Hand", shortcut: "H", Icon: Hand },
  { id: "zoom", label: "Zoom", shortcut: "Z", Icon: ZoomIn },
];

/** Track header chip colours — CSS variables so they follow the theme. */
const TRACK_COLORS: Record<string, string> = {
  video: "rgb(var(--color-track-video))",
  audio: "rgb(var(--color-track-audio))",
  text: "rgb(var(--color-track-text))",
};

/** Controls the App's global keymap calls into (Space, arrows, …). */
export interface TimelineControls {
  togglePlay: () => void;
  stepFrame: (direction: 1 | -1) => void;
  stepSecond: (direction: 1 | -1) => void;
  goToStart: () => void;
  goToEnd: () => void;
  zoomFit: () => void;
  addMarker: () => void;
  /** Step 4 editing commands (no-op with no selection / in debug mode). */
  splitAtPlayhead: () => void;
  deleteSelected: () => void;
  rippleDeleteSelected: () => void;
  duplicateSelected: () => void;
}

interface TrackFlagsState {
  visible: boolean;
  locked: boolean;
  muted: boolean;
  solo: boolean;
}

const DEFAULT_FLAGS: TrackFlagsState = { visible: true, locked: false, muted: false, solo: false };

interface TimelineProps {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  snap: boolean;
  onSnapChange: (snap: boolean) => void;
  ripple: boolean;
  onRippleChange: (ripple: boolean) => void;
  magnet: boolean;
  onMagnetChange: (magnet: boolean) => void;
  zoomPct: number;
  onZoomChange: (zoomPct: number) => void;
  maximized: boolean;
  onToggleMaximize: () => void;
  showMeters: boolean;
  controlsRef: MutableRefObject<TimelineControls | null>;
  onFpsChange: (fps: number | null) => void;
  onToast: (message: string) => void;
  /** Step 11: open the Captions & AI panel. */
  onOpenCaptions: () => void;
  /** Workspace highlight — Audio highlights A1, Captions highlights T1. */
  highlightTrackId?: string | null;
}

function newClipId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

/**
 * Timeline (Steps 3–4): the lanes are a single virtualized Canvas 2D
 * element (TimelineCanvas); the toolbar, track headers, and meters
 * stay DOM. Clips come from the project store — move/trim/split/
 * delete/duplicate dispatch undoable commands (Ctrl+Z / Ctrl+Shift+Z).
 *
 * The 500-clip debug dataset is the one exception: it is a stress
 * test, not a project, so it bypasses the store and edits to it are
 * local-only (labelled "debug" in the toolbar). Play (Space) is real
 * now — the engine in the Program monitor advances the shared
 * playhead (Step 8).
 */
export default function Timeline({
  tool,
  onToolChange,
  snap,
  onSnapChange,
  ripple,
  onRippleChange,
  magnet,
  onMagnetChange,
  zoomPct,
  onZoomChange,
  maximized,
  onToggleMaximize,
  showMeters,
  controlsRef,
  onFpsChange,
  onToast,
  onOpenCaptions,
  highlightTrackId = null,
}: TimelineProps) {
  // Audit fix: track flags (eye/lock/mute/solo) used to be local
  // React state here, so Mute/Solo/eye did nothing outside the
  // timeline. They now live in the shared track-flags store, which
  // the playback engine reads — mute/solo gate audio, eye hides the
  // layer in the Program monitor.
  const flags = useTrackFlagsStore((s) => s.flags);
  const ensureTracks = useTrackFlagsStore((s) => s.ensureTracks);
  const toggleFlag = useTrackFlagsStore((s) => s.toggleFlag);
  // Step 4: the project store owns the clips; the canvas renders them
  // through the adapter. Selection lives in the store too (the
  // Inspector needs it).
  const project = useProjectStore((s) => s.project);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const storeClips = projectToTimelineClips(project);
  const selectedKeyframe = useCreativeUiStore((s) => s.selectedKeyframe);

  const handleKeyframeMoveCommit = useCallback(
    (clipId: string, property: string, fromTimeUs: number, toTimeUs: number) => {
      useProjectStore
        .getState()
        .dispatch(moveKeyframeCommand(clipId, property, fromTimeUs, toTimeUs));
      useCreativeUiStore.getState().selectKeyframe({ clipId, property, timeUs: toTimeUs });
    },
    [],
  );
  const [debugMode, setDebugMode] = useState(false);
  const [debugClips, setDebugClips] = useState<TimelineClip[]>(() => buildDebugClips());
  const clips = debugMode ? debugClips : storeClips;
  // Unlimited tracks: the lanes come from the project's tracks (the
  // 500-clip debug dataset keeps the fixed four seed tracks — it is
  // a stress dataset, not a project).
  const timelineTracks = useMemo(
    () => (debugMode ? TIMELINE_TRACKS : projectToTimelineTracks(project)),
    [debugMode, project],
  );
  useEffect(() => {
    ensureTracks(timelineTracks.map((t) => t.id));
  }, [ensureTracks, timelineTracks]);
  // Step 8: the playhead and transport live in the playback store —
  // the Program monitor's engine advances it, and the timeline,
  // monitor and keymap all read the same value.
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const playing = usePlaybackStore((s) => s.playing);
  const rate = usePlaybackStore((s) => s.rate);
  const inUs = usePlaybackStore((s) => s.inUs);
  const outUs = usePlaybackStore((s) => s.outUs);
  const [markers, setMarkers] = useState<number[]>([]);
  // Audit fix: right-click clip context menu (Delete / Ripple Delete /
  // Duplicate / Split) — the clip under the cursor is selected first.
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clipId: string;
  } | null>(null);
  useEffect(() => {
    if (contextMenu === null) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target !== null &&
        document.querySelector('[data-testid="clip-context-menu"]')?.contains(target) !== true
      ) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);
  // Step 11: beat markers from the AI store — drawn on the ruler
  // and fed into snapping (when Snap is on), like clip edges.
  const beatMarkers = useBeatStore((s) => s.markersUs);
  const [scrollUs, setScrollUs] = useState(0);
  const [scrollY, setScrollY] = useState(0);
  const [fps, setFps] = useState<number | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  // Fix round 2 — custom thin horizontal scrollbar for the timeline
  // ONLY (a deliberate exception to the hidden-scrollbar rule).
  // A native scrollbar was tried first, but its thumb cannot be
  // drag-tested in headless Chromium (Playwright mouse drags never
  // engage a native thumb there — verified on a plain test page),
  // so the bar is a pointer-driven thumb on a 6px track instead:
  // dragging it, clicking the track, arrow keys, and the canvas
  // wheel all drive the same virtual `scrollUs`, so the
  // playhead/ruler stay in sync. The thumb's size and position are
  // derived from scrollUs, so it can never drift from the canvas.
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const durationUs = timelineDurationUs(clips);
  const contentWidthPx = Math.max(1, Math.ceil(durationUs * pxPerUs(zoomPct)));
  const viewDurationUs = trackWidth > 0 ? pxToUs(trackWidth, zoomPct) : 0;
  const maxScrollUs = Math.max(0, durationUs - viewDurationUs);
  const thumbWidthPx =
    trackWidth === 0 || contentWidthPx <= trackWidth
      ? trackWidth
      : Math.max(24, Math.floor((trackWidth * trackWidth) / contentWidthPx));
  const thumbLeftPx =
    maxScrollUs <= 0 || trackWidth === 0
      ? 0
      : (Math.min(scrollUs, maxScrollUs) / maxScrollUs) * (trackWidth - thumbWidthPx);
  useEffect(() => {
    const el = trackRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const update = () => setTrackWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Thumb drag (pointer capture keeps the moves coming to the thumb
  // even when the pointer leaves it). The drag maps pointer travel
  // across the free track to scrollUs, from the scroll position
  // captured at pointer-down, so re-renders mid-drag cannot fight it.
  const thumbDragRef = useRef<{ startX: number; startScrollUs: number } | null>(null);
  const onThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (maxScrollUs <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    thumbDragRef.current = { startX: event.clientX, startScrollUs: scrollUs };
  };
  const onThumbPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = thumbDragRef.current;
    if (drag === null || maxScrollUs <= 0 || trackWidth - thumbWidthPx <= 0) return;
    const dx = event.clientX - drag.startX;
    const next =
      drag.startScrollUs + (dx / (trackWidth - thumbWidthPx)) * maxScrollUs;
    setScrollUs(Math.min(maxScrollUs, Math.max(0, Math.round(next))));
  };
  const onThumbPointerUp = () => {
    thumbDragRef.current = null;
  };
  const onTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (maxScrollUs <= 0 || trackWidth - thumbWidthPx <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio =
      (event.clientX - rect.left - thumbWidthPx / 2) / (trackWidth - thumbWidthPx);
    setScrollUs(
      Math.min(maxScrollUs, Math.max(0, Math.round(ratio * maxScrollUs))),
    );
  };
  const onThumbKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (maxScrollUs <= 0) return;
    const stepUs = 1_000_000;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setScrollUs(Math.min(maxScrollUs, scrollUs + stepUs));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setScrollUs(Math.max(0, scrollUs - stepUs));
    } else if (event.key === "Home") {
      event.preventDefault();
      setScrollUs(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setScrollUs(maxScrollUs);
    }
  };

  const handleFpsChange = useCallback(
    (next: number) => {
      setFps(next);
      onFpsChange(next);
    },
    [onFpsChange],
  );

  const toggleDebug = useCallback(() => {
    setDebugMode((current) => {
      const next = !current;
      if (next) setDebugClips(buildDebugClips());
      usePlaybackStore.getState().seekTo(0);
      useProjectStore.getState().selectClip(null);
      setMarkers([]);
      setScrollUs(0);
      setScrollY(0);
      usePlaybackStore.getState().setPlaying(false);
      return next;
    });
  }, []);

  const zoomFit = useCallback(() => {
    const width = canvasWrapRef.current?.clientWidth ?? 960;
    const durationSeconds = Math.max(1, durationUs / 1_000_000);
    const fit = Math.round((width / (durationSeconds * pxPerSecond(100))) * 100);
    onZoomChange(clampZoom(fit));
    setScrollUs(0);
    setScrollY(0);
  }, [durationUs, onZoomChange]);

  const addMarker = useCallback(() => {
    setMarkers((prev) => [...prev, playheadUs].sort((a, b) => a - b));
  }, [playheadUs]);

  // ---- Step 4 edit commits (one undoable command each) ----------------
  // (Track flag sets are defined here — before the callbacks that
  // read them — so the drop handler can see the locked tracks.)
  const hiddenTrackIds = useMemo(
    () =>
      new Set(
        timelineTracks.filter((t) => flags[t.id]?.visible === false).map((t) => t.id),
      ),
    [flags, timelineTracks],
  );
  const lockedTrackIds = useMemo(
    () =>
      new Set(
        timelineTracks.filter((t) => flags[t.id]?.locked === true).map((t) => t.id),
      ),
    [flags, timelineTracks],
  );

  const handleMoveCommit = useCallback(
    (clipId: string, deltaUs: number) => {
      if (debugMode) {
        setDebugClips((prev) => moveClip(prev, clipId, deltaUs));
        return;
      }
      useProjectStore.getState().dispatch(moveClipCommand(clipId, deltaUs));
    },
    [debugMode],
  );

  const handleTrimCommit = useCallback(
    (clipId: string, edge: "left" | "right", deltaUs: number) => {
      if (debugMode) {
        setDebugClips((prev) => trimClip(prev, clipId, edge, deltaUs));
        return;
      }
      useProjectStore.getState().dispatch(trimClipCommand(clipId, edge, deltaUs));
    },
    [debugMode],
  );

  const handleSplitCommit = useCallback(
    (clipId: string, atUs: number) => {
      if (debugMode) {
        onToast("Split is disabled in 500-clip debug mode — it is a stress test, not a project");
        return;
      }
      useProjectStore.getState().dispatch(splitClipCommand(clipId, atUs, newClipId("clip-split")));
    },
    [debugMode, onToast],
  );

  // ---- Step 7: drop a Project panel asset onto the timeline ------------
  // Unlimited tracks: every drop creates its OWN NEW track above the
  // existing tracks of that kind (AddTrack command, kind by media
  // type) and lands the clip on it at the drop time — one undoable
  // command, one Ctrl+Z removes track and clip together.
  const mediaVersion = useMediaCacheVersion();
  const handleDropAsset = useCallback(
    (assetId: string, _trackId: string, timeUs: number) => {
      if (debugMode) {
        onToast("Drag-to-timeline is disabled in 500-clip debug mode — it is a stress test, not a project");
        return;
      }
      const store = useProjectStore.getState();
      const asset = store.project.assets.find((a) => a.id === assetId);
      if (asset === undefined) {
        onToast("That asset is no longer in the project");
        return;
      }
      const kind: TrackKind = asset.mediaType === "audio" ? "Audio" : "Video";
      const track = createTrackForKind(store.project, kind);
      const clip = buildClipFromAsset(asset, Math.max(0, timeUs), newClipId("clip-drop"));
      store.dispatch(addClipOnNewTrackCommand(track, clip));
      store.selectClip(clip.id);
      onToast(`Added to new track ${track.label}`);
    },
    [debugMode, onToast],
  );

  // ---- Add track button (unlimited tracks) ------------------------------
  const [addTrackKind, setAddTrackKind] = useState<TrackKind>("Video");
  const handleAddTrack = useCallback(() => {
    if (debugMode) {
      onToast("Add track is disabled in 500-clip debug mode — it is a stress test, not a project");
      return;
    }
    const store = useProjectStore.getState();
    const track = createTrackForKind(store.project, addTrackKind);
    store.dispatch(addTrackCommand(track));
    onToast(`Added track ${track.label}`);
  }, [addTrackKind, debugMode, onToast]);

  const splitAtPlayhead = useCallback(() => {
    const store = useProjectStore.getState();
    const selected = store.selectedClipId;
    if (selected === null) {
      onToast("Select a clip first to split it");
      return;
    }
    if (debugMode) {
      onToast("Split is disabled in 500-clip debug mode — it is a stress test, not a project");
      return;
    }
    store.dispatch(splitClipCommand(selected, playheadUs, newClipId("clip-split")));
  }, [debugMode, onToast, playheadUs]);

  const deleteSelected = useCallback(() => {
    const store = useProjectStore.getState();
    const selected = store.selectedClipId;
    if (selected === null) return;
    if (debugMode) {
      setDebugClips((prev) => prev.filter((c) => c.id !== selected));
      store.selectClip(null);
      return;
    }
    store.dispatch(deleteClipCommand(selected));
    store.selectClip(null);
  }, [debugMode]);

  const rippleDeleteSelected = useCallback(() => {
    const store = useProjectStore.getState();
    const selected = store.selectedClipId;
    if (selected === null) return;
    if (debugMode) {
      onToast("Ripple delete is disabled in 500-clip debug mode");
      return;
    }
    store.dispatch(rippleDeleteCommand(selected));
    store.selectClip(null);
  }, [debugMode, onToast]);

  const duplicateSelected = useCallback(() => {
    const store = useProjectStore.getState();
    const selected = store.selectedClipId;
    if (selected === null) {
      onToast("Select a clip first to duplicate it");
      return;
    }
    if (debugMode) {
      onToast("Duplicate is disabled in 500-clip debug mode");
      return;
    }
    const location = findClipLocation(store.project, selected);
    if (location === null) return;
    const { track, clip } = location;
    const copy: Clip = {
      ...clip,
      id: newClipId("clip-copy"),
      name: `${clip.name} copy`,
      seed: clip.seed + 1,
      keyframes: clip.keyframes.map((k) => ({ ...k })),
      effects: clip.effects.map((e) => ({ ...e, params: { ...e.params } })),
      speedCurve: clip.speedCurve.map((p) => ({ ...p })),
      transform: { ...clip.transform },
    };
    // Place the copy right after the original when there is room,
    // otherwise at the end of the track.
    const clipEnd = clip.timelineStartUs + clip.timelineDurationUs;
    const next = track.clips
      .filter((c) => c.timelineStartUs >= clipEnd)
      .sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0];
    if (next === undefined || next.timelineStartUs >= clipEnd + clip.timelineDurationUs) {
      copy.timelineStartUs = clipEnd;
    } else {
      const trackEnd = track.clips.reduce(
        (max, c) => Math.max(max, c.timelineStartUs + c.timelineDurationUs),
        0,
      );
      copy.timelineStartUs = trackEnd;
    }
    store.dispatch(addClipCommand(track.id, copy));
    store.selectClip(copy.id);
  }, [debugMode, onToast]);

  // Expose timeline controls to the App-level keymap. The transport
  // (play/pause, frame step, goto) writes the playback store; the
  // engine in the Program monitor advances the playhead while
  // playing, so there is no local mock-play loop any more (Step 8).
  useEffect(() => {
    const controls: TimelineControls = {
      togglePlay: () => usePlaybackStore.getState().togglePlay(),
      stepFrame: (direction) => {
        const store = usePlaybackStore.getState();
        store.setPlaying(false);
        store.seekTo(
          Math.min(
            durationUs,
            Math.max(0, framesToUs(usToFrames(store.playheadUs) + direction)),
          ),
        );
      },
      stepSecond: (direction) => {
        const store = usePlaybackStore.getState();
        store.setPlaying(false);
        store.seekTo(
          Math.min(durationUs, Math.max(0, store.playheadUs + direction * 1_000_000)),
        );
      },
      goToStart: () => {
        const store = usePlaybackStore.getState();
        store.setPlaying(false);
        store.seekTo(0);
      },
      goToEnd: () => {
        const store = usePlaybackStore.getState();
        store.setPlaying(false);
        store.seekTo(durationUs);
      },
      zoomFit,
      addMarker,
      splitAtPlayhead,
      deleteSelected,
      rippleDeleteSelected,
      duplicateSelected,
    };
    controlsRef.current = controls;
    return () => {
      controlsRef.current = null;
    };
  }, [
    controlsRef,
    durationUs,
    zoomFit,
    addMarker,
    splitAtPlayhead,
    deleteSelected,
    rippleDeleteSelected,
    duplicateSelected,
  ]);

  const handleScrollChange = useCallback((nextUs: number, nextY: number) => {
    setScrollUs(nextUs);
    setScrollY(nextY);
  }, []);

  const toggleButtonClass = (active: boolean) =>
    `rounded-control p-1 transition-colors duration-ui ease-out hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
      active ? "bg-accent/15 text-accent" : "text-ink-secondary hover:text-ink"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      {/* Timeline toolbar — single slim row directly above the lanes.
          The old "TIMELINE" header bar and the hint strip underneath
          are gone; the playhead timecode, Playing / debug badges and
          the maximize button moved here so nothing is lost. */}
      <div className="flex h-10 shrink-0 flex-wrap items-center gap-1 border-b border-hairline px-2">
        <div className="flex items-center gap-0.5" role="group" aria-label="Tools">
          {TOOLS.map(({ id, label, shortcut, Icon }) => {
            const active = tool === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                aria-label={`${label} tool (${shortcut})`}
                title={`${label} tool (${shortcut})`}
                onClick={() => onToolChange(id)}
                className={toggleButtonClass(active)}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <span className="mx-1 h-5 w-px bg-hairline" aria-hidden="true" />

        {/* Audit fix: visible delete — before this, Delete existed
            only as a keyboard shortcut. */}
        <button
          type="button"
          aria-label="Delete selected clip"
          title="Delete selected clip (Delete)"
          disabled={selectedClipId === null}
          onClick={deleteSelected}
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled disabled:hover:bg-transparent"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex items-center gap-0.5" role="group" aria-label="Timeline toggles">
          <button
            type="button"
            aria-pressed={snap}
            aria-label="Toggle snapping (S)"
            title="Toggle snapping (S)"
            onClick={() => onSnapChange(!snap)}
            className={toggleButtonClass(snap)}
          >
            <Magnet className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={ripple}
            aria-label="Toggle ripple edit"
            title="Ripple edit — delete with Ripple on uses ripple delete (Shift+Delete)"
            onClick={() => onRippleChange(!ripple)}
            className={toggleButtonClass(ripple)}
          >
            <Waves className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={magnet}
            aria-label="Toggle magnet"
            title="Magnet — visual only in Step 3"
            onClick={() => onMagnetChange(!magnet)}
            className={toggleButtonClass(magnet)}
          >
            <Magnet className="h-4 w-4 rotate-90" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Add marker (M)"
            title="Add marker at playhead (M)"
            onClick={addMarker}
            className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Flag className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Auto-Captions"
            title="Auto-Captions — Whisper captions, subtitles, beat detection (Step 11)"
            onClick={onOpenCaptions}
            className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Captions className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <span className="mx-1 h-5 w-px bg-hairline" aria-hidden="true" />

        <button
          type="button"
          aria-pressed={debugMode}
          aria-label="Toggle 500-clip debug dataset"
          title="Debug: load the deterministic 500-clip dataset and show the FPS counter. It is a stress test, not a project — it bypasses the store and its edits are not undoable."
          onClick={toggleDebug}
          className={`flex items-center gap-1 rounded-control border px-2 py-1 text-xs transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
            debugMode
              ? "border-accent/50 bg-accent/15 text-accent"
              : "border-hairline bg-raised text-ink-secondary hover:text-ink"
          }`}
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          500 clips
        </button>

        <span className="mx-1 h-5 w-px bg-hairline" aria-hidden="true" />

        {/* Unlimited tracks: add an empty track above the existing
            tracks of the chosen kind. */}
        <div className="flex items-center gap-1" role="group" aria-label="Add track">
          <label className="sr-only" htmlFor="add-track-kind">
            Track kind
          </label>
          <select
            id="add-track-kind"
            value={addTrackKind}
            onChange={(event) => setAddTrackKind(event.target.value as TrackKind)}
            title="Kind of track to add"
            className="h-7 rounded-control border border-hairline bg-raised px-1 text-xs text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="Video">Video</option>
            <option value="Audio">Audio</option>
            <option value="Text">Text</option>
          </select>
          <button
            type="button"
            aria-label="Add track"
            title="Add track — an empty track above the existing tracks of the chosen kind (undoable)"
            onClick={handleAddTrack}
            className="flex items-center gap-1 rounded-control border border-hairline bg-raised px-2 py-1 text-xs text-ink-secondary transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Track
          </button>
        </div>

        <span className="flex-1" />

        <span className="hidden font-mono text-[11px] text-ink-disabled md:inline" title="Playhead timecode">
          {formatTimecode(playheadUs)}
        </span>
        {playing && (
          <span className="rounded-control bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent">
            Playing{rate !== 0 && rate !== 1 ? ` ${rate > 0 ? `${rate}×` : `−${Math.abs(rate)}×`}` : ""}
          </span>
        )}
        {debugMode && (
          <span className="hidden rounded-control bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning md:inline">
            Debug dataset — edits are local only, not undoable
          </span>
        )}
        <button
          type="button"
          aria-label={maximized ? "Restore timeline" : "Maximize timeline"}
          title={maximized ? "Restore timeline" : "Maximize timeline"}
          onClick={onToggleMaximize}
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {maximized ? (
            <Minimize2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="timeline-zoom">
            Timeline zoom
          </label>
          <input
            id="timeline-zoom"
            type="range"
            min={25}
            max={400}
            step={25}
            value={zoomPct}
            onChange={(event) => onZoomChange(Number(event.target.value))}
            aria-label="Timeline zoom"
            title="Timeline zoom (Ctrl+Wheel also zooms)"
            className="w-24 accent-accent sm:w-32"
          />
          <span
            data-testid="timeline-zoom-label"
            className="w-11 text-right font-mono text-[11px] text-ink-secondary"
            aria-label={`Zoom ${zoomPct} percent`}
          >
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={zoomFit}
            title="Zoom timeline to fit (\)"
            className="rounded-control border border-hairline bg-raised px-2 py-1 text-xs text-ink-secondary transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Fit
          </button>
        </div>
      </div>

      {/* Tracks: DOM headers (left) + canvas lanes (right) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex w-44 shrink-0 flex-col border-r border-hairline bg-raised">
          <div
            className="flex shrink-0 items-center border-b border-hairline px-2 text-[11px] font-medium text-ink-secondary"
            style={{ height: RULER_HEIGHT_PX }}
          >
            Tracks
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <div style={{ transform: `translateY(${-scrollY}px)` }}>
              {timelineTracks.map((track) => {
                const trackFlags = flags[track.id] ?? DEFAULT_FLAGS;
                const color = TRACK_COLORS[track.kind] ?? "rgb(var(--color-track-video))";
                const highlighted = track.id === highlightTrackId;
                return (
                  <div
                    key={track.id}
                    className={`flex items-center gap-1 border-b border-hairline px-2 ${
                      highlighted ? "bg-accent/10 ring-1 ring-inset ring-accent/50" : "bg-raised"
                    }`}
                    style={{ height: track.heightPx }}
                  >
                    <span
                      className="w-6 shrink-0 rounded-sm px-1 py-0.5 text-center font-mono text-[11px] font-semibold text-white"
                      style={{ backgroundColor: color }}
                    >
                      {track.label}
                    </span>
                    <span className="flex-1" />
                    <button
                      type="button"
                      aria-pressed={trackFlags.visible}
                      aria-label={`${track.label} visibility`}
                      title={`${track.label}: toggle visibility`}
                      onClick={() => toggleFlag(track.id, "visible")}
                      className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {trackFlags.visible ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 text-ink-disabled" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-pressed={trackFlags.locked}
                      aria-label={`${track.label} lock`}
                      title={`${track.label}: toggle lock — locked tracks cannot be moved or trimmed`}
                      onClick={() => toggleFlag(track.id, "locked")}
                      className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {trackFlags.locked ? (
                        <Lock className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                      ) : (
                        <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                    {/* AUDIT FIX — mute/solo used to render only on
                        audio-kind tracks, so a video clip's own audio
                        could never be muted per-track. Video tracks
                        carry an audio stream, so they get the same
                        buttons; the text track (T1) has no audio. */}
                    {track.kind === "audio" || track.kind === "video" ? (
                      <>
                        <button
                          type="button"
                          aria-pressed={trackFlags.muted}
                          aria-label={`${track.label} mute`}
                          title={`${track.label}: toggle mute — muted tracks are silent in playback and export`}
                          onClick={() => toggleFlag(track.id, "muted")}
                          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {trackFlags.muted ? (
                            <VolumeX className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-pressed={trackFlags.solo}
                          aria-label={`${track.label} solo`}
                          title={`${track.label}: toggle solo — when any track is soloed, only soloed tracks are audible`}
                          onClick={() => toggleFlag(track.id, "solo")}
                          className={`rounded-control px-1 py-0.5 text-[11px] font-semibold transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                            trackFlags.solo ? "bg-accent/15 text-accent" : "text-ink-secondary hover:text-ink"
                          }`}
                        >
                          S
                        </button>
                      </>
                    ) : (
                      <span className="w-4" aria-hidden="true" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={canvasWrapRef} className="relative min-h-0 min-w-0 flex-1">
            <TimelineCanvas
            clips={clips}
            tracks={timelineTracks}
            playheadUs={playheadUs}
            selectedClipId={selectedClipId}
            markers={markers}
            beatMarkers={beatMarkers}
            zoomPct={zoomPct}
            scrollUs={scrollUs}
            scrollY={scrollY}
            snap={snap}
            tool={tool}
            playing={playing}
            hiddenTrackIds={hiddenTrackIds}
            lockedTrackIds={lockedTrackIds}
            highlightTrackId={highlightTrackId}
            inUs={inUs}
            outUs={outUs}
            onPlayheadChange={(us) => usePlaybackStore.getState().seekTo(us)}
            onSelect={(clipId) => useProjectStore.getState().selectClip(clipId)}
            onMoveCommit={handleMoveCommit}
            onTrimCommit={handleTrimCommit}
            onSplitCommit={handleSplitCommit}
            selectedKeyframe={selectedKeyframe}
            onKeyframeSelect={(clipId, property, timeUs) =>
              useCreativeUiStore.getState().selectKeyframe({ clipId, property, timeUs })
            }
            onKeyframeMoveCommit={handleKeyframeMoveCommit}
            onScrollChange={handleScrollChange}
            onZoomChange={onZoomChange}
            onFpsChange={handleFpsChange}
            mediaVersion={mediaVersion}
            onDropAsset={handleDropAsset}
            onContextMenu={(info) =>
              setContextMenu({ x: info.clientX, y: info.clientY, clipId: info.clipId })
            }
          />
          {(debugMode || fps !== null) && (
            <div
              data-testid="timeline-fps"
              className="pointer-events-none absolute right-2 top-[28px] rounded-control border border-hairline bg-raised/90 px-2 py-0.5 font-mono text-[11px] text-ink"
              title="Frames per second while mock-playing or dragging (rolling 500 ms window)"
            >
              {fps === null ? "—" : fps} fps{debugMode ? ` · ${clips.length} clips` : ""}
            </div>
          )}

          {/* Audit fix: right-click clip context menu. */}
          {contextMenu !== null && (
            <div
              role="menu"
              aria-label="Clip menu"
              data-testid="clip-context-menu"
              className="fixed z-50 min-w-52 rounded-control border border-hairline bg-raised py-1 shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
              style={{
                left: Math.min(contextMenu.x, window.innerWidth - 220),
                top: Math.min(contextMenu.y, window.innerHeight - 200),
              }}
            >
              <button
                type="button"
                role="menuitem"
                aria-label="Split at playhead"
                title="Split at playhead (Ctrl+B)"
                onClick={() => {
                  setContextMenu(null);
                  splitAtPlayhead();
                }}
                className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex items-center gap-2">
                  <Scissors className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  Split at playhead
                </span>
                <kbd className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">Ctrl+B</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Duplicate clip"
                title="Duplicate clip (Ctrl+D)"
                onClick={() => {
                  setContextMenu(null);
                  duplicateSelected();
                }}
                className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex items-center gap-2">
                  <Copy className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  Duplicate
                </span>
                <kbd className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">Ctrl+D</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Delete clip"
                title="Delete clip (Delete)"
                onClick={() => {
                  setContextMenu(null);
                  deleteSelected();
                }}
                className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] text-ink transition-colors duration-ui ease-out hover:bg-panel hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  Delete
                </span>
                <kbd className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">Delete</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Ripple delete clip"
                title="Ripple delete clip (Shift+Delete)"
                onClick={() => {
                  setContextMenu(null);
                  rippleDeleteSelected();
                }}
                className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] text-ink transition-colors duration-ui ease-out hover:bg-panel hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  Ripple delete
                </span>
                <kbd className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">Shift+Delete</kbd>
              </button>
            </div>
          )}
          </div>

          {/* Fix round 2 — thin visible horizontal scrollbar for the
              timeline ONLY (a deliberate exception to the hidden-
              scrollbar rule: every other panel stays bar-free). A
              custom pointer-driven thumb on a 6px track (see the
              drag handlers above) — a native scrollbar was tried
              first, but its thumb cannot be drag-tested in headless
              Chromium, so this custom bar replaces it. The thumb's
              size/position derive from scrollUs, so it can never
              drift from the canvas. Vertical track scrolling stays
              scrollbar-free, as before. */}
          <div
            ref={trackRef}
            data-testid="timeline-scrollbar"
            aria-label="Timeline horizontal scroll"
            title="Scroll the timeline left / right — drag the thin bar, click the track, or use the mouse wheel over the timeline"
            className="relative h-[6px] shrink-0 cursor-pointer"
            onPointerDown={onTrackPointerDown}
          >
            <div
              data-testid="timeline-scrollbar-thumb"
              role="slider"
              tabIndex={0}
              aria-label="Timeline scroll position"
              aria-valuemin={0}
              aria-valuemax={maxScrollUs}
              aria-valuenow={Math.min(scrollUs, maxScrollUs)}
              aria-valuetext={formatTimecode(Math.min(scrollUs, maxScrollUs))}
              title="Drag to scroll the timeline"
              className="absolute top-0 h-[6px] cursor-grab rounded-full bg-[rgb(var(--color-scrollbar-thumb))] hover:bg-accent active:cursor-grabbing"
              style={{ width: thumbWidthPx, left: thumbLeftPx }}
              onPointerDown={onThumbPointerDown}
              onPointerMove={onThumbPointerMove}
              onPointerUp={onThumbPointerUp}
              onPointerCancel={onThumbPointerUp}
              onKeyDown={onThumbKeyDown}
            />
          </div>
        </div>

        {showMeters && (
          <div
            className="flex w-12 shrink-0 flex-col items-center justify-center gap-1 border-l border-hairline bg-raised"
            aria-label="Timeline audio meters (mock)"
            title="Audio meters — mock levels; live meters arrive in a later step"
          >
            <span className="text-[10px] font-medium text-ink-secondary">L R</span>
            <span className="flex h-24 gap-1">
              <span className="flex w-2 items-end overflow-hidden rounded-sm bg-workspace">
                <span className="block h-3/5 w-full bg-success" />
              </span>
              <span className="flex w-2 items-end overflow-hidden rounded-sm bg-workspace">
                <span className="block h-2/5 w-full bg-success" />
              </span>
            </span>
            <span className="font-mono text-[10px] text-ink-disabled">−12</span>
          </div>
        )}
      </div>
    </div>
  );
}
