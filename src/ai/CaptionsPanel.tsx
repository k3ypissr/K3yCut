/**
 * Captions side panel (Step 11, web-only).
 *
 * Right-side drawer opened from the timeline's Auto-Captions
 * button or Captions → Auto-Captions…. Four sections:
 *
 * 1. Auto-Captions — pick a source clip (any V1/V2/A1 clip with a
 *    file), pick an engine, generate. Engines:
 *    - Whisper tiny: real speech recognition, in-browser
 *      (transformers.js + ONNX Runtime Web, model downloads once
 *      from the Hugging Face Hub). The result names this engine.
 *    - Dictate (microphone): the Web Speech API — live dictation
 *      only, it cannot transcribe a file; disabled where absent.
 *    - Transcript: pasted text, timed by word count — labelled
 *      "manual timing", never presented as recognition.
 *    Captions land as editable Text clips on T1 (one undo step),
 *    via the Step 10 text engine.
 * 2. Subtitles — import .srt/.vtt onto T1, export the T1 caption
 *    clips back to .srt/.vtt (round-trip tested).
 * 3. Beat detection — Web Audio decode + DSP on the source clip:
 *    tempo + beat markers on the timeline, snapping when Snap is on.
 * 4. Background removal (experimental) — ONNX MODNet masks on the
 *    selected video clip, computed lazily during playback.
 * 5. Models — the model manager: download state, progress, cancel.
 *
 * Nothing here fakes a result: a silent clip reports "no speech",
 * an engine that cannot run is disabled with its reason, and every
 * result summary names the engine that produced it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Captions, Download, Mic, Music, Upload, Wand2, X } from "lucide-react";
import { useProjectStore } from "../project/store";
import {
  addCaptionClipsCommand,
  addEffectCommand,
  removeEffectCommand,
} from "../project/commands";
import type { Clip } from "../project/types";
import { clipEndUs, findClipLocation } from "../project/types";
import { getImportedFile, hasImportedFile } from "../media/registry";
import { usePlaybackStore } from "../playback/store";
import { BG_REMOVE_SHADER_ID, bgRemoveEffectOf } from "../creative/effects";
import { parseSubtitles, serializeSrt, serializeVtt } from "./subtitles";
import type { CaptionSegment } from "./subtitles";
import { placeCaptionClips, resampleMono, transcriptToSegments, WHISPER_SAMPLE_RATE } from "./captions";
import { decodeClipAudio } from "./audio";
import { transcribeAudio } from "./whisper";
import type { WhisperProgress } from "./whisper";
import { isSpeechRecognitionAvailable, startDictation } from "./speech";
import type { DictationSession } from "./speech";
import { detectBeats } from "./beats";
import { useBeatStore } from "./beatStore";
import { AI_MODELS, useAiModelStore } from "./models";
import type { AiModelId } from "./models";
import { bgMaskStats, loadBgPipeline } from "./background";
import { recordBeatRun, recordCaptionRun } from "./lastRun";
import { readFileText } from "../project/file";

interface CaptionsPanelProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

type CaptionEngine = "whisper" | "dictation" | "transcript";
type PanelStatus = "idle" | "running" | "done" | "error";

interface CaptionRunResult {
  engineLabel: string;
  segments: number;
  placed: number;
  dropped: number;
}

const SECTION_CLASS = "border-b border-hairline px-4 py-3";
const LABEL_CLASS = "mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary";
const SELECT_CLASS =
  "h-8 w-full rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
const BUTTON_CLASS =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-control px-3 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

function newClipId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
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

function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

export default function CaptionsPanel({ open, onClose, onToast }: CaptionsPanelProps) {
  const project = useProjectStore((s) => s.project);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const modelStates = useAiModelStore((s) => s.models);
  const beatMarkers = useBeatStore((s) => s.markersUs);
  const beatBpm = useBeatStore((s) => s.bpm);
  const beatConfidence = useBeatStore((s) => s.confidence);
  const beatSource = useBeatStore((s) => s.sourceLabel);

  const [engine, setEngine] = useState<CaptionEngine>("whisper");
  const [sourceClipId, setSourceClipId] = useState<string>("");
  const [transcript, setTranscript] = useState("");
  const [status, setStatus] = useState<PanelStatus>("idle");
  const [progress, setProgress] = useState<{ label: string; percent: number } | null>(null);
  const [result, setResult] = useState<CaptionRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dictating, setDictating] = useState(false);
  const [capturedLines, setCapturedLines] = useState<string[]>([]);
  const [interim, setInterim] = useState("");
  const [beatRunning, setBeatRunning] = useState(false);
  const [beatError, setBeatError] = useState<string | null>(null);
  const [bgStats, setBgStats] = useState(() => bgMaskStats());
  const [modelBusy, setModelBusy] = useState<AiModelId | null>(null);

  const busyTokenRef = useRef(0);
  const cancelRef = useRef(false);
  const dictationRef = useRef<DictationSession | null>(null);
  const dictationLinesRef = useRef<Array<{ text: string; startUs: number; endUs: number }>>([]);
  const importInputRef = useRef<HTMLInputElement>(null);

  const speechAvailable = useMemo(() => isSpeechRecognitionAvailable(), []);

  // Source clips: any clip on V1/V2/A1 with a file held in this
  // session (sample clips have no file and cannot be transcribed).
  const sourceClips = useMemo(() => {
    const options: Array<{ clip: Clip; trackLabel: string }> = [];
    for (const track of project.tracks) {
      if (track.kind !== "Video" && track.kind !== "Audio") continue;
      for (const clip of track.clips) {
        if (clip.assetId === null) continue;
        if (!hasImportedFile(clip.assetId)) continue;
        options.push({ clip, trackLabel: track.label });
      }
    }
    return options.sort((a, b) => a.clip.timelineStartUs - b.clip.timelineStartUs);
  }, [project]);

  const sourceClip = sourceClips.find((entry) => entry.clip.id === sourceClipId)?.clip ?? null;

  // Default the source to the first available clip.
  useEffect(() => {
    if (sourceClipId === "" && sourceClips.length > 0) {
      setSourceClipId(sourceClips[0]?.clip.id ?? "");
    }
    if (sourceClipId !== "" && !sourceClips.some((entry) => entry.clip.id === sourceClipId)) {
      setSourceClipId(sourceClips[0]?.clip.id ?? "");
    }
  }, [sourceClips, sourceClipId]);

  // Background-removal stats refresh while the panel is open.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setBgStats(bgMaskStats()), 2000);
    return () => window.clearInterval(timer);
  }, [open ]);

  // Caption clips currently on T1 (for export).
  const captionClips = useMemo(() => {
    const track = project.tracks.find((t) => t.id === "T1");
    if (track === undefined) return [];
    return track.clips
      .filter((clip) => clip.caption === true && clip.text !== undefined)
      .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  }, [project]);

  const selectedClip = useMemo(() => {
    if (selectedClipId === null) return null;
    return findClipLocation(project, selectedClipId)?.clip ?? null;
  }, [project, selectedClipId]);
  const selectedHasBgRemove = selectedClip !== null && bgRemoveEffectOf(selectedClip) !== null;
  const selectedIsVideo =
    selectedClip !== null &&
    findClipLocation(project, selectedClip.id)?.track.kind === "Video";

  const placeAndDispatch = useCallback(
    (segments: CaptionSegment[], offsetUs: number, engineLabel: string, sourceLabel: string | null) => {
      const store = useProjectStore.getState();
      const track = store.project.tracks.find((t) => t.id === "T1");
      const existing =
        track?.clips.map((clip) => ({
          startUs: clip.timelineStartUs,
          endUs: clipEndUs(clip),
        })) ?? [];
      const { placed, dropped } = placeCaptionClips(segments, existing, offsetUs, () =>
        newClipId("clip-caption"),
      );
      if (placed.length > 0) {
        store.dispatch(
          addCaptionClipsCommand(
            "T1",
            placed.map((entry) => entry.clip),
          ),
        );
      }
      const run = {
        engine:
          engineLabel === "Whisper tiny (transformers.js)"
            ? ("whisper" as const)
            : engineLabel === "Dictate (microphone)"
              ? ("dictation" as const)
              : engineLabel === "Transcript (manual timing)"
                ? ("transcript" as const)
                : ("import" as const),
        engineLabel,
        segments: segments.length,
        placed: placed.length,
        dropped: dropped.length,
        sourceLabel,
        clipIds: placed.map((entry) => entry.clip.id),
        atMs: Date.now(),
      };
      recordCaptionRun(run);
      setResult({ engineLabel, segments: segments.length, placed: placed.length, dropped: dropped.length });
      setStatus("done");
      return placed.length;
    },
    [],
  );

  const runWhisper = useCallback(async () => {
    if (sourceClip === null || sourceClip.assetId === null) {
      setError("Pick a source clip with a file first.");
      setStatus("error");
      return;
    }
    const file = getImportedFile(sourceClip.assetId);
    if (file === undefined) {
      setError("That clip's file is not available in this session — relink it first.");
      setStatus("error");
      return;
    }
    cancelRef.current = false;
    setStatus("running");
    setError(null);
    setResult(null);
    setProgress({ label: "Decoding audio…", percent: 0 });
    try {
      const audio = await decodeClipAudio(
        file,
        sourceClip.sourceInUs,
        sourceClip.timelineDurationUs,
      );
      if (audio === null) {
        throw new Error("Could not decode this clip's audio (unsupported format or file too large).");
      }
      if (audio.silent) {
        setProgress(null);
        setResult({ engineLabel: "Whisper tiny (transformers.js)", segments: 0, placed: 0, dropped: 0 });
        recordCaptionRun({
          engine: "whisper",
          engineLabel: "Whisper tiny (transformers.js)",
          segments: 0,
          placed: 0,
          dropped: 0,
          sourceLabel: sourceClip.name,
          clipIds: [],
          atMs: Date.now(),
        });
        setStatus("done");
        onToast("The clip's audio is silent — no captions to generate");
        return;
      }
      if (cancelRef.current) {
        setStatus("idle");
        setProgress(null);
        return;
      }
      const audio16k = resampleMono(audio.samples, audio.sampleRate, WHISPER_SAMPLE_RATE);
      const onWhisperProgress = (progress: WhisperProgress) => {
        if (progress.phase === "loading-model") {
          setProgress({
            label: progress.file !== null ? `Downloading Whisper model — ${progress.file}` : "Loading Whisper model…",
            percent: Math.round(progress.progress * 70),
          });
        } else {
          setProgress({ label: "Transcribing…", percent: 70 + Math.round(progress.progress * 30) });
        }
      };
      const segments = await transcribeAudio(
        audio16k,
        onWhisperProgress,
        () => cancelRef.current,
      );
      if (cancelRef.current) {
        setStatus("idle");
        setProgress(null);
        return;
      }
      setProgress(null);
      placeAndDispatch(segments, sourceClip.timelineStartUs, "Whisper tiny (transformers.js)", sourceClip.name);
      onToast(
        segments.length === 0
          ? "Whisper heard no speech in this clip"
          : `Captions ready — ${segments.length} segment(s) from Whisper tiny`,
      );
    } catch (error) {
      if (cancelRef.current) {
        setStatus("idle");
        setProgress(null);
        return;
      }
      setProgress(null);
      setError(error instanceof Error ? error.message : "Caption generation failed");
      setStatus("error");
    }
  }, [sourceClip, placeAndDispatch, onToast]);

  const runTranscript = useCallback(() => {
    if (sourceClip === null) {
      setError("Pick a source clip first — the transcript is timed across it.");
      setStatus("error");
      return;
    }
    if (transcript.trim() === "") {
      setError("Paste a transcript first.");
      setStatus("error");
      return;
    }
    const segments = transcriptToSegments(
      transcript,
      sourceClip.timelineStartUs,
      clipEndUs(sourceClip),
    );
    if (segments.length === 0) {
      setError("The transcript produced no segments — it may be too short for this clip.");
      setStatus("error");
      return;
    }
    placeAndDispatch(segments, 0, "Transcript (manual timing)", sourceClip.name);
    onToast(`Captions ready — ${segments.length} segment(s) from the pasted transcript`);
  }, [sourceClip, transcript, placeAndDispatch, onToast]);

  const startDictationRun = useCallback(() => {
    if (!speechAvailable) {
      setError("Web Speech API is not available in this browser.");
      setStatus("error");
      return;
    }
    cancelRef.current = false;
    dictationLinesRef.current = [];
    setCapturedLines([]);
    setInterim("");
    setStatus("running");
    setError(null);
    setResult(null);
    const startWallMs = Date.now();
    const startPlayheadUs = playheadUs;
    let lastEndUs = startPlayheadUs;
    try {
      const session = startDictation({
        onFinal: (text) => {
          const nowUs = startPlayheadUs + (Date.now() - startWallMs) * 1000;
          dictationLinesRef.current.push({ text, startUs: lastEndUs, endUs: nowUs });
          lastEndUs = nowUs;
          setCapturedLines(dictationLinesRef.current.map((line) => line.text));
        },
        onInterim: (text) => setInterim(text),
        onEnd: (error) => {
          setDictating(false);
          dictationRef.current = null;
          if (error !== null && error !== "aborted") {
            setError(`Dictation stopped: ${error}`);
            setStatus("error");
          }
        },
      });
      dictationRef.current = session;
      setDictating(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Dictation could not start");
      setStatus("error");
    }
  }, [speechAvailable, playheadUs]);

  const stopDictationRun = useCallback(() => {
    dictationRef.current?.stop();
    dictationRef.current = null;
    setDictating(false);
    setInterim("");
    const lines = dictationLinesRef.current;
    if (lines.length === 0) {
      setStatus("idle");
      onToast("Dictation stopped — nothing was said");
      return;
    }
    const segments: CaptionSegment[] = lines.map((line) => ({
      startUs: line.startUs,
      endUs: Math.max(line.endUs, line.startUs + 33_333),
      text: line.text,
    }));
    placeAndDispatch(segments, 0, "Dictate (microphone)", null);
    onToast(`Captions ready — ${segments.length} dictated line(s)`);
  }, [placeAndDispatch, onToast]);

  const cancelRun = useCallback(() => {
    cancelRef.current = true;
    if (dictationRef.current !== null) {
      dictationRef.current.stop();
      dictationRef.current = null;
      setDictating(false);
    }
    setStatus("idle");
    setProgress(null);
    onToast("Caption run cancelled");
  }, [onToast]);

  const onImportFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file === undefined) return;
      let text: string;
      try {
        text = await readFileText(file);
      } catch {
        onToast(`Could not read ${file.name}`);
        return;
      }
      const parsed = parseSubtitles(file.name, text);
      if (parsed === null) {
        onToast(`${file.name} is not an .srt or .vtt file`);
        return;
      }
      if (parsed.segments.length === 0) {
        onToast(`${file.name} has no readable cues${parsed.skipped > 0 ? ` (${parsed.skipped} skipped)` : ""}`);
        return;
      }
      const placed = placeAndDispatch(parsed.segments, 0, "Import (.srt/.vtt)", file.name);
      onToast(
        `Imported ${parsed.segments.length} cue(s) from ${file.name} — ${placed} clip(s) placed on T1` +
          (parsed.skipped > 0 ? `, ${parsed.skipped} skipped` : ""),
      );
    },
    [placeAndDispatch, onToast],
  );

  const exportSubtitles = useCallback(
    (format: "srt" | "vtt") => {
      if (captionClips.length === 0) return;
      const segments: CaptionSegment[] = captionClips.map((clip) => ({
        startUs: clip.timelineStartUs,
        endUs: clipEndUs(clip),
        text: clip.text?.text ?? clip.name,
      }));
      const text = format === "srt" ? serializeSrt(segments) : serializeVtt(segments);
      const base = project.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "captions";
      downloadBlob(new Blob([text], { type: "text/plain" }), `${base}-captions.${format}`);
      onToast(`Exported ${segments.length} caption(s) as .${format}`);
    },
    [captionClips, project.name, onToast],
  );

  const runBeatDetection = useCallback(async () => {
    if (sourceClip === null || sourceClip.assetId === null) {
      setBeatError("Pick a source clip with a file first.");
      return;
    }
    const file = getImportedFile(sourceClip.assetId);
    if (file === undefined) {
      setBeatError("That clip's file is not available in this session — relink it first.");
      return;
    }
    setBeatRunning(true);
    setBeatError(null);
    try {
      const audio = await decodeClipAudio(file, sourceClip.sourceInUs, sourceClip.timelineDurationUs);
      if (audio === null) {
        setBeatError("Could not decode this clip's audio.");
        return;
      }
      const result = detectBeats(audio.samples, audio.sampleRate);
      if (result === null) {
        setBeatError("No beat could be found — the audio may be silent or have no steady tempo.");
        return;
      }
      const markersUs = result.beats
        .map((seconds) => sourceClip.timelineStartUs + Math.round(seconds * 1_000_000))
        .filter((us) => us >= sourceClip.timelineStartUs && us < clipEndUs(sourceClip))
        .sort((a, b) => a - b);
      useBeatStore.getState().setBeats({
        markersUs,
        bpm: result.bpm,
        confidence: result.confidence,
        sourceLabel: sourceClip.name,
      });
      recordBeatRun({
        bpm: result.bpm,
        beats: markersUs.length,
        confidence: result.confidence,
        sourceLabel: sourceClip.name,
        atMs: Date.now(),
      });
      onToast(`Beat detection: ${result.bpm.toFixed(1)} BPM, ${markersUs.length} markers on the timeline`);
    } finally {
      setBeatRunning(false);
    }
  }, [sourceClip, onToast]);

  const downloadModel = useCallback(
    async (modelId: AiModelId) => {
      cancelRef.current = false;
      // Generation counter: a superseded load (cancelled, then
      // retried) settling late must not clear the busy flag while
      // the retry is still running.
      const token = (busyTokenRef.current += 1);
      setModelBusy(modelId);
      try {
        if (modelId === "whisper-tiny") {
          const { loadWhisperPipeline } = await import("./whisper");
          await loadWhisperPipeline(() => undefined, () => cancelRef.current);
        } else {
          await loadBgPipeline(() => undefined, () => cancelRef.current);
        }
        onToast(`${AI_MODELS.find((m) => m.id === modelId)?.label ?? modelId} is ready`);
      } catch (error) {
        if (!cancelRef.current) {
          onToast(
            `Could not download ${modelId}: ${error instanceof Error ? error.message : "unknown error"}`,
          );
        }
      } finally {
        if (busyTokenRef.current === token) setModelBusy(null);
        setBgStats(bgMaskStats());
      }
    },
    [onToast],
  );

  const applyBgRemove = useCallback(() => {
    if (selectedClip === null) return;
    useProjectStore
      .getState()
      .dispatch(
        addEffectCommand(selectedClip.id, {
          id: newClipId("effect-bg"),
          shaderId: BG_REMOVE_SHADER_ID,
          params: {},
        }),
      );
    onToast("Background removal (experimental) applied — masks compute while the clip plays");
  }, [selectedClip, onToast]);

  const removeBgRemove = useCallback(() => {
    if (selectedClip === null) return;
    const effect = bgRemoveEffectOf(selectedClip);
    if (effect === null) return;
    useProjectStore.getState().dispatch(removeEffectCommand(selectedClip.id, effect.id));
    onToast("Background removal removed from the selected clip");
  }, [selectedClip, onToast]);

  const whisperState = modelStates["whisper-tiny"];
  const bgState = modelStates["bg-remove"];
  const running = status === "running";

  if (!open) return null;

  return (
    <aside
      data-testid="captions-panel"
      aria-label="Captions"
      className="fixed bottom-0 right-0 top-20 z-50 flex w-[400px] flex-col overflow-y-auto border-l border-hairline bg-panel shadow-[-8px_0_32px_rgba(0,0,0,0.45)]"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-hairline px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Captions className="h-4 w-4 text-accent" aria-hidden="true" />
          Captions &amp; AI
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close captions panel"
          title="Close captions panel"
          className="rounded-control p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Auto-Captions */}
      <div className={SECTION_CLASS}>
        <span className={LABEL_CLASS}>Auto-Captions</span>
        <label className="mb-1 block text-xs text-ink-secondary" htmlFor="captions-source">
          Source clip
        </label>
        <select
          id="captions-source"
          data-testid="captions-source"
          value={sourceClipId}
          disabled={running || sourceClips.length === 0}
          onChange={(event) => setSourceClipId(event.target.value)}
          className={SELECT_CLASS}
        >
          {sourceClips.map(({ clip, trackLabel }) => (
            <option key={clip.id} value={clip.id}>
              {clip.name} ({trackLabel}, {formatSeconds(clip.timelineDurationUs / 1_000_000)})
            </option>
          ))}
        </select>
        {sourceClips.length === 0 && (
          <p className="mt-1 text-[11px] leading-relaxed text-warning">
            No clip with a file yet — import a video or audio file and drop it on the timeline first.
            Sample clips have no audio to transcribe.
          </p>
        )}

        <div className="mt-3 space-y-2" role="radiogroup" aria-label="Caption engine">
          <label className="flex items-start gap-2 text-xs">
            <input
              type="radio"
              name="caption-engine"
              value="whisper"
              checked={engine === "whisper"}
              disabled={running}
              onChange={() => setEngine("whisper")}
              className="mt-0.5 accent-[#00D4FF]"
            />
            <span>
              <span className="font-semibold">Whisper tiny</span> — real speech recognition, in the browser
              <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-secondary">
                {whisperState.status === "ready"
                  ? "Model ready — no download needed."
                  : whisperState.status === "downloading"
                    ? `Downloading model… ${Math.round(whisperState.progress * 100)}%${whisperState.file !== null ? ` — ${whisperState.file}` : ""}`
                    : whisperState.status === "error"
                      ? `Last load failed: ${whisperState.error ?? "unknown error"}`
                      : "Downloads ≈ 43 MB once from the Hugging Face Hub, then runs offline. Audio never leaves this machine."}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="radio"
              name="caption-engine"
              value="dictation"
              checked={engine === "dictation"}
              disabled={running || !speechAvailable}
              onChange={() => setEngine("dictation")}
              className="mt-0.5 accent-[#00D4FF]"
            />
            <span>
              <span className="font-semibold">Dictate (microphone)</span> — Web Speech API, live only
              <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-secondary">
                {speechAvailable
                  ? "Speak while it listens; each finished phrase becomes a caption at the playhead. It cannot transcribe a file."
                  : "Not available in this browser (headless Chromium and Firefox have no speech service)."}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="radio"
              name="caption-engine"
              value="transcript"
              checked={engine === "transcript"}
              disabled={running}
              onChange={() => setEngine("transcript")}
              className="mt-0.5 accent-[#00D4FF]"
            />
            <span>
              <span className="font-semibold">Transcript (manual timing)</span> — paste the words
              <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-secondary">
                No speech recognition: the text is timed across the clip by word count.
              </span>
            </span>
          </label>
        </div>

        {engine === "transcript" && (
          <textarea
            data-testid="captions-transcript"
            value={transcript}
            disabled={running}
            onChange={(event) => setTranscript(event.target.value)}
            placeholder="Paste the transcript here — one sentence per line works best."
            rows={4}
            className="mt-2 w-full rounded-control border border-hairline bg-raised px-2 py-1.5 text-xs text-ink placeholder:text-ink-disabled focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          />
        )}

        {engine === "dictation" && capturedLines.length > 0 && (
          <ul className="mt-2 space-y-1 rounded-control border border-hairline bg-raised px-2 py-1.5 text-xs text-ink-secondary" data-testid="captions-dictated-lines">
            {capturedLines.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
            {interim !== "" && <li className="text-ink-disabled">{interim}…</li>}
          </ul>
        )}

        <div className="mt-3 flex gap-2">
          {engine === "dictation" ? (
            dictating ? (
              <button
                type="button"
                data-testid="captions-stop-dictation"
                onClick={stopDictationRun}
                className={`${BUTTON_CLASS} flex-1 bg-accent font-semibold text-onaccent hover:opacity-90`}
              >
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                Stop &amp; place captions
              </button>
            ) : (
              <button
                type="button"
                data-testid="captions-start-dictation"
                disabled={running || !speechAvailable}
                onClick={startDictationRun}
                className={`${BUTTON_CLASS} flex-1 bg-accent font-semibold text-onaccent hover:opacity-90`}
              >
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                Start dictation
              </button>
            )
          ) : (
            <button
              type="button"
              data-testid="captions-generate"
              disabled={running || sourceClip === null || (engine === "transcript" && transcript.trim() === "")}
              onClick={() => void (engine === "whisper" ? runWhisper() : runTranscript())}
              title={
                sourceClip === null
                  ? "Pick a source clip first"
                  : engine === "whisper"
                    ? "Transcribe the source clip with Whisper tiny (in-browser)"
                    : "Time the pasted transcript across the source clip"
              }
              className={`${BUTTON_CLASS} flex-1 bg-accent font-semibold text-onaccent hover:opacity-90`}
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              {running ? "Generating…" : "Generate captions"}
            </button>
          )}
          {running && (
            <button
              type="button"
              data-testid="captions-cancel"
              onClick={cancelRun}
              className={`${BUTTON_CLASS} border border-danger/50 bg-danger/10 text-danger hover:bg-danger/20`}
            >
              Cancel
            </button>
          )}
        </div>

        {progress !== null && (
          <div className="mt-2" data-testid="captions-progress">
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
            <p className="mt-1.5 font-mono text-[11px] text-ink-secondary">
              {progress.label} · {progress.percent}%
            </p>
          </div>
        )}
        {status === "done" && result !== null && (
          <p className="mt-2 rounded-control border border-success/40 bg-success/10 px-3 py-2 text-xs leading-relaxed text-success" data-testid="captions-result">
            {result.segments === 0
              ? "No speech found — no captions were created."
              : `${result.placed} caption clip(s) placed on T1 from ${result.engineLabel} (${result.segments} segment(s))${result.dropped > 0 ? ` — ${result.dropped} segment(s) dropped, no free frame on T1` : ""}.`}
            {" "}Edit the text in the Inspector&apos;s Text section.
          </p>
        )}
        {status === "error" && error !== null && (
          <p className="mt-2 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger" data-testid="captions-error">
            Caption generation failed: {error}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">
          Captions are editable Text clips on T1 — select one and edit its text, size or style in the Inspector.
          One run is one undo step (Ctrl+Z).
        </p>
      </div>

      {/* Subtitles */}
      <div className={SECTION_CLASS}>
        <span className={LABEL_CLASS}>Subtitles (.srt / .vtt)</span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="captions-import"
            disabled={running}
            onClick={() => importInputRef.current?.click()}
            className={`${BUTTON_CLASS} border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import .srt / .vtt
          </button>
          <button
            type="button"
            data-testid="captions-export-srt"
            disabled={captionClips.length === 0}
            title={captionClips.length === 0 ? "No caption clips on T1 yet" : "Download the T1 caption clips as .srt"}
            onClick={() => exportSubtitles("srt")}
            className={`${BUTTON_CLASS} border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export .srt
          </button>
          <button
            type="button"
            data-testid="captions-export-vtt"
            disabled={captionClips.length === 0}
            title={captionClips.length === 0 ? "No caption clips on T1 yet" : "Download the T1 caption clips as .vtt"}
            onClick={() => exportSubtitles("vtt")}
            className={`${BUTTON_CLASS} border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export .vtt
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">
          {captionClips.length === 0
            ? "Import places cues on T1 at their own times; export writes only the caption clips (titles are left out)."
            : `${captionClips.length} caption clip(s) on T1 ready to export.`}
        </p>
        <input
          ref={importInputRef}
          type="file"
          accept=".srt,.vtt"
          data-testid="captions-import-input"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => void onImportFileChange(event)}
        />
      </div>

      {/* Beat detection */}
      <div className={SECTION_CLASS}>
        <span className={LABEL_CLASS}>Beat detection</span>
        <p className="text-xs leading-relaxed text-ink-secondary">
          Analyses the source clip&apos;s audio in the browser (Web Audio decode + onset DSP, no model) and
          drops beat markers on the timeline. Markers snap like clip edges when Snap is on.
        </p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            data-testid="beats-detect"
            disabled={beatRunning || sourceClip === null}
            title={sourceClip === null ? "Pick a source clip first" : "Detect the tempo and beats of the source clip"}
            onClick={() => void runBeatDetection()}
            className={`${BUTTON_CLASS} flex-1 border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            <Music className="h-3.5 w-3.5" aria-hidden="true" />
            {beatRunning ? "Detecting…" : "Detect beats"}
          </button>
          <button
            type="button"
            data-testid="beats-clear"
            disabled={beatMarkers.length === 0}
            onClick={() => useBeatStore.getState().clearBeats()}
            className={`${BUTTON_CLASS} border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            Clear
          </button>
        </div>
        {beatError !== null && (
          <p className="mt-2 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger" data-testid="beats-error">
            {beatError}
          </p>
        )}
        {beatMarkers.length > 0 && beatBpm !== null && (
          <p className="mt-2 text-xs leading-relaxed text-ink-secondary" data-testid="beats-result">
            {beatBpm.toFixed(1)} BPM · {beatMarkers.length} beat marker(s)
            {beatConfidence !== null ? ` · confidence ${(beatConfidence * 100).toFixed(0)}%` : ""}
            {beatSource !== null ? ` · from “${beatSource}”` : ""}
          </p>
        )}
      </div>

      {/* Background removal */}
      <div className={SECTION_CLASS}>
        <span className={LABEL_CLASS}>Background removal — experimental</span>
        <p className="text-xs leading-relaxed text-ink-secondary">
          ONNX person segmentation (MODNet, in-browser via ONNX Runtime Web — wasm CPU first, WebGPU as
          fallback). Applies to the selected video clip; masks compute while the clip plays and appear on the
          next frame. Quality on real people is not verified in this VM — check it on real footage.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="bg-apply"
            disabled={selectedClip === null || !selectedIsVideo || selectedHasBgRemove}
            title={
              selectedClip === null
                ? "Select a video clip on the timeline first"
                : !selectedIsVideo
                  ? "Background removal applies to video clips only"
                  : selectedHasBgRemove
                    ? "Already applied to the selected clip"
                    : "Apply background removal to the selected clip"
            }
            onClick={applyBgRemove}
            className={`${BUTTON_CLASS} flex-1 border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            Apply to selected clip
          </button>
          <button
            type="button"
            data-testid="bg-remove"
            disabled={!selectedHasBgRemove}
            onClick={removeBgRemove}
            className={`${BUTTON_CLASS} border border-hairline bg-raised text-ink hover:bg-panel`}
          >
            Remove
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary" data-testid="bg-status">
          {selectedClip === null
            ? "No clip selected."
            : `Selected: “${selectedClip.name}”${selectedHasBgRemove ? " — background removal on." : ""}`}
          {bgState.device !== null ? ` Model on ${bgState.device}.` : ""}
          {bgStats.computed > 0 ? ` ${bgStats.computed} mask(s) computed, ${bgStats.applied} applied.` : ""}
        </p>
      </div>

      {/* Model manager */}
      <div className="px-4 py-3">
        <span className={LABEL_CLASS}>Models</span>
        <ul className="space-y-3">
          {AI_MODELS.map((model) => {
            const state = modelStates[model.id];
            const busy = modelBusy === model.id;
            return (
              <li key={model.id} className="rounded-control border border-hairline bg-raised px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{model.label}</span>
                  <span className="font-mono text-[11px] text-ink-secondary">
                    {state.status === "ready"
                      ? `ready${state.device !== null ? ` · ${state.device}` : ""}`
                      : state.status === "downloading"
                        ? `${Math.round(state.progress * 100)}%`
                        : state.status === "error"
                          ? "error"
                          : state.status === "cancelled"
                            ? "cancelled"
                            : "not downloaded"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  {model.description} {model.sizeLabel} · {model.hubId}
                </p>
                {state.status === "downloading" && (
                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-panel"
                    role="progressbar"
                    aria-valuenow={Math.round(state.progress * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className="h-full bg-accent" style={{ width: `${state.progress * 100}%` }} />
                  </div>
                )}
                {state.status === "error" && state.error !== null && (
                  <p className="mt-1 text-[11px] leading-relaxed text-danger">{state.error}</p>
                )}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    data-testid={`model-download-${model.id}`}
                    disabled={state.status === "ready" || state.status === "downloading" || busy}
                    onClick={() => void downloadModel(model.id)}
                    className={`${BUTTON_CLASS} border border-hairline bg-panel text-ink hover:bg-raised`}
                  >
                    {state.status === "ready" ? "Downloaded" : "Download"}
                  </button>
                  {state.status === "downloading" && (
                    <button
                      type="button"
                      data-testid={`model-cancel-${model.id}`}
                      onClick={() => {
                        cancelRef.current = true;
                        // The in-flight load may still be waiting
                        // on a stalled download (its own timeout
                        // fires eventually) — release the busy flag
                        // now so Download is usable again
                        // immediately; the load's own finally also
                        // clears it when it settles.
                        setModelBusy(null);
                        useAiModelStore.getState().setModel(model.id, { status: "cancelled", progress: 0, file: null });
                      }}
                      className={`${BUTTON_CLASS} border border-danger/50 bg-danger/10 text-danger hover:bg-danger/20`}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">
          Models download once from the Hugging Face Hub and are cached by the browser. Cancel stops waiting —
          a download already in flight may finish in the background and the next attempt reuses it.
        </p>
      </div>
    </aside>
  );
}
