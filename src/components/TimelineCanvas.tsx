/**
 * Canvas timeline (Steps 3–4) — one HTML5 Canvas 2D element, virtualized.
 *
 * The canvas draws the ruler, the 4 track lanes, clips, markers, and
 * the playhead. Track headers stay DOM (in Timeline.tsx) and are kept
 * in vertical sync via the shared `scrollY`.
 *
 * Virtualization: only clips intersecting the visible time range are
 * drawn — `visibleClips()` in the model — and the count drawn per
 * frame is exposed as `window.__k3ycutLastDrawnClips` for the
 * Playwright FPS check. There is no DOM node per clip.
 *
 * Redraws happen on state change only; a requestAnimationFrame loop
 * runs only while mock-playing or dragging (scrub/move/trim), and the
 * FPS measured there is reported via `onFpsChange`.
 *
 * Step 4: clips come from the project store (via Timeline.tsx), and
 * edits are undoable commands. Dragging shows a live preview computed
 * with the pure Step 3 `moveClip`/`trimClip` helpers; exactly ONE
 * command is dispatched when the drag ends (on pointer-up), so one
 * drag is one undo step — pointermove never dispatches. The 500-clip
 * debug dataset bypasses the store (it is a stress test, not a
 * project); Timeline.tsx handles that case with local state.
 *
 * Theme: all colours are read from the CSS variables (`--color-*`)
 * on every draw, so the canvas follows the light/dark theme. The
 * playhead uses the accent colour, which is dark cyan (#00708F) in
 * the light theme so it stays visible on the light lanes.
 *
 * Mock data only: filmstrip stripes and waveforms are drawn from
 * deterministic seeds, not real thumbnails/audio — except when the
 * Step 7 media cache has real thumbnails/peaks for a clip's asset,
 * which the canvas then draws instead (progressively, as they arrive).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MIN_CLIP_DURATION_US,
  RULER_HEIGHT_PX,
  clipEndUs,
  generatePeaks,
  moveClip,
  snapTimeUs,
  trackEdgeTimesUs,
  trimClip,
  visibleClips,
} from "../timeline/model";
import type { TimelineClip, TimelineTrack, TimelineTrackKind } from "../timeline/model";
import {
  chooseTickIntervalUs,
  formatTimecode,
  pxPerUs,
  pxToUs,
  snapToFrameUs,
  usToFrames,
} from "../timeline/time";
import { getPeaks, getThumbnails } from "../media/indexer";
import { THUMB_INTERVAL_US } from "../media/thumbnails";
import type { ToolId } from "./Timeline";

export interface TimelineCanvasProps {
  clips: TimelineClip[];
  /** Tracks to draw — the project's tracks (unlimited), or the four
   * fixed seed tracks in 500-clip debug mode. */
  tracks: TimelineTrack[];
  playheadUs: number;
  selectedClipId: string | null;
  markers: number[];
  /** Step 11: beat markers (DSP detection) — drawn on the ruler
   * and fed into snapping when Snap is on, like clip edges. */
  beatMarkers?: number[];
  zoomPct: number;
  scrollUs: number;
  scrollY: number;
  snap: boolean;
  tool: ToolId;
  playing: boolean;
  /** Track ids whose eye toggle is off (drawn dimmed). */
  hiddenTrackIds: ReadonlySet<string>;
  /** Track ids whose lock toggle is on (clips can be selected, not moved). */
  lockedTrackIds: ReadonlySet<string>;
  /** Workspace highlight (Audio → A1, Captions → T1): tint the lane. */
  highlightTrackId?: string | null;
  /** Step 8: in/out points — the lanes outside the range are shaded. */
  inUs?: number | null;
  outUs?: number | null;
  onPlayheadChange: (us: number) => void;
  onSelect: (clipId: string | null) => void;
  /** One undoable command per finished drag — never called mid-drag. */
  onMoveCommit: (clipId: string, deltaUs: number) => void;
  onTrimCommit: (clipId: string, edge: "left" | "right", deltaUs: number) => void;
  onSplitCommit: (clipId: string, atUs: number) => void;
  /** Step 10: keyframe diamond selected (curve editor target). */
  selectedKeyframe?: { clipId: string; property: string; timeUs: number } | null;
  onKeyframeSelect?: (clipId: string, property: string, timeUs: number) => void;
  /** One undoable command per finished keyframe drag. */
  onKeyframeMoveCommit?: (
    clipId: string,
    property: string,
    fromTimeUs: number,
    toTimeUs: number,
  ) => void;
  onScrollChange: (scrollUs: number, scrollY: number) => void;
  onZoomChange: (zoomPct: number) => void;
  onFpsChange: (fps: number) => void;
  /**
   * Step 7: bumped whenever thumbnails/peaks arrive in the media
   * cache, so the canvas redraws with the real filmstrip/waveform.
   */
  mediaVersion: number;
  /** Step 7: a Project panel asset dropped onto the timeline. */
  onDropAsset?: (assetId: string, trackId: string, timeUs: number) => void;
  /** Audit fix: right-click on a clip — the parent shows the clip
   * context menu (Delete / Ripple Delete / Duplicate / Split). */
  onContextMenu?: (info: { clientX: number; clientY: number; clipId: string }) => void;
}

declare global {
  interface Window {
    __k3ycutLastDrawnClips?: number;
    __k3ycutFps?: number;
    /** Fix round 10: playhead/razor state for Playwright checks. */
    __k3ycutPlayheadUs?: number;
    __k3ycutRazorPreview?: {
      clipId: string;
      atUs: number;
      frame: number;
      x: number;
    } | null;
    __k3ycutTimelineClips?: Array<{
      id: string;
      trackId: string;
      startUs: number;
      durationUs: number;
    }>;
  }
}

/** Canvas colours, read from the theme CSS variables on every draw. */
interface CanvasTheme {
  lane: string;
  hairline: string;
  raised: string;
  textSecondary: string;
  accent: string;
  warning: string;
  track: Record<TimelineTrackKind, string>;
}

const FALLBACK_THEME: CanvasTheme = {
  lane: "30 33 43",
  hairline: "42 46 59",
  raised: "27 30 38",
  textSecondary: "154 160 176",
  accent: "0 212 255",
  warning: "255 176 32",
  track: { video: "59 130 246", audio: "20 184 166", text: "245 158 11" },
};

function cssChannels(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value === "" ? fallback : value;
}

function readCanvasTheme(): CanvasTheme {
  return {
    lane: cssChannels("--color-lane", FALLBACK_THEME.lane),
    hairline: cssChannels("--color-hairline", FALLBACK_THEME.hairline),
    raised: cssChannels("--color-raised", FALLBACK_THEME.raised),
    textSecondary: cssChannels("--color-ink-secondary", FALLBACK_THEME.textSecondary),
    accent: cssChannels("--color-accent", FALLBACK_THEME.accent),
    warning: cssChannels("--color-warning", FALLBACK_THEME.warning),
    track: {
      video: cssChannels("--color-track-video", FALLBACK_THEME.track.video),
      audio: cssChannels("--color-track-audio", FALLBACK_THEME.track.audio),
      text: cssChannels("--color-track-text", FALLBACK_THEME.track.text),
    },
  };
}

/** `rgb(<channels>)` or `rgb(<channels> / <alpha>)` from a channel string. */
function rgb(channels: string, alpha?: number): string {
  return alpha === undefined ? `rgb(${channels})` : `rgb(${channels} / ${alpha})`;
}

const HANDLE_PX = 7;
const SNAP_PX = 8;
/** Fix round 10: playhead head half-width (18 px wide head) and the
 * grab band around the playhead line (24 px wide, ruler + lanes). */
const PLAYHEAD_HEAD_HALF_PX = 9;
const PLAYHEAD_GRAB_PX = 12;
/** Keyframe diamond half-size in CSS pixels (hit radius a little larger). */
const KEYFRAME_PX = 5;
const KEYFRAME_HIT_PX = 8;

type DragMode =
  | { kind: "scrub"; grabOffsetUs: number }
  | { kind: "razorTouch"; clipId: string }
  | { kind: "move"; clipId: string; startX: number; origStartUs: number }
  | { kind: "trim"; clipId: string; edge: "left" | "right"; startX: number; orig: TimelineClip }
  | { kind: "pan"; startX: number; startY: number; origScrollUs: number; origScrollY: number }
  | {
      kind: "keyframe";
      clipId: string;
      property: string;
      timeUs: number;
      startX: number;
      origTimeUs: number;
    };

interface TrackRow {
  track: TimelineTrack;
  y: number;
}

type HitResult =
  | { zone: "ruler" }
  | { zone: "empty" }
  | { zone: "clip"; clip: TimelineClip; handle: "left" | "right" | null; timeUs: number }
  | { zone: "lane"; track: TimelineTrack; timeUs: number };

function trackRows(scrollY: number, tracks: TimelineTrack[]): TrackRow[] {
  const rows: TrackRow[] = [];
  let y = RULER_HEIGHT_PX - scrollY;
  for (const track of tracks) {
    rows.push({ track, y });
    y += track.heightPx;
  }
  return rows;
}

function totalContentHeight(tracks: TimelineTrack[]): number {
  return (
    RULER_HEIGHT_PX +
    tracks.reduce((sum, t) => sum + t.heightPx, 0)
  );
}

export default function TimelineCanvas(props: TimelineCanvasProps) {
  const {
    clips,
    playheadUs,
    selectedClipId,
    markers,
    beatMarkers = [],
    zoomPct,
    scrollUs,
    scrollY,
    tool,
    playing,
    hiddenTrackIds,
    lockedTrackIds,
    inUs,
    outUs,
    onPlayheadChange,
    onSelect,
    onSplitCommit,
    onScrollChange,
    onZoomChange,
    onFpsChange,
    mediaVersion,
    onDropAsset,
    onContextMenu,
    selectedKeyframe,
    onKeyframeSelect,
    onKeyframeMoveCommit,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 960, height: 220 });
  const [hover, setHover] = useState<{ clipId: string | null; handle: "left" | "right" | null }>({
    clipId: null,
    handle: null,
  });
  const dragRef = useRef<DragMode | null>(null);
  const [dragKind, setDragKind] = useState<DragMode["kind"] | null>(null);
  const dragging = dragKind !== null;
  const scrubbing = dragKind === "scrub";
  /** Fix round 10: pointer is over the ruler / playhead grab band
   * (drives the ew-resize cursor + head highlight). */
  const [hoverZone, setHoverZone] = useState<"ruler" | "playhead" | null>(null);
  /** Fix round 10: razor hover preview — the exact frame a click
   * (or touch release) would cut at. Null = no preview line. */
  const [razorPreview, setRazorPreview] = useState<{
    clipId: string;
    atUs: number;
  } | null>(null);
  const razorPreviewRef = useRef<typeof razorPreview>(null);
  const setRazorPreviewState = useCallback((next: typeof razorPreview) => {
    razorPreviewRef.current = next;
    setRazorPreview(next);
  }, []);
  /** Live drag preview (null = draw `props.clips` directly). */
  const [previewClips, setPreviewClips] = useState<TimelineClip[] | null>(null);
  const previewRef = useRef<TimelineClip[] | null>(null);
  const setPreview = useCallback((next: TimelineClip[] | null) => {
    previewRef.current = next;
    setPreviewClips(next);
  }, []);
  /** Live keyframe-drag preview (null = draw the clip's own keyframes). */
  const [kfPreview, setKfPreview] = useState<{
    clipId: string;
    property: string;
    timeUs: number;
    newTimeUs: number;
  } | null>(null);
  const kfPreviewRef = useRef<typeof kfPreview>(null);
  const setKfPreviewState = useCallback((next: typeof kfPreview) => {
    kfPreviewRef.current = next;
    setKfPreview(next);
  }, []);
  const peaksRef = useRef(new Map<number, number[]>());
  const latestRef = useRef(props);
  latestRef.current = props;

  const maxScrollY = Math.max(0, totalContentHeight(props.tracks) - size.height);

  // Container size via ResizeObserver (jsdom has none — keep the default).
  useEffect(() => {
    const el = containerRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const rect = entry.contentRect;
      setSize({
        width: Math.max(100, Math.floor(rect.width)),
        height: Math.max(80, Math.floor(rect.height)),
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const peaksFor = useCallback((seed: number): number[] => {
    const cached = peaksRef.current.get(seed);
    if (cached !== undefined) return cached;
    const peaks = generatePeaks(seed, 64);
    peaksRef.current.set(seed, peaks);
    return peaks;
  }, []);

  // ---- Drawing ---------------------------------------------------------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return; // jsdom has no 2d context.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(size.width * dpr));
    canvas.height = Math.max(1, Math.floor(size.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const p = latestRef.current;
    const theme = readCanvasTheme();
    const drawClips = previewRef.current ?? p.clips;
    const pxPerMicro = pxPerUs(p.zoomPct);
    const viewStartUs = p.scrollUs;
    const viewEndUs = p.scrollUs + pxToUs(size.width, p.zoomPct);
    const rows = trackRows(p.scrollY, p.tracks);

    // Background.
    ctx.fillStyle = rgb(theme.lane);
    ctx.fillRect(0, 0, size.width, size.height);

    // Ruler.
    ctx.fillStyle = rgb(theme.raised);
    ctx.fillRect(0, 0, size.width, RULER_HEIGHT_PX);
    ctx.strokeStyle = rgb(theme.hairline);
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT_PX + 0.5);
    ctx.lineTo(size.width, RULER_HEIGHT_PX + 0.5);
    ctx.stroke();
    const intervalUs = chooseTickIntervalUs(p.zoomPct);
    const firstTick = Math.ceil(viewStartUs / intervalUs) * intervalUs;
    ctx.font = "10px 'JetBrains Mono', ui-monospace, monospace";
    ctx.textBaseline = "top";
    for (let t = firstTick; t <= viewEndUs; t += intervalUs) {
      const x = Math.round((t - viewStartUs) * pxPerMicro);
      ctx.strokeStyle = rgb(theme.hairline);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_HEIGHT_PX - 6);
      ctx.lineTo(x + 0.5, RULER_HEIGHT_PX);
      ctx.stroke();
      ctx.fillStyle = rgb(theme.textSecondary);
      ctx.fillText(formatTimecode(t), x + 4, 6);
    }

    // Track lanes.
    for (const { track, y } of rows) {
      if (y + track.heightPx < RULER_HEIGHT_PX || y > size.height) continue;
      ctx.fillStyle = rgb(theme.lane);
      ctx.fillRect(0, y, size.width, track.heightPx);
      if (track.id === p.highlightTrackId) {
        ctx.fillStyle = rgb(theme.accent, 0.1);
        ctx.fillRect(0, y, size.width, track.heightPx);
      }
      ctx.strokeStyle = rgb(theme.hairline);
      ctx.beginPath();
      ctx.moveTo(0, y + track.heightPx - 0.5);
      ctx.lineTo(size.width, y + track.heightPx - 0.5);
      ctx.stroke();
    }

    // Step 8: shade the lanes outside the in/out range (when set),
    // and mark the in/out edges on the ruler.
    if (p.inUs !== null && p.inUs !== undefined) {
      const inX = Math.round((p.inUs - viewStartUs) * pxPerMicro);
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      if (inX > 0) ctx.fillRect(0, RULER_HEIGHT_PX, Math.min(inX, size.width), size.height - RULER_HEIGHT_PX);
      ctx.strokeStyle = rgb(theme.accent);
      ctx.beginPath();
      ctx.moveTo(inX + 0.5, RULER_HEIGHT_PX);
      ctx.lineTo(inX + 0.5, size.height);
      ctx.stroke();
    }
    if (p.outUs !== null && p.outUs !== undefined) {
      const outX = Math.round((p.outUs - viewStartUs) * pxPerMicro);
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      if (outX < size.width) ctx.fillRect(Math.max(outX, 0), RULER_HEIGHT_PX, size.width - Math.max(outX, 0), size.height - RULER_HEIGHT_PX);
      ctx.strokeStyle = rgb(theme.accent);
      ctx.beginPath();
      ctx.moveTo(outX + 0.5, RULER_HEIGHT_PX);
      ctx.lineTo(outX + 0.5, size.height);
      ctx.stroke();
    }

    // Clips — virtualized: only the visible slice is drawn.
    const visible = visibleClips(drawClips, viewStartUs, viewEndUs);
    window.__k3ycutLastDrawnClips = visible.length;
    const rowByTrack = new Map(rows.map((r) => [r.track.id, r]));
    for (const clip of visible) {
      const row = rowByTrack.get(clip.trackId);
      if (row === undefined) continue;
      const { track, y } = row;
      if (y + track.heightPx < RULER_HEIGHT_PX || y > size.height) continue;
      const color = theme.track[clip.kind];
      const x = Math.round((clip.startUs - viewStartUs) * pxPerMicro);
      const w = Math.max(2, Math.round(clip.durationUs * pxPerMicro));
      const clipTop = y + 2;
      const clipH = track.heightPx - 4;
      const dimmed = p.hiddenTrackIds.has(track.id);
      ctx.save();
      if (dimmed) ctx.globalAlpha = 0.35;

      // Body.
      ctx.fillStyle = rgb(color, 0.2);
      ctx.beginPath();
      ctx.roundRect(x, clipTop, w, clipH, 4);
      ctx.fill();
      // Colour-coded header strip.
      ctx.fillStyle = rgb(color);
      ctx.beginPath();
      ctx.roundRect(x, clipTop, w, 14, [4, 4, 0, 0]);
      ctx.fill();
      // Border + selection outline.
      ctx.strokeStyle =
        clip.id === p.selectedClipId ? rgb(theme.accent) : "rgba(255,255,255,0.2)";
      ctx.lineWidth = clip.id === p.selectedClipId ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(x, clipTop, w, clipH, 4);
      ctx.stroke();
      ctx.lineWidth = 1;

      // Content: filmstrip (video) or waveform (audio), real when the
      // Step 7 media cache has thumbnails/peaks for the clip's asset,
      // pseudo-drawn otherwise (sample/mock clips, or not indexed yet).
      const contentTop = clipTop + 16;
      const contentH = clipH - 18;
      if (clip.kind === "video" && w > 24 && contentH > 4) {
        const frames = clip.assetId ? getThumbnails(clip.assetId) : undefined;
        if (frames !== undefined && frames.length > 0) {
          // Real filmstrip: each frame covers its 1 s source slice,
          // stretched to the pixels that slice spans on the timeline.
          const sourceStart = clip.sourceInUs;
          const sourceEnd = clip.sourceInUs + clip.durationUs;
          for (const frame of frames) {
            const frameStart = Math.max(frame.timeUs, sourceStart);
            const frameEnd = Math.min(frame.timeUs + THUMB_INTERVAL_US, sourceEnd);
            if (frameEnd <= frameStart) continue;
            const fx = x + ((frameStart - sourceStart) / clip.durationUs) * w;
            const fw = ((frameEnd - frameStart) / clip.durationUs) * w;
            if (fw < 1) continue;
            ctx.drawImage(frame.canvas, fx, contentTop + 2, fw, contentH - 4);
          }
        } else {
          ctx.fillStyle = "rgba(255,255,255,0.08)";
          for (let sx = x + 6; sx < x + w - 4; sx += 14) {
            ctx.fillRect(sx, contentTop + 2, 8, contentH - 4);
          }
        }
      } else if (clip.kind === "audio" && w > 24 && contentH > 4) {
        const peaks =
          clip.assetId !== undefined && clip.assetId !== null
            ? (getPeaks(clip.assetId) ?? peaksFor(clip.seed))
            : peaksFor(clip.seed);
        const midY = contentTop + contentH / 2;
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.beginPath();
        for (let i = 0; i < peaks.length; i += 1) {
          const px = x + 3 + (i / (peaks.length - 1)) * (w - 6);
          const half = ((peaks[i] ?? 0) * contentH) / 2;
          ctx.moveTo(px, midY - half);
          ctx.lineTo(px, midY + half);
        }
        ctx.stroke();
      }
      // Name (in the header strip, truncated to fit). White on the
      // track colour passes 4.5:1 in both themes (light track colours
      // are darkened for exactly this reason).
      if (w > 30) {
        ctx.font = "11px Inter, system-ui, sans-serif";
        ctx.fillStyle = "#FFFFFF";
        ctx.textBaseline = "middle";
        let label = clip.name;
        const maxLabelW = w - 8;
        while (label.length > 1 && ctx.measureText(label).width > maxLabelW) {
          label = label.slice(0, -1);
        }
        if (label.length < clip.name.length && label.length > 1) {
          label = `${label.slice(0, -1)}…`;
        }
        ctx.fillText(label, x + 4, clipTop + 7);
      }
      ctx.textBaseline = "alphabetic";

      // Trim handles on hover/selection, fade handles on selection.
      const isHot = clip.id === p.selectedClipId || clip.id === hover.clipId;
      if (isHot && w > 20) {
        ctx.fillStyle = rgb(theme.accent);
        ctx.fillRect(x, clipTop, 3, clipH);
        ctx.fillRect(x + w - 3, clipTop, 3, clipH);
      }
      if (clip.id === p.selectedClipId && w > 40) {
        ctx.fillStyle = rgb(theme.accent, 0.9);
        ctx.beginPath();
        ctx.moveTo(x + 4, clipTop + 2);
        ctx.lineTo(x + 12, clipTop + 2);
        ctx.lineTo(x + 4, clipTop + 9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + w - 4, clipTop + 2);
        ctx.lineTo(x + w - 12, clipTop + 2);
        ctx.lineTo(x + w - 4, clipTop + 9);
        ctx.closePath();
        ctx.fill();
      }

      // Step 10: keyframe diamonds along the bottom edge of the clip.
      // The selected keyframe (curve-editor target) is filled white;
      // a diamond being dragged draws at its preview time.
      const keyframes = clip.keyframes ?? [];
      for (const kf of keyframes) {
        const preview = kfPreviewRef.current;
        const isDragging =
          preview !== null &&
          preview.clipId === clip.id &&
          preview.property === kf.property &&
          preview.timeUs === kf.timeUs;
        const kfTimeUs = isDragging ? preview.newTimeUs : kf.timeUs;
        const kx = x + (kfTimeUs / clip.durationUs) * w;
        const ky = clipTop + clipH - 7;
        const isSelected =
          selectedKeyframe !== undefined &&
          selectedKeyframe !== null &&
          selectedKeyframe.clipId === clip.id &&
          selectedKeyframe.property === kf.property &&
          selectedKeyframe.timeUs === kf.timeUs;
        ctx.beginPath();
        ctx.moveTo(kx, ky - KEYFRAME_PX);
        ctx.lineTo(kx + KEYFRAME_PX, ky);
        ctx.lineTo(kx, ky + KEYFRAME_PX);
        ctx.lineTo(kx - KEYFRAME_PX, ky);
        ctx.closePath();
        ctx.fillStyle = isSelected ? "#FFFFFF" : rgb(theme.accent);
        ctx.fill();
        ctx.strokeStyle = rgb(theme.accent);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Markers.
    for (const markerUs of p.markers) {
      if (markerUs < viewStartUs || markerUs > viewEndUs) continue;
      const x = Math.round((markerUs - viewStartUs) * pxPerMicro);
      ctx.fillStyle = rgb(theme.warning);
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x + 7, 6);
      ctx.lineTo(x, 12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgb(theme.warning, 0.35);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_HEIGHT_PX);
      ctx.lineTo(x + 0.5, size.height);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Step 11: beat markers — small accent ticks on the ruler with
    // a faint dotted line, distinct from the warning user markers.
    // (Drawn after the user markers so they stay visible on top.)
    const beatMarkers = p.beatMarkers ?? [];
    for (const beatUs of beatMarkers) {
      if (beatUs < viewStartUs || beatUs > viewEndUs) continue;
      const x = Math.round((beatUs - viewStartUs) * pxPerMicro);
      ctx.fillStyle = rgb(theme.accent);
      ctx.fillRect(x - 1, 2, 2, 6);
      ctx.strokeStyle = rgb(theme.accent, 0.25);
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_HEIGHT_PX);
      ctx.lineTo(x + 0.5, size.height);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Fix round 10: debug/verification state (same pattern as
    // __k3ycutLastDrawnClips above).
    window.__k3ycutPlayheadUs = p.playheadUs;
    window.__k3ycutTimelineClips = drawClips.map((c) => ({
      id: c.id,
      trackId: c.trackId,
      startUs: c.startUs,
      durationUs: c.durationUs,
    }));

    /** Small timecode pill beside a vertical line (scrub readout /
     * razor preview label); flips to the left near the right edge. */
    const drawTimePill = (lineX: number, atUs: number, fill: string, ink: string) => {
      const label = `${formatTimecode(atUs)} · f${usToFrames(atUs)}`;
      ctx.font = "11px 'JetBrains Mono', ui-monospace, monospace";
      const w = Math.ceil(ctx.measureText(label).width) + 12;
      const h = 18;
      const x =
        lineX + 8 + w <= size.width ? lineX + 8 : Math.max(2, lineX - 8 - w);
      const y = RULER_HEIGHT_PX + 4;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + 6, y + h / 2 + 0.5);
      ctx.textBaseline = "alphabetic";
    };

    // Fix round 10: razor hover preview line — full lane height, in
    // the warning colour so it never reads as the playhead, with the
    // exact cut frame labelled at the top.
    const preview = razorPreviewRef.current;
    if (preview !== null) {
      const rx = Math.round((preview.atUs - viewStartUs) * pxPerMicro);
      window.__k3ycutRazorPreview = {
        clipId: preview.clipId,
        atUs: preview.atUs,
        frame: usToFrames(preview.atUs),
        x: rx,
      };
      if (rx >= -1 && rx <= size.width + 1) {
        ctx.fillStyle = rgb(theme.warning);
        ctx.fillRect(rx - 1, RULER_HEIGHT_PX, 2, size.height - RULER_HEIGHT_PX);
        // Scissors notch in the ruler.
        ctx.beginPath();
        ctx.moveTo(rx - 6, RULER_HEIGHT_PX);
        ctx.lineTo(rx + 6, RULER_HEIGHT_PX);
        ctx.lineTo(rx, RULER_HEIGHT_PX - 9);
        ctx.closePath();
        ctx.fill();
        drawTimePill(rx, preview.atUs, rgb(theme.warning), "#17191D");
      }
    } else {
      window.__k3ycutRazorPreview = null;
    }

    // Playhead (fix round 10): 2 px accent line + a big grab head
    // filling the ruler (18 px wide, full 24 px ruler height),
    // highlighted on hover/scrub, with a timecode readout pill
    // while scrubbing.
    const px = Math.round((p.playheadUs - viewStartUs) * pxPerMicro);
    if (px >= -PLAYHEAD_HEAD_HALF_PX && px <= size.width + PLAYHEAD_HEAD_HALF_PX) {
      const hot = scrubbing || hoverZone !== null;
      ctx.fillStyle = rgb(theme.accent);
      ctx.fillRect(px - 1, 0, 2, size.height);
      const half = hot ? PLAYHEAD_HEAD_HALF_PX + 2 : PLAYHEAD_HEAD_HALF_PX;
      ctx.beginPath();
      ctx.moveTo(px - half, 1);
      ctx.lineTo(px + half, 1);
      ctx.lineTo(px + half, 11);
      ctx.lineTo(px, RULER_HEIGHT_PX - 1);
      ctx.lineTo(px - half, 11);
      ctx.closePath();
      ctx.fill();
      if (hot) {
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (scrubbing) {
        drawTimePill(px, p.playheadUs, rgb(theme.accent), "#FFFFFF");
      }
    }
    // `mediaVersion` is intentionally not a dependency of this
    // callback: the draw reads the media cache through module
    // getters, and the redraw effect below re-runs it on every bump.
  }, [size, hover, peaksFor, selectedKeyframe, scrubbing, hoverZone]);

  // Redraw whenever anything the draw reads changes.
  useEffect(() => {
    draw();
  }, [draw, clips, playheadUs, selectedClipId, markers, beatMarkers, zoomPct, scrollUs, scrollY, hiddenTrackIds, playing, previewClips, mediaVersion, inUs, outUs, selectedKeyframe, kfPreview, razorPreview]);

  // FPS measurement: rAF loop only while playing or dragging.
  const fpsFramesRef = useRef<number[]>([]);
  const lastFpsRef = useRef<number | null>(null);
  useEffect(() => {
    if (!playing && !dragging) return;
    let raf = 0;
    const tick = (now: number) => {
      const frames = fpsFramesRef.current;
      frames.push(now);
      while (frames.length > 0 && now - frames[0] > 500) frames.shift();
      const fps = Math.round((frames.length / Math.max(1, now - (frames[0] ?? now))) * 1000);
      if (fps !== lastFpsRef.current && frames.length >= 2) {
        lastFpsRef.current = fps;
        window.__k3ycutFps = fps;
        onFpsChange(fps);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, dragging]);

  // ---- Pointer interaction ----------------------------------------------
  const canvasPoint = (
    event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const hitTest = (x: number, y: number): HitResult => {
    const p = latestRef.current;
    if (y < RULER_HEIGHT_PX) return { zone: "ruler" as const };
    const rows = trackRows(p.scrollY, p.tracks);
    const row = rows.find((r) => y >= r.y && y < r.y + r.track.heightPx);
    if (row === undefined) return { zone: "empty" as const };
    const timeUs = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
    const drawClips = previewRef.current ?? p.clips;
    const visible = visibleClips(drawClips, p.scrollUs, p.scrollUs + pxToUs(size.width, p.zoomPct));
    const pxPerMicro = pxPerUs(p.zoomPct);
    for (const clip of visible) {
      if (clip.trackId !== row.track.id) continue;
      const cx = (clip.startUs - p.scrollUs) * pxPerMicro;
      const cw = clip.durationUs * pxPerMicro;
      if (x >= cx && x <= cx + cw) {
        const handle =
          x - cx <= HANDLE_PX ? "left" : cx + cw - x <= HANDLE_PX ? "right" : null;
        return { zone: "clip" as const, clip, handle, timeUs };
      }
    }
    return { zone: "lane" as const, track: row.track, timeUs };
  };

  /** Playhead x in canvas CSS pixels. */
  const playheadXPx = (): number => {
    const p = latestRef.current;
    return (p.playheadUs - p.scrollUs) * pxPerUs(p.zoomPct);
  };

  /** Snap candidates shared by scrub + razor: 0, markers, beat
   * markers, in/out, and clip edges (all tracks for scrub; the
   * razor passes its own narrower set). */
  const snapCandidates = (): number[] => {
    const p = latestRef.current;
    const edges: number[] = [];
    for (const clip of p.clips) edges.push(clip.startUs, clipEndUs(clip));
    return [
      0,
      ...p.markers,
      ...(p.beatMarkers ?? []),
      ...(p.inUs !== null && p.inUs !== undefined ? [p.inUs] : []),
      ...(p.outUs !== null && p.outUs !== undefined ? [p.outUs] : []),
      ...edges,
    ];
  };

  /**
   * Fix round 10: the playhead time for a scrub pointer at canvas x.
   * `grabOffsetUs` keeps the head from jumping when it is grabbed
   * off-centre. With Snap on, clip edges/markers win within
   * SNAP_PX; otherwise the playhead lands on an exact frame.
   */
  const scrubTimeAt = (x: number, grabOffsetUs: number): number => {
    const p = latestRef.current;
    const raw = p.scrollUs + pxToUs(Math.round(x), p.zoomPct) - grabOffsetUs;
    if (p.snap) {
      const snapped = snapTimeUs(raw, snapCandidates(), pxToUs(SNAP_PX, p.zoomPct));
      if (snapped !== raw) return Math.max(0, snapped);
    }
    return snapToFrameUs(Math.max(0, raw));
  };

  /**
   * Fix round 10: the exact cut time for the razor at canvas x on
   * one clip — frame-snapped, edge/playhead-snapped when Snap is
   * on, clamped so both halves keep at least one frame. Null when
   * the clip is too short to cut at all. The hover preview and the
   * click both call this, so the cut lands where the line was.
   */
  const razorAtForClip = (clip: TimelineClip, x: number): number | null => {
    const p = latestRef.current;
    if (clip.durationUs < MIN_CLIP_DURATION_US * 2) return null;
    const raw = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
    let atUs: number;
    if (p.snap) {
      const candidates = [
        p.playheadUs,
        ...p.markers,
        ...(p.beatMarkers ?? []),
        ...trackEdgeTimesUs(p.clips, clip.trackId, clip.id),
      ];
      const snapped = snapTimeUs(raw, candidates, pxToUs(SNAP_PX, p.zoomPct));
      atUs = snapped !== raw ? snapped : snapToFrameUs(raw);
    } else {
      atUs = snapToFrameUs(raw);
    }
    return Math.min(
      clipEndUs(clip) - MIN_CLIP_DURATION_US,
      Math.max(clip.startUs + MIN_CLIP_DURATION_US, atUs),
    );
  };

  /** Razor preview under a point, or null (not over a cuttable clip). */
  const razorAtPoint = (
    x: number,
    y: number,
  ): { clipId: string; atUs: number } | null => {
    const hit = hitTest(x, y);
    if (hit.zone !== "clip") return null;
    if (latestRef.current.lockedTrackIds.has(hit.clip.trackId)) return null;
    const atUs = razorAtForClip(hit.clip, x);
    return atUs === null ? null : { clipId: hit.clip.id, atUs };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = canvasPoint(event);
    const p = latestRef.current;
    event.currentTarget.setPointerCapture(event.pointerId);

    // Step 10: a keyframe diamond wins over clip move/trim — click
    // selects the keyframe (curve-editor target), drag moves it.
    const kfHit = hitTestKeyframe(x, y);
    if (kfHit !== null) {
      onSelect(kfHit.clipId);
      onKeyframeSelect?.(kfHit.clipId, kfHit.property, kfHit.timeUs);
      beginDrag({
        kind: "keyframe",
        clipId: kfHit.clipId,
        property: kfHit.property,
        timeUs: kfHit.timeUs,
        startX: x,
        origTimeUs: kfHit.timeUs,
      });
      return;
    }

    const hit = hitTest(x, y);

    if (p.tool === "hand") {
      beginDrag({ kind: "pan", startX: x, startY: y, origScrollUs: p.scrollUs, origScrollY: p.scrollY });
      return;
    }
    if (p.tool === "zoom") {
      const timeUs = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
      const next = event.altKey
        ? p.zoomPct - 25
        : p.zoomPct + 25;
      const clamped = Math.min(400, Math.max(25, next));
      // Keep the clicked time under the cursor.
      const newScrollUs = Math.max(0, timeUs - pxToUs(Math.round(x), clamped));
      onZoomChange(clamped);
      onScrollChange(newScrollUs, p.scrollY);
      return;
    }
    if (hit.zone === "ruler") {
      // Fix round 10: grabbing the head itself keeps the grab
      // offset (no jump); clicking elsewhere on the ruler jumps
      // there. Either way the whole ruler strip scrubs.
      const pointerUs = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
      const nearHead = Math.abs(x - playheadXPx()) <= PLAYHEAD_GRAB_PX;
      const grabOffsetUs = nearHead ? pointerUs - p.playheadUs : 0;
      onPlayheadChange(scrubTimeAt(x, grabOffsetUs));
      onSelect(null);
      beginDrag({ kind: "scrub", grabOffsetUs });
      return;
    }
    // Fix round 10: razor — mouse/pen cuts on click at the preview
    // frame; touch shows the preview under the finger and cuts on
    // release (there is no hover on touch). touch-action is none
    // on the canvas, so the drag cannot scroll the page instead;
    // timeline scrolling stays on the scrollbar thumb / Hand tool.
    if (p.tool === "razor" && hit.zone === "clip") {
      onSelect(hit.clip.id);
      if (lockedTrackIds.has(hit.clip.trackId)) return;
      if (event.pointerType === "touch") {
        setRazorPreviewState(razorAtPoint(x, y));
        beginDrag({ kind: "razorTouch", clipId: hit.clip.id });
        return;
      }
      const atUs = razorAtForClip(hit.clip, x);
      if (atUs !== null) onSplitCommit(hit.clip.id, atUs);
      setRazorPreviewState(razorAtPoint(x, y));
      return;
    }
    // Fix round 10: grabbing the playhead line in the lanes (24 px
    // band) scrubs too — trim handles and keyframe diamonds still
    // win (checked above / via `handle`), so clip editing near the
    // playhead keeps working.
    if (
      p.tool === "select" &&
      Math.abs(x - playheadXPx()) <= PLAYHEAD_GRAB_PX &&
      !(hit.zone === "clip" && hit.handle !== null)
    ) {
      const pointerUs = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
      beginDrag({ kind: "scrub", grabOffsetUs: pointerUs - p.playheadUs });
      return;
    }
    if (hit.zone === "clip") {
      const { clip, handle } = hit;
      onSelect(clip.id);
      // Locked tracks: select only, no move/trim.
      if (lockedTrackIds.has(clip.trackId)) return;
      if (handle !== null) {
        beginDrag({ kind: "trim", clipId: clip.id, edge: handle, startX: x, orig: clip });
      } else {
        beginDrag({ kind: "move", clipId: clip.id, startX: x, origStartUs: clip.startUs });
      }
      return;
    }
    // Lane click: deselect.
    onSelect(null);
  };

  /** Keyframe diamond under a point, or null. */  const hitTestKeyframe = (
    x: number,
    y: number,
  ): { clipId: string; property: string; timeUs: number } | null => {
    const p = latestRef.current;
    if (y < RULER_HEIGHT_PX) return null;
    const rows = trackRows(p.scrollY, p.tracks);
    const row = rows.find((r) => y >= r.y && y < r.y + r.track.heightPx);
    if (row === undefined) return null;
    const drawClips = previewRef.current ?? p.clips;
    const visible = visibleClips(drawClips, p.scrollUs, p.scrollUs + pxToUs(size.width, p.zoomPct));
    const pxPerMicro = pxPerUs(p.zoomPct);
    for (const clip of visible) {
      if (clip.trackId !== row.track.id) continue;
      const cx = (clip.startUs - p.scrollUs) * pxPerMicro;
      const cw = clip.durationUs * pxPerMicro;
      if (x < cx || x > cx + cw) continue;
      const ky = row.y + row.track.heightPx - 2 - 7;
      if (Math.abs(y - ky) > KEYFRAME_HIT_PX) continue;
      for (const kf of clip.keyframes ?? []) {
        const kx = cx + (kf.timeUs / clip.durationUs) * cw;
        if (Math.abs(x - kx) <= KEYFRAME_HIT_PX) {
          return { clipId: clip.id, property: kf.property, timeUs: kf.timeUs };
        }
      }
    }
    return null;
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = canvasPoint(event);
    const p = latestRef.current;
    const drag = dragRef.current;
    if (drag === null) {
      const hit = hitTest(x, y);
      if (hit.zone === "clip") {
        setHover({ clipId: hit.clip.id, handle: hit.handle });
      } else if (hover.clipId !== null) {
        setHover({ clipId: null, handle: null });
      }
      // Fix round 10: ruler / playhead-band hover (cursor + head
      // highlight) and the razor preview line tracking the pointer.
      const zone =
        hit.zone === "ruler"
          ? "ruler"
          : Math.abs(x - playheadXPx()) <= PLAYHEAD_GRAB_PX
            ? "playhead"
            : null;
      if (zone !== hoverZone) setHoverZone(zone);
      if (p.tool === "razor" && event.pointerType !== "touch") {
        const next = razorAtPoint(x, y);
        const current = razorPreviewRef.current;
        if (
          next?.clipId !== current?.clipId ||
          next?.atUs !== current?.atUs
        ) {
          setRazorPreviewState(next);
        }
      }
      return;
    }
    if (drag.kind === "keyframe") {
      // Live preview only — the command is dispatched on pointer-up.
      const clip = p.clips.find((c) => c.id === drag.clipId);
      if (clip !== undefined) {
        const deltaUs = pxToUs(Math.round(x - drag.startX), p.zoomPct);
        const newTimeUs = Math.min(
          clip.durationUs,
          Math.max(0, drag.origTimeUs + deltaUs),
        );
        setKfPreviewState({
          clipId: drag.clipId,
          property: drag.property,
          timeUs: drag.origTimeUs,
          newTimeUs,
        });
      }
      return;
    }
    if (drag.kind === "scrub") {
      onPlayheadChange(scrubTimeAt(x, drag.grabOffsetUs));
      return;
    }
    if (drag.kind === "razorTouch") {
      // Track by x against the grabbed clip, so a finger drifting
      // off the lane vertically does not lose the preview.
      const clip = p.clips.find((c) => c.id === drag.clipId);
      const atUs = clip === undefined ? null : razorAtForClip(clip, x);
      setRazorPreviewState(
        atUs === null ? null : { clipId: drag.clipId, atUs },
      );
      return;
    }
    if (drag.kind === "pan") {
      const nextScrollUs = Math.max(
        0,
        drag.origScrollUs - pxToUs(Math.round(x - drag.startX), p.zoomPct),
      );
      const nextScrollY = Math.min(
        maxScrollY,
        Math.max(0, drag.origScrollY + (drag.startY - y)),
      );
      onScrollChange(nextScrollUs, nextScrollY);
      return;
    }
    if (drag.kind === "move") {
      const deltaUs = pxToUs(Math.round(x - drag.startX), p.zoomPct);
      let startUs = drag.origStartUs + deltaUs;
      if (p.snap) {
        const clip = p.clips.find((c) => c.id === drag.clipId);
        if (clip !== undefined) {
          const threshold = pxToUs(SNAP_PX, p.zoomPct);
          // Step 11: beat markers are snap candidates too, like
          // clip edges and the playhead.
          const candidates = [
            0,
            p.playheadUs,
            ...(p.beatMarkers ?? []),
            ...trackEdgeTimesUs(p.clips, clip.trackId, clip.id),
          ];
          const snappedStart = snapTimeUs(startUs, candidates, threshold);
          const snappedEnd = snapTimeUs(
            startUs + clip.durationUs,
            candidates,
            threshold,
          );
          if (snappedStart !== startUs) startUs = snappedStart;
          else if (snappedEnd !== startUs + clip.durationUs) {
            startUs = snappedEnd - clip.durationUs;
          }
        }
      }
      // Preview only — the command is dispatched on pointer-up.
      setPreview(moveClip(p.clips, drag.clipId, startUs - drag.origStartUs));
      return;
    }
    if (drag.kind === "trim") {
      const deltaUs = pxToUs(Math.round(x - drag.startX), p.zoomPct);
      let delta = deltaUs;
      if (p.snap) {
        const threshold = pxToUs(SNAP_PX, p.zoomPct);
        if (drag.edge === "left") {
          const desired = drag.orig.startUs + deltaUs;
          const candidates = [
            0,
            p.playheadUs,
            ...(p.beatMarkers ?? []),
            ...trackEdgeTimesUs(p.clips, drag.orig.trackId, drag.clipId),
          ];
          delta = snapTimeUs(desired, candidates, threshold) - drag.orig.startUs;
        } else {
          const desired = clipEndUs(drag.orig) + deltaUs;
          const candidates = [
            p.playheadUs,
            ...(p.beatMarkers ?? []),
            ...trackEdgeTimesUs(p.clips, drag.orig.trackId, drag.clipId),
          ];
          delta = snapTimeUs(desired, candidates, threshold) - clipEndUs(drag.orig);
        }
      }
      // Preview only — the command is dispatched on pointer-up.
      setPreview(trimClip(p.clips, drag.clipId, drag.edge, delta));
    }
  };

  /** Commit the finished drag as a single undoable command. */
  const endDrag = (commitRazor = true) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragKind(null);
    if (drag === undefined || drag === null) return;
    if (drag.kind === "razorTouch") {
      // Touch razor: cut on release at the preview frame.
      const preview = razorPreviewRef.current;
      setRazorPreviewState(null);
      if (commitRazor && preview !== null) {
        latestRef.current.onSplitCommit(preview.clipId, preview.atUs);
      }
      return;
    }
    if (drag.kind === "keyframe") {
      const preview = kfPreviewRef.current;
      setKfPreviewState(null);
      if (
        preview !== null &&
        preview.newTimeUs !== drag.origTimeUs &&
        onKeyframeMoveCommit !== undefined
      ) {
        onKeyframeMoveCommit(
          drag.clipId,
          drag.property,
          drag.origTimeUs,
          preview.newTimeUs,
        );
      }
      return;
    }
    const preview = previewRef.current;
    setPreview(null);
    if (preview === null) return;
    if (drag.kind === "move") {
      const moved = preview.find((c) => c.id === drag.clipId);
      if (moved !== undefined && moved.startUs !== drag.origStartUs) {
        latestRef.current.onMoveCommit(drag.clipId, moved.startUs - drag.origStartUs);
      }
    } else if (drag.kind === "trim") {
      const trimmed = preview.find((c) => c.id === drag.clipId);
      if (trimmed !== undefined) {
        const delta =
          drag.edge === "left"
            ? trimmed.startUs - drag.orig.startUs
            : clipEndUs(trimmed) - clipEndUs(drag.orig);
        if (delta !== 0) {
          latestRef.current.onTrimCommit(drag.clipId, drag.edge, delta);
        }
      }
    }
  };

  const beginDrag = (mode: DragMode) => {
    dragRef.current = mode;
    setDragKind(mode.kind);
  };

  // Fix round 10: switching away from the Razor tool clears its
  // preview line immediately.
  useEffect(() => {
    if (tool !== "razor") setRazorPreviewState(null);
  }, [tool, setRazorPreviewState]);

  // Wheel: vertical scroll / horizontal scroll / Ctrl+Wheel zoom.
  // Attached non-passively so zoom can preventDefault (page scroll).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const p = latestRef.current;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      if (event.ctrlKey || event.metaKey) {
        const timeUs = p.scrollUs + pxToUs(Math.round(x), p.zoomPct);
        const factor = event.deltaY < 0 ? 1.25 : 0.8;
        const clamped = Math.min(400, Math.max(25, Math.round(p.zoomPct * factor)));
        const newScrollUs = Math.max(0, timeUs - pxToUs(Math.round(x), clamped));
        onZoomChange(clamped);
        onScrollChange(newScrollUs, p.scrollY);
        return;
      }
      const nextScrollY = Math.min(
        Math.max(0, totalContentHeight(p.tracks) - size.height),
        Math.max(0, p.scrollY + event.deltaY),
      );
      const nextScrollUs = Math.max(
        0,
        p.scrollUs + pxToUs(Math.round(event.deltaX), p.zoomPct),
      );
      onScrollChange(nextScrollUs, nextScrollY);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [size.height, onScrollChange, onZoomChange]);

  const cursor =
    tool === "hand"
      ? "grab"
      : tool === "zoom"
        ? "zoom-in"
        : scrubbing
          ? "grabbing"
          : tool === "razor"
            ? "crosshair"
            : hoverZone !== null
              ? "ew-resize"
              : hover.handle !== null
                ? "ew-resize"
                : hover.clipId !== null
                  ? "move"
                  : "default";

  // ---- Step 7: drop a Project panel asset onto the timeline -----------
  const [dragOverAsset, setDragOverAsset] = useState(false);

  /** Track + time under a client point (null above the ruler / off-track). */
  const dropTarget = (clientX: number, clientY: number): { trackId: string; timeUs: number } | null => {
    const canvas = canvasRef.current;
    if (canvas === null) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const p = latestRef.current;
    if (y < RULER_HEIGHT_PX) return null;
    const rows = trackRows(p.scrollY, p.tracks);
    const row = rows.find((r) => y >= r.y && y < r.y + r.track.heightPx);
    if (row === undefined) return null;
    const timeUs = Math.max(0, p.scrollUs + pxToUs(Math.round(x), p.zoomPct));
    return { trackId: row.track.id, timeUs };
  };

  return (
    <div
      ref={containerRef}
      data-testid="timeline-dropzone"
      onDragOver={(event) => {
        const types = Array.from(event.dataTransfer.types);
        if (!types.includes("application/x-k3ycut-asset")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragOverAsset(true);
      }}
      onDragLeave={() => setDragOverAsset(false)}
      onDrop={(event) => {
        setDragOverAsset(false);
        const assetId = event.dataTransfer.getData("application/x-k3ycut-asset");
        if (assetId === "" || onDropAsset === undefined) return;
        event.preventDefault();
        const target = dropTarget(event.clientX, event.clientY);
        if (target === null) return;
        onDropAsset(assetId, target.trackId, target.timeUs);
      }}
      className={`relative h-full w-full min-w-0 overflow-hidden bg-lane ${
        dragOverAsset ? "outline outline-2 outline-accent" : ""
      }`}
    >
      <canvas
        ref={canvasRef}
        data-testid="timeline-canvas"
        role="application"
        aria-label="Timeline canvas — ruler, tracks, clips, playhead. Drag the ruler or the playhead to scrub; drag clips to move them; drag clip edges to trim; with the Razor tool, hover shows the exact cut frame and click cuts there."
        tabIndex={0}
        style={{ width: size.width, height: size.height, cursor, touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => {
          // Touch razor: the release point is the cut point, even
          // if no pointermove fired at exactly that spot.
          const drag = dragRef.current;
          if (drag?.kind === "razorTouch") {
            const { x } = canvasPoint(event);
            const clip = latestRef.current.clips.find(
              (c) => c.id === drag.clipId,
            );
            const atUs = clip === undefined ? null : razorAtForClip(clip, x);
            setRazorPreviewState(
              atUs === null ? null : { clipId: drag.clipId, atUs },
            );
          }
          endDrag();
        }}
        onPointerCancel={() => endDrag(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setRazorPreviewState(null);
        }}
        onContextMenu={(event) => {
          // Audit fix: right-click a clip opens the clip context
          // menu (Delete / Ripple Delete / Duplicate / Split).
          event.preventDefault();
          const { x, y } = canvasPoint(event);
          const hit = hitTest(x, y);
          if (hit.zone !== "clip" || onContextMenu === undefined) return;
          onSelect(hit.clip.id);
          onContextMenu({ clientX: event.clientX, clientY: event.clientY, clipId: hit.clip.id });
        }}
        onPointerLeave={() => {
          if (dragRef.current === null) {
            setHover({ clipId: null, handle: null });
            setHoverZone(null);
            setRazorPreviewState(null);
          }
        }}
      />
    </div>
  );
}
