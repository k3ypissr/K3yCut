/**
 * Export side panel (Step 9, web-only).
 *
 * Right-side drawer opened from the title-bar Export button,
 * File → Export… or Ctrl+E. Presets, codec/FPS/quality/audio
 * options, range, cover-frame picker, pre-flight checks, live
 * progress (percent / FPS / ETA) with cancel, and a done state
 * that names the container/codec actually delivered — WebM/VP9
 * when that is what the browser recorded, never MP4 claimed
 * from a WebM file.
 *
 * The GIF preset is shown disabled with its reason (no GIF
 * encoder is bundled); the export button is disabled while any
 * pre-flight error is present.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, ImageDown, X } from "lucide-react";
import { useProjectStore } from "../project/store";
import { usePlaybackStore } from "../playback/store";
import { hasImportedFile } from "../media/registry";
import { projectDurationUs } from "../project/types";
import {
  EXPORT_FPS_OPTIONS,
  EXPORT_PRESETS,
  mimeTypeLabel,
  presetById,
  probeExportCapabilities,
  videoBitrateFor,
} from "./presets";
import type { ExportPreset, ExportQuality } from "./presets";
import {
  deviceDefaults,
  pickDefaultPresetId,
  probeWebCodecsSupport,
  webCodecsPairLabel,
} from "./webcodecs";
import type { WebCodecsSupport } from "./webcodecs";
import { runPreflight } from "./preflight";
import { resolveExportRange } from "./renderLoop";
import { exportTotalFrames } from "./exporter";
import type { ExportRangeKind } from "./renderLoop";
import { ExportCancelledError, ExportJob, renderCoverFrame } from "./exporter";
import type { ExportEngine, ExportProgress, ExportResult } from "./exporter";

interface ExportPanelProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

type PanelStatus = "idle" | "running" | "done" | "error";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

function formatEta(ms: number): string {
  if (ms <= 0) return "—";
  return `${Math.ceil(ms / 1000)} s`;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const SECTION_CLASS = "border-b border-hairline px-4 py-3";
const LABEL_CLASS =
  "mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary";
const SELECT_CLASS =
  "h-8 w-full rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

export default function ExportPanel({
  open,
  onClose,
  onToast,
}: ExportPanelProps) {
  const project = useProjectStore((s) => s.project);
  const inUs = usePlaybackStore((s) => s.inUs);
  const outUs = usePlaybackStore((s) => s.outUs);
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const fillMode = usePlaybackStore((s) => s.fillMode);

  const capabilities = useMemo(() => probeExportCapabilities(), []);
  // Fix round 7: the device encoder (WebCodecs) is probed once
  // when the panel mounts; the engine section shows what it found.
  const [webCodecs, setWebCodecs] = useState<WebCodecsSupport | null>(null);
  useEffect(() => {
    let cancelled = false;
    void probeWebCodecsSupport().then((support) => {
      if (!cancelled) setWebCodecs(support);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // Low-memory / phone-narrow devices start on the light Draft
  // preset (see webcodecs.ts) — a default, not a lock.
  const [presetId, setPresetId] = useState(() => {
    const { deviceMemory, viewportWidth } = deviceDefaults();
    return pickDefaultPresetId(deviceMemory, viewportWidth);
  });
  const [engine, setEngine] = useState<ExportEngine>("auto");
  const preset: ExportPreset =
    presetById(presetId) ??
    EXPORT_PRESETS[0] ??
    (presetById("youtube-1080p") as ExportPreset);
  const [fps, setFps] = useState(preset.fps);
  const [quality, setQuality] = useState<ExportQuality>("medium");
  const [mimeType, setMimeType] = useState(
    () => capabilities.supportedMimeTypes[0] ?? "",
  );
  const [rangeKind, setRangeKind] = useState<ExportRangeKind>("full");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [coverEnabled, setCoverEnabled] = useState(true);
  const [coverTimeUs, setCoverTimeUs] = useState<number | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PanelStatus>("idle");
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const coverNonceRef = useRef(0);

  const range = useMemo(
    () => resolveExportRange(project, rangeKind, inUs, outUs),
    [project, rangeKind, inUs, outUs],
  );
  const totalFrames = useMemo(
    () => exportTotalFrames(project, rangeKind, inUs, outUs, fps),
    [project, rangeKind, inUs, outUs, fps],
  );
  const durationUs = projectDurationUs(project);

  const preflight = useMemo(
    () =>
      runPreflight({
        project,
        preset,
        rangeKind,
        inUs,
        outUs,
        hasFile: (assetId) => hasImportedFile(assetId),
        quality,
      }),
    [project, preset, rangeKind, inUs, outUs, quality],
  );
  const errors = preflight.filter((issue) => issue.level === "error");
  const warnings = preflight.filter((issue) => issue.level === "warning");

  // Reset the per-export state when the panel opens.
  useEffect(() => {
    if (!open) return;
    setStatus("idle");
    setProgress(null);
    setResult(null);
    setError(null);
    setCoverTimeUs(range?.startUs ?? 0);
  }, [open, range?.startUs]);

  // Cover-frame preview: re-render (debounced) as the slider moves.
  useEffect(() => {
    if (
      !open ||
      !coverEnabled ||
      preset.kind !== "video" ||
      coverTimeUs === null
    ) {
      setCoverPreviewUrl(null);
      return;
    }
    const nonce = ++coverNonceRef.current;
    const timer = window.setTimeout(() => {
      void renderCoverFrame(project, coverTimeUs, 480, 270, fillMode)
        .then((blob) => {
          if (coverNonceRef.current !== nonce) return;
          const url = URL.createObjectURL(blob);
          setCoverPreviewUrl((previous) => {
            if (previous !== null) URL.revokeObjectURL(previous);
            return url;
          });
        })
        .catch(() => {
          // A failed preview never blocks the export.
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, coverEnabled, preset.kind, coverTimeUs, project, fillMode]);

  useEffect(
    () => () => {
      if (coverPreviewUrl !== null) URL.revokeObjectURL(coverPreviewUrl);
    },
    [coverPreviewUrl],
  );

  const onPresetChange = useCallback((nextId: string) => {
    const next = presetById(nextId);
    if (next === undefined || !next.available) return;
    setPresetId(nextId);
    setFps(next.fps);
    setStatus("idle");
    setResult(null);
    setError(null);
  }, []);

  const runExport = useCallback(async () => {
    if (errors.length > 0) return;
    const job = new ExportJob(
      project,
      {
        preset,
        fps,
        quality,
        mimeType,
        engine,
        rangeKind,
        includeAudio: preset.kind === "audio-only" ? true : includeAudio,
        fillMode,
        coverTimeUs:
          preset.kind === "video" && coverEnabled ? coverTimeUs : null,
      },
      inUs,
      outUs,
    );
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("running");
    setProgress(null);
    setResult(null);
    setError(null);
    try {
      const exportResult = await job.run(controller.signal, setProgress);
      setResult(exportResult);
      setStatus("done");
      downloadBlob(exportResult.blob, exportResult.fileName);
      onToast(`Exported ${exportResult.fileName}`);
    } catch (caught) {
      if (caught instanceof ExportCancelledError) {
        setStatus("idle");
        setProgress(null);
        onToast("Export cancelled — the partial file was discarded");
      } else {
        setError(caught instanceof Error ? caught.message : "Export failed");
        setStatus("error");
      }
    } finally {
      abortRef.current = null;
    }
  }, [
    errors.length,
    project,
    preset,
    fps,
    quality,
    mimeType,
    engine,
    rangeKind,
    includeAudio,
    fillMode,
    coverEnabled,
    coverTimeUs,
    inUs,
    outUs,
    onToast,
  ]);

  const cancelExport = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  if (!open) return null;

  const rangeLabel =
    range === null
      ? "—"
      : rangeKind === "in-out"
        ? `In–Out · ${formatSeconds((range.endUs - range.startUs) / 1_000_000)}`
        : `Full timeline · ${formatSeconds(durationUs / 1_000_000)}`;
  const estimatedSeconds = totalFrames > 0 ? totalFrames / fps : 0;
  const frameStepUs = Math.round(1_000_000 / fps);
  // The engine that will actually run: Auto follows the WebCodecs
  // probe (device encoder when a codec pair exists, software
  // otherwise); the probe is still loading on first paint, so Auto
  // is treated as "device encoder available" until proven otherwise.
  const effectiveEngine: "webcodecs" | "software" =
    engine === "software"
      ? "software"
      : engine === "webcodecs"
        ? "webcodecs"
        : webCodecs === null
          ? "webcodecs"
          : webCodecs.pair !== null
            ? "webcodecs"
            : "software";
  const exportDisabled =
    status === "running" ||
    errors.length > 0 ||
    (preset.kind !== "audio-only" && totalFrames === 0) ||
    (preset.kind === "video" &&
      effectiveEngine === "software" &&
      mimeType === "") ||
    (preset.kind === "video" &&
      engine === "webcodecs" &&
      webCodecs !== null &&
      webCodecs.pair === null);

  return (
    <aside
      data-testid="export-panel"
      aria-label="Export"
      className="fixed bottom-0 right-0 top-20 z-50 flex w-full max-w-[400px] flex-col overflow-y-auto border-l border-hairline bg-panel shadow-[-8px_0_32px_rgba(0,0,0,0.45)]"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-hairline px-4 py-3">
        <h2 className="text-sm font-semibold">Export</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close export panel"
          title="Close export panel"
          className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {status === "done" && result !== null ? (
        <div className="px-4 py-3" data-testid="export-done">
          <p className="mb-3 rounded-control border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">
            Export complete — the file downloaded as {result.fileName}.
          </p>
          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Format delivered</dt>
              <dd className="font-medium">
                {result.container === "wav"
                  ? "WAV (PCM 16-bit)"
                  : `${result.container.toUpperCase()} (${result.videoCodec ?? "browser codecs"}${result.audioCodec !== null ? ` + ${result.audioCodec}` : ""})`}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Encoder</dt>
              <dd className="font-medium">{result.encoderLabel}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Duration</dt>
              <dd className="font-medium">
                {formatSeconds(result.durationUs / 1_000_000)}
                {result.durationReadBack
                  ? " (read back)"
                  : " (expected — browser could not read it back)"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Size</dt>
              <dd className="font-medium">{formatBytes(result.sizeBytes)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Frames rendered</dt>
              <dd className="font-medium">
                {result.framesRendered}
                {result.staleFrames > 0 ? ` (${result.staleFrames} stale)` : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Audio</dt>
              <dd className="font-medium">
                {result.audioIncluded ? "Included" : "None in range"}
                {result.audioSkipped.length > 0
                  ? ` (${result.audioSkipped.length} skipped)`
                  : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-secondary">Time taken</dt>
              <dd className="font-medium">
                {formatSeconds(result.elapsedMs / 1000)}
              </dd>
            </div>
          </dl>
          {result.container === "webm" && (
            <p className="mt-3 text-[11px] leading-relaxed text-ink-secondary">
              {result.engine === "webcodecs"
                ? "Delivered as WebM because this browser's device encoder does not offer H.264 / MP4 — on most Android phones the same export comes out as MP4. The file plays in Chrome, Edge and Firefox."
                : "Delivered as WebM because this browser's MediaRecorder does not offer MP4 recording. The file plays in Chrome, Edge and Firefox."}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => downloadBlob(result.blob, result.fileName)}
              className="inline-flex h-8 items-center gap-1.5 rounded-control bg-accent px-3 text-xs font-semibold text-onaccent transition-colors duration-ui ease-out hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download again
            </button>
            {result.coverPng !== null && result.coverFileName !== null && (
              <button
                type="button"
                onClick={() => {
                  if (
                    result.coverPng !== null &&
                    result.coverFileName !== null
                  ) {
                    downloadBlob(result.coverPng, result.coverFileName);
                  }
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hairline bg-raised px-3 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ImageDown className="h-3.5 w-3.5" aria-hidden="true" />
                Download cover PNG
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setStatus("idle");
                setResult(null);
                setProgress(null);
              }}
              className="inline-flex h-8 items-center rounded-control border border-hairline bg-raised px-3 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Export another
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Presets */}
          <div className={SECTION_CLASS}>
            <span className={LABEL_CLASS}>Preset</span>
            <div
              className="space-y-1.5"
              role="radiogroup"
              aria-label="Export preset"
            >
              {EXPORT_PRESETS.map((item) => {
                const active = item.id === presetId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!item.available || status === "running"}
                    onClick={() => onPresetChange(item.id)}
                    title={
                      item.available ? item.description : item.unavailableReason
                    }
                    className={`min-h-[44px] w-full rounded-control border px-3 py-2 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed ${
                      active
                        ? "border-accent/60 bg-accent/10"
                        : "border-hairline bg-raised hover:border-ink-disabled"
                    } ${item.available ? "" : "opacity-60"}`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        {item.label}
                      </span>
                      {item.kind === "video" && (
                        <span className="font-mono text-[11px] text-ink-secondary">
                          {item.width}×{item.height} · {item.fps} fps
                        </span>
                      )}
                      {item.kind === "audio-only" && (
                        <span className="font-mono text-[11px] text-ink-secondary">
                          WAV · 48 kHz
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-secondary">
                      {item.available
                        ? item.description
                        : item.unavailableReason}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Engine — device encoder (WebCodecs) vs software */}
          {preset.kind === "video" && (
            <div className={SECTION_CLASS}>
              <span className={LABEL_CLASS}>Encoder</span>
              <div
                className="space-y-1.5"
                role="radiogroup"
                aria-label="Export encoder"
              >
                {(
                  [
                    {
                      id: "auto",
                      label: "Auto (recommended)",
                      hint: "Device encoder when this browser offers one, software otherwise.",
                    },
                    {
                      id: "webcodecs",
                      label: "Device encoder",
                      hint: "WebCodecs — your device's own H.264 / VP9 encoder. Lighter on phones.",
                    },
                    {
                      id: "software",
                      label: "Software (compatibility)",
                      hint: "The old MediaRecorder path — software VP9, real-time.",
                    },
                  ] as const
                ).map((item) => {
                  const active = engine === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={status === "running"}
                      onClick={() => setEngine(item.id)}
                      title={item.hint}
                      className={`min-h-[44px] w-full rounded-control border px-3 py-2 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed ${
                        active
                          ? "border-accent/60 bg-accent/10"
                          : "border-hairline bg-raised hover:border-ink-disabled"
                      }`}
                    >
                      <span className="block text-xs font-semibold">
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-secondary">
                        {item.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p
                className="mt-1.5 text-[11px] leading-relaxed text-ink-secondary"
                data-testid="export-engine-status"
              >
                {webCodecs === null
                  ? "Checking what encoder this device offers…"
                  : webCodecs.pair !== null
                    ? webCodecs.pair.hardware
                      ? `Device encoder found: ${webCodecsPairLabel(webCodecs.pair)} — this is the device's hardware encoder, so the export is faster and the phone stays responsive.`
                      : `Device encoder found: ${webCodecsPairLabel(webCodecs.pair)} — the browser's software encoder in this build (on most Android phones H.264 is hardware, so the same export is lighter there).`
                    : "No device encoder on this browser — the export will use the software path."}
              </p>
              {engine === "webcodecs" &&
                webCodecs !== null &&
                webCodecs.pair === null && (
                  <p
                    className="mt-1 text-xs leading-relaxed text-danger"
                    data-testid="export-engine-error"
                  >
                    Device encoder is not available here — pick Auto or
                    Software.
                  </p>
                )}
            </div>
          )}

          {/* Options */}
          <div className={SECTION_CLASS}>
            <span className={LABEL_CLASS}>Options</span>
            {preset.kind === "video" && (
              <div className="space-y-2.5">
                <div>
                  <label
                    className="mb-1 block text-xs text-ink-secondary"
                    htmlFor="export-codec"
                  >
                    Codec / container (software export)
                  </label>
                  <select
                    id="export-codec"
                    data-testid="export-codec"
                    value={mimeType}
                    disabled={
                      status === "running" ||
                      capabilities.supportedMimeTypes.length === 0 ||
                      effectiveEngine === "webcodecs"
                    }
                    onChange={(event) => setMimeType(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {capabilities.supportedMimeTypes.map((candidate) => (
                      <option key={candidate} value={candidate}>
                        {mimeTypeLabel(candidate)}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                    {effectiveEngine === "webcodecs"
                      ? "The device encoder picks its own codec — see the Encoder section above. This list only applies to the software path."
                      : "What the browser records is what you get — MP4 only when this browser offers it; otherwise WebM. The result panel names the format actually delivered."}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      className="mb-1 block text-xs text-ink-secondary"
                      htmlFor="export-fps"
                    >
                      Frame rate
                    </label>
                    <select
                      id="export-fps"
                      data-testid="export-fps"
                      value={fps}
                      disabled={status === "running"}
                      onChange={(event) => setFps(Number(event.target.value))}
                      className={SELECT_CLASS}
                    >
                      {EXPORT_FPS_OPTIONS.map((value) => (
                        <option key={value} value={value}>
                          {value} fps
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      className="mb-1 block text-xs text-ink-secondary"
                      htmlFor="export-quality"
                    >
                      Quality
                    </label>
                    <select
                      id="export-quality"
                      data-testid="export-quality"
                      value={quality}
                      disabled={status === "running"}
                      onChange={(event) =>
                        setQuality(event.target.value as ExportQuality)
                      }
                      className={SELECT_CLASS}
                    >
                      <option value="low">
                        Low (
                        {Math.round(videoBitrateFor(preset, "low") / 1_000_000)}{" "}
                        Mbps)
                      </option>
                      <option value="medium">
                        Medium (
                        {Math.round(
                          videoBitrateFor(preset, "medium") / 1_000_000,
                        )}{" "}
                        Mbps)
                      </option>
                      <option value="high">
                        High (
                        {Math.round(
                          videoBitrateFor(preset, "high") / 1_000_000,
                        )}{" "}
                        Mbps)
                      </option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    disabled={status === "running"}
                    onChange={(event) => setIncludeAudio(event.target.checked)}
                    className="h-3.5 w-3.5 accent-[#00D4FF]"
                  />
                  Include audio (offline mix, {preset.audioBitsPerSecond / 1000}{" "}
                  kbps)
                </label>
              </div>
            )}
            {preset.kind === "audio-only" && (
              <p className="text-xs leading-relaxed text-ink-secondary">
                Exports the timeline mix as 16-bit PCM WAV (48 kHz stereo) — no
                video, no MediaRecorder. The mix is rendered offline first, so
                it is faster than real time.
              </p>
            )}

            <div className="mt-2.5">
              <span className="mb-1 block text-xs text-ink-secondary">
                Range
              </span>
              <div
                className="flex gap-2"
                role="radiogroup"
                aria-label="Export range"
              >
                {(["full", "in-out"] as const).map((kind) => {
                  const disabled =
                    kind === "in-out" && (inUs === null || outUs === null);
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={rangeKind === kind}
                      disabled={disabled || status === "running"}
                      title={
                        disabled
                          ? "Set in/out points first (I / O)"
                          : kind === "full"
                            ? "Export the whole timeline"
                            : "Export the in/out range"
                      }
                      onClick={() => setRangeKind(kind)}
                      className={`flex-1 rounded-control border px-2 py-1.5 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
                        rangeKind === kind
                          ? "border-accent/60 bg-accent/10 text-accent"
                          : "border-hairline bg-raised text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {kind === "full" ? "Full timeline" : "In–Out range"}
                    </button>
                  );
                })}
              </div>
              <p
                className="mt-1 text-[11px] text-ink-secondary"
                data-testid="export-range-summary"
              >
                {rangeLabel}
                {totalFrames > 0 && preset.kind === "video" && (
                  <>
                    {" "}
                    · {totalFrames} frames · ~{formatSeconds(estimatedSeconds)}{" "}
                    to render
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Cover frame */}
          {preset.kind === "video" && (
            <div className={SECTION_CLASS}>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={coverEnabled}
                  disabled={status === "running"}
                  onChange={(event) => setCoverEnabled(event.target.checked)}
                  className="h-3.5 w-3.5 accent-[#00D4FF]"
                />
                <span className="font-semibold">
                  Cover frame (PNG, downloaded separately)
                </span>
              </label>
              {coverEnabled && range !== null && (
                <div className="mt-2.5">
                  {coverPreviewUrl !== null ? (
                    <img
                      src={coverPreviewUrl}
                      alt="Cover frame preview"
                      data-testid="cover-preview"
                      className="mb-2 aspect-video w-full rounded-control border border-hairline bg-black object-cover"
                    />
                  ) : (
                    <div
                      data-testid="cover-preview-loading"
                      className="mb-2 flex aspect-video w-full items-center justify-center rounded-control border border-hairline bg-raised text-[11px] text-ink-secondary"
                    >
                      Rendering cover preview…
                    </div>
                  )}
                  <input
                    type="range"
                    aria-label="Cover frame time"
                    data-testid="cover-slider"
                    min={range.startUs / 1_000_000}
                    max={Math.max(
                      range.startUs / 1_000_000,
                      (range.endUs - frameStepUs) / 1_000_000,
                    )}
                    step={1 / fps}
                    value={(coverTimeUs ?? range.startUs) / 1_000_000}
                    disabled={status === "running"}
                    onChange={(event) =>
                      setCoverTimeUs(
                        Math.round(Number(event.target.value) * 1_000_000),
                      )
                    }
                    className="w-full accent-[#00D4FF]"
                  />
                  <div className="mt-1 flex items-center justify-between">
                    <span className="font-mono text-[11px] text-ink-secondary">
                      {formatSeconds(
                        (coverTimeUs ?? range.startUs) / 1_000_000,
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={status === "running"}
                      onClick={() => setCoverTimeUs(playheadUs)}
                      className="rounded-control border border-hairline bg-raised px-2 py-1 text-[11px] font-medium text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Use playhead
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Pre-flight */}
          <div className={SECTION_CLASS}>
            <span className={LABEL_CLASS}>Pre-flight</span>
            {errors.length === 0 && warnings.length === 0 && (
              <p
                className="text-xs text-success"
                data-testid="export-preflight-ok"
              >
                Ready —{" "}
                {preset.kind === "audio-only" ? "mix" : `${totalFrames} frames`}{" "}
                to export.
              </p>
            )}
            <ul className="space-y-1">
              {errors.map((issue) => (
                <li
                  key={issue.message}
                  className="text-xs leading-relaxed text-danger"
                  data-testid="export-preflight-error"
                >
                  {issue.message}
                </li>
              ))}
              {warnings.map((issue) => (
                <li
                  key={issue.message}
                  className="text-xs leading-relaxed text-warning"
                >
                  {issue.message}
                </li>
              ))}
            </ul>
            {!capabilities.mediaRecorder && preset.kind === "video" && (
              <p className="mt-1 text-xs leading-relaxed text-danger">
                This browser has no MediaRecorder — video export is not possible
                here.
              </p>
            )}
            {preset.kind === "video" &&
              capabilities.supportedMimeTypes.length === 0 &&
              capabilities.mediaRecorder && (
                <p className="mt-1 text-xs leading-relaxed text-danger">
                  MediaRecorder exists but accepts none of the tried formats.
                </p>
              )}
          </div>

          {/* Progress / error */}
          {status === "running" && progress !== null && (
            <div className="px-4 py-3" data-testid="export-progress">
              <div
                className="h-2 overflow-hidden rounded-full bg-raised"
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full bg-accent transition-[width] duration-200 ease-out"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <p className="mt-2 font-mono text-[11px] text-ink-secondary">
                {progress.status === "mixing"
                  ? "Mixing audio…"
                  : progress.status === "verifying"
                    ? "Verifying the exported file…"
                    : `${effectiveEngine === "webcodecs" ? "Device encoder" : "Software"} · ${progress.percent}% · ${progress.fps} fps · ETA ${formatEta(progress.etaMs)} · ${progress.framesRendered}/${progress.totalFrames} frames`}
              </p>
              <button
                type="button"
                onClick={cancelExport}
                className="mt-2 inline-flex min-h-[44px] items-center rounded-control border border-danger/50 bg-danger/10 px-3 text-xs font-medium text-danger transition-colors duration-ui ease-out hover:bg-danger/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                Cancel export
              </button>
            </div>
          )}
          {status === "error" && error !== null && (
            <div className="px-4 py-3" data-testid="export-error">
              <p className="rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger">
                Export failed: {error}
              </p>
              <button
                type="button"
                onClick={() => {
                  setStatus("idle");
                  setError(null);
                }}
                className="mt-2 inline-flex h-8 items-center rounded-control border border-hairline bg-raised px-3 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                Try again
              </button>
            </div>
          )}

          {/* Export action */}
          {status !== "done" && (
            <div className="px-4 py-3">
              <button
                type="button"
                data-testid="export-start"
                disabled={exportDisabled}
                onClick={() => void runExport()}
                title={
                  errors.length > 0
                    ? "Fix the pre-flight errors first"
                    : preset.kind === "audio-only"
                      ? "Render the mix to WAV"
                      : "Export the video"
                }
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-control bg-accent px-3 text-xs font-semibold text-onaccent transition-colors duration-ui ease-out hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {status === "running" ? "Exporting…" : `Export ${preset.label}`}
              </button>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">
                {preset.kind === "video"
                  ? effectiveEngine === "webcodecs"
                    ? "Device encoder (WebCodecs) — the export uses your device's own encoder when available, with a bounded queue so memory stays in check. If the encoder fails, the export falls back to software recording."
                    : "Software export (MediaRecorder), rendered in real time in this browser — no hardware encoder, no watermark."
                  : "The WAV is rendered offline and downloads when the mix is ready."}
              </p>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
