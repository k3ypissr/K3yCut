/**
 * Export (Step 9, web-only) — barrel.
 *
 * Presets + format probing, pre-flight checks, deterministic
 * frame sequencing, offline audio mix + WAV, filename, the
 * MediaRecorder render job, and the export side panel.
 */

export { default as ExportPanel } from "./ExportPanel";
export {
  ExportCancelledError,
  ExportError,
  ExportJob,
  exportTotalFrames,
  getLastExportResult,
  renderCoverFrame,
} from "./exporter";
export type {
  ExportEngine,
  ExportOptions,
  ExportProgress,
  ExportResult,
  ExportResultSummary,
  ExportStatus,
} from "./exporter";
export {
  EXPORT_FPS_OPTIONS,
  EXPORT_PRESETS,
  MIME_TYPE_CANDIDATES,
  QUALITY_MULTIPLIERS,
  containerForMimeType,
  extensionForContainer,
  mimeTypeLabel,
  pickMimeType,
  presetById,
  probeExportCapabilities,
  videoBitrateFor,
} from "./presets";
export type {
  ExportCapabilities,
  ExportKind,
  ExportPreset,
  ExportQuality,
} from "./presets";
export { runPreflight } from "./preflight";
export type { PreflightInput, PreflightIssue } from "./preflight";
export {
  exportFrameCount,
  exportFrameTimes,
  frameTimeUs,
  rangeHasAudio,
  rangeHasVideo,
  resolveExportRange,
} from "./renderLoop";
export type { ExportRange, ExportRangeKind } from "./renderLoop";
export {
  WebCodecsFailedError,
  chooseWebCodecsPair,
  deviceDefaults,
  isLowMemoryDevice,
  pickDefaultPresetId,
  probeWebCodecsSupport,
  webCodecsAudioLabel,
  webCodecsPairLabel,
  webCodecsVideoLabel,
} from "./webcodecs";
export type {
  WebCodecsAudioKind,
  WebCodecsPair,
  WebCodecsSupport,
  WebCodecsVideoKind,
} from "./webcodecs";
export {
  MIX_SAMPLE_RATE,
  encodeWav,
  mixPlan,
  renderOfflineMix,
} from "./audioMix";
export type {
  AudioBufferLike,
  MixFileAccess,
  MixSegment,
  OfflineMixResult,
} from "./audioMix";
export {
  exportFileName,
  sanitizeFileNamePart,
  timestampPart,
} from "./filename";
