import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, ReactElement } from "react";
import {
  AudioLines,
  Clapperboard,
  FileWarning,
  Folder,
  Grid2x2,
  Image,
  Link2,
  List,
  Music,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Type,
  Upload,
  X,
} from "lucide-react";
import { formatAssetMeta, formatDurationLabel } from "../media/metadata";
import { isAssetOffline } from "../media/registry";
import { startAssetDrag } from "../media/dragdrop";
import {
  getPeaks,
  getProxyUrl,
  getThumbnailUrl,
  hasProxy,
  useMediaCacheVersion,
} from "../media/indexer";
import { cancelMediaJob, useMediaJobs } from "../media/jobs";
import type { MediaJob } from "../media/jobs";
import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  addClipCommand,
  addEffectCommand,
  addTransitionCommand,
  findClipLocation,
  findTrack,
  projectTransitions,
  removeEffectCommand,
  removeTransitionCommand,
  replaceClipKeyframesCommand,
  setClipPropertyCommand,
  updateEffectCommand,
  useProjectStore,
} from "../project";
import type { Asset, Clip, MediaType } from "../project/types";
import { usePlaybackStore } from "../playback/store";
import {
  ADJUST_SHADER_ID,
  EFFECT_PRESETS,
  LUT_SHADER_ID,
  VIGNETTE_SHADER_ID,
  activePresetOnClip,
  fullAdjustmentParams,
  isPresetActiveOnClip,
  lutEffectOf,
} from "../creative/effects";
import type { EffectPreset } from "../creative/effects";
import { LutParseError, parseCube } from "../creative/lut";
import { DEFAULT_LUTS } from "../creative/defaultLuts";
import type { DefaultLut } from "../creative/defaultLuts";
import { TEXT_ANIMATION_PRESETS } from "../creative/textPresets";
import {
  ANIMATION_PRESETS,
  findActiveAnimationPreset,
  isAnimationPresetActiveAtAnySpeed,
  resolveAnimationPresetKeyframes,
  retimeActiveAnimationPresets,
} from "../creative/animationPresets";
import type { AnimationPreset } from "../creative/animationPresets";
import {
  SPEED_RAMP_PRESET_ID,
  TRENDING_PRESETS,
  isSpeedRampActive,
  speedRampPoints,
} from "../creative/trendingPresets";
import { TRANSITION_TYPES } from "../creative/transitions";
import { useCreativeUiStore } from "../creative/ui";
import { secondsToUs } from "../timeline/time";
import PanelHeader from "./PanelHeader";
import type { PanelId } from "./PanelHeader";

/** New id for clips / effects / transitions (same pattern as Timeline's newClipId). */
function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9)}`;
}

export const PROJECT_TABS = [
  "Media",
  "Audio",
  "Text",
  "Stickers",
  "Effects",
  "Transitions",
  "Filters/LUTs",
] as const;

export type ProjectTab = (typeof PROJECT_TABS)[number];

const TAB_ICONS: Record<ProjectTab, typeof Folder> = {
  Media: Folder,
  Audio: Music,
  Text: Type,
  Stickers: Sticker,
  Effects: Sparkles,
  Transitions: SlidersHorizontal,
  "Filters/LUTs": Image,
};

/** One-line explanation per tab (fix round 4): the per-tab
 * description bars under the tab row are gone, so the explanation
 * lives in the tab button's hover tooltip instead — zero vertical
 * space, same information on hover. */
const TAB_DESCRIPTIONS: Record<ProjectTab, string> = {
  Media: "Import, search and drag media onto the timeline.",
  Audio:
    "Audio files import with the rest of your media — press Ctrl+I or drop a file on the Media tab.",
  Text: "Add title clips on T1; edit text, stroke, shadow and animation in the Inspector's Text section.",
  Stickers: "No stickers yet — stickers arrive in Step 13.",
  Effects: "Tap a preset to apply it to the selected clip; tap it again to remove it.",
  Transitions:
    "A transition blends the end of one clip into the start of the next clip on the same track.",
  "Filters/LUTs":
    "Apply a built-in LUT or import your own .cube file. LUTs are stored in the project file; 3D LUTs up to 33³ supported.",
};
/** Hover-wheel handler for the Project tab row (fix round 2): a
 * vertical wheel delta scrolls the row horizontally. Native
 * horizontal wheel / trackpad deltas pass through untouched. Module
 * scope so the callback ref can add/remove the exact same listener
 * across remounts. */
function onTabRowWheel(event: WheelEvent): void {
  const el = event.currentTarget as HTMLDivElement;
  if (event.deltaX !== 0 || event.deltaY === 0) return;
  if (el.scrollWidth <= el.clientWidth) return;
  event.preventDefault();
  el.scrollLeft += event.deltaY;
}

/** Honest empty states for tabs whose content arrives in a later step. */
const EMPTY_STATES: Record<"Audio" | "Stickers", { step: number; message: string }> = {
  Audio: { step: 6, message: "Audio files import with the rest of your media — press Ctrl+I or drop a file on the Media tab. Imported audio shows up there." },
  Stickers: { step: 13, message: "No stickers yet — stickers arrive in Step 13." },
};

/** Step 7 brings real thumbnails; until then a plain type icon on a
 * per-type gradient stands in for the thumb (spec §5 Step 6). */
const TYPE_GRADIENT: Record<MediaType, string> = {
  video: "linear-gradient(135deg, #1d4ed8 0%, #00d4ff 100%)",
  audio: "linear-gradient(135deg, #0f766e 0%, #2dd4a0 100%)",
  image: "linear-gradient(135deg, #334155 0%, #94a3b8 100%)",
};

/** Step 7: a mini waveform from real peaks (audio assets only). */
function MiniWaveform({ peaks, className }: { peaks: number[]; className?: string }) {
  const width = 96;
  const height = 28;
  const barWidth = width / peaks.length;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      {peaks.map((peak, i) => {
        const h = Math.max(1, peak * height);
        return (
          <rect
            key={i}
            x={i * barWidth}
            y={(height - h) / 2}
            width={Math.max(0.5, barWidth - 0.5)}
            height={h}
            rx={0.5}
            fill="rgba(255,255,255,0.75)"
          />
        );
      })}
    </svg>
  );
}

const TYPE_ICON: Record<MediaType, typeof Clapperboard> = {
  video: Clapperboard,
  audio: Music,
  image: Image,
};

// ---- Step 10 tabs ----------------------------------------------------------

/** Selected clip (or null) for the Step 10 tabs. */
function useSelectedClipForPanel(): Clip | null {
  return useProjectStore((state) => {
    if (state.selectedClipId === null) return null;
    return findClipLocation(state.project, state.selectedClipId)?.clip ?? null;
  });
}

const PANEL_BTN =
  "rounded-control px-2 py-1 text-[11px] font-medium text-accent transition-colors duration-ui ease-out hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled";

/** Text tab: add title clips to T1, list the text clips. */
function TextTab() {
  const project = useProjectStore((s) => s.project);
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const textTrack = findTrack(project, "T1");
  const textClips = useMemo(() => {
    const clips: Clip[] = [];
    for (const track of project.tracks) {
      if (track.kind !== "Text") continue;
      clips.push(...track.clips);
    }
    return clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  }, [project]);

  const addTitle = () => {
    if (textTrack === null) return;
    const store = useProjectStore.getState();
    // First free 5 s slot at or after the playhead on T1.
    const durationUs = secondsToUs(5);
    let startUs = playheadUs;
    const sorted = [...textTrack.clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    for (const clip of sorted) {
      const end = clip.timelineStartUs + clip.timelineDurationUs;
      if (startUs + durationUs <= clip.timelineStartUs) break;
      if (startUs < end) startUs = end;
    }
    const clip: Clip = {
      id: newId("clip-title"),
      assetId: null,
      name: "Title",
      timelineStartUs: startUs,
      timelineDurationUs: durationUs,
      sourceInUs: 0,
      speedCurve: [],
      transform: { ...DEFAULT_TRANSFORM },
      opacity: 100,
      blendMode: "Normal",
      effects: [],
      keyframes: [],
      seed: Math.floor(Math.random() * 1000),
      text: { ...DEFAULT_TEXT_STYLE },
    };
    store.dispatch(addClipCommand("T1", clip));
    store.selectClip(clip.id);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <button
        type="button"
        onClick={addTitle}
        disabled={textTrack === null}
        title="Add a 5 s title clip on T1 at the playhead (or the next free slot)"
        className="w-full rounded-control border border-hairline bg-raised px-2 py-1.5 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:bg-raised/80 hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
      >
        + Add title clip
      </button>
      {textClips.length === 0 ? (
        <p className="px-1 py-4 text-center text-xs text-ink-secondary">
          No text clips yet. Add one, then edit its text, stroke, shadow and animation in the Inspector&apos;s Text section.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {textClips.map((clip) => (
            <li key={clip.id}>
              <button
                type="button"
                onClick={() => {
                  useProjectStore.getState().selectClip(clip.id);
                  usePlaybackStore.getState().seekTo(clip.timelineStartUs);
                }}
                title={`Select “${clip.name}” (${formatDurationLabel(clip.timelineDurationUs)})`}
                className="flex w-full items-center gap-2 rounded-control border border-hairline bg-raised px-2 py-1.5 text-left text-xs text-ink transition-colors duration-ui ease-out hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Type className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  {clip.text?.text ?? clip.name}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-ink-secondary">
                  {formatDurationLabel(clip.timelineDurationUs)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Effects tab (fix round 3): a CapCut-style starter set of effect
 * presets, always visible — the old tab showed nothing but "Select
 * a clip" until a clip was picked, which is why it looked empty.
 * Every tile is a real preset (see EFFECT_PRESETS in
 * src/creative/effects.ts): clicking applies it to the selected
 * clip as an undoable command, clicking the active tile removes
 * it again. The tiles stay visible with no clip selected, disabled
 * with a hint, so the tab is never a blank wall. Below the grid:
 * the clip's effect stack (remove per effect) and the animation
 * presets: CapCut-style clip animation (fix round 4, keyframes only
 * — see src/creative/animationPresets.ts), the Trending /
 * Reels-style presets + Speed Ramp (fix round 5, same engine),
 * plus the text-animation presets for text clips; other clips point
 * at the Inspector's Animation section for keyframe motion.
 */
function EffectsTab() {
  const selectedClip = useSelectedClipForPanel();
  const [animDurationSec, setAnimDurationSec] = useState(1);

  // Fix round 6: the animation preset on the selected clip, if any.
  // The Motion duration dropdown is disabled when the applied
  // preset is a whole-clip motion — a duration does nothing for
  // those; their Speed multiplier in the Inspector's Animation
  // section is the control. (findActiveAnimationPreset returns
  // the first match, so when an entrance preset and a whole-clip
  // preset are both on the clip, the entrance one wins and the
  // dropdown stays enabled for it — re-timing only ever touches
  // entrance/exit presets anyway.)
  const appliedAnimationInPanel =
    selectedClip === null
      ? null
      : findActiveAnimationPreset(selectedClip, [...ANIMATION_PRESETS, ...TRENDING_PRESETS]);
  const motionDisabled =
    appliedAnimationInPanel !== null && appliedAnimationInPanel.preset.span === "whole";
  const selectedTrackKind = useProjectStore((state) => {
    if (state.selectedClipId === null) return null;
    return findClipLocation(state.project, state.selectedClipId)?.track.kind ?? null;
  });
  const hasAdjust =
    selectedClip?.effects.some((e) => e.shaderId === ADJUST_SHADER_ID) ?? false;

  const applyPreset = (preset: EffectPreset) => {
    if (selectedClip === null) return;
    const store = useProjectStore.getState();
    const existing = selectedClip.effects.find((e) => e.shaderId === preset.shaderId);
    // Fix round 5: an applied preset carries its id + strength in
    // the params, so the tile stays active while its Strength
    // slider is tuned, and the slider can re-scale the preset's
    // base values. (Vignette's strength IS its intensity, so it
    // needs no separate strength field.)
    const params = {
      ...preset.params,
      presetId: preset.id,
      ...(preset.shaderId === ADJUST_SHADER_ID ? { strength: 100 } : {}),
    };
    if (existing !== undefined && isPresetActiveOnClip(preset, selectedClip)) {
      store.dispatch(removeEffectCommand(selectedClip.id, existing.id));
      return;
    }
    if (existing !== undefined) {
      store.dispatch(
        updateEffectCommand(selectedClip.id, existing.id, { ...params }),
      );
    } else {
      store.dispatch(
        addEffectCommand(selectedClip.id, {
          id: newId(
            preset.shaderId === VIGNETTE_SHADER_ID ? "fx-vignette" : "fx-adjust",
          ),
          shaderId: preset.shaderId,
          params: { ...params },
        }),
      );
    }
  };

  const addAdjustment = () => {
    if (selectedClip === null) return;
    useProjectStore.getState().dispatch(
      addEffectCommand(selectedClip.id, {
        id: newId("fx-adjust"),
        shaderId: ADJUST_SHADER_ID,
        params: { ...fullAdjustmentParams({ exposure: 0, contrast: 0, saturation: 0 }) },
      }),
    );
  };

  const setTextAnimation = (presetId: string) => {
    if (selectedClip === null) return;
    const text = selectedClip.text ?? { ...DEFAULT_TEXT_STYLE };
    useProjectStore.getState().dispatch(
      setClipPropertyCommand(selectedClip.id, {
        text: { ...text, animationPresetId: presetId },
      }),
    );
  };

  /**
   * Fix round 4: apply (or toggle off) a clip animation preset.
   * The preset resolves to real keyframes on the existing channels
   * and one undoable command writes them — the motion then shows
   * as editable keyframes in the Inspector Animation section.
   * Re-applying with a different duration replaces the keyframes
   * in the new span, so no stray keyframes are left behind.
   */
  const applyAnimationPreset = (preset: AnimationPreset) => {
    if (selectedClip === null) return;
    const resolved = resolveAnimationPresetKeyframes(
      preset,
      selectedClip.timelineDurationUs,
      animDurationSec,
    );
    if (resolved.length === 0) return;
    const properties = [...new Set(resolved.map((k) => k.property))];
    const spanStartUs = Math.min(...resolved.map((k) => k.timeUs));
    const spanEndUs = Math.max(...resolved.map((k) => k.timeUs));
    const store = useProjectStore.getState();
    // Fix round 6: the toggle check is speed-aware — a 2× Beat Zoom
    // is still the preset, so clicking its tile removes it instead
    // of re-applying the 1× keyframes over it.
    if (isAnimationPresetActiveAtAnySpeed(preset, selectedClip, animDurationSec)) {
      store.dispatch(
        replaceClipKeyframesCommand(
          selectedClip.id,
          `Remove ${preset.name} animation`,
          properties,
          spanStartUs,
          spanEndUs,
          [],
        ),
      );
    } else {
      store.dispatch(
        replaceClipKeyframesCommand(
          selectedClip.id,
          `Apply ${preset.name} animation`,
          properties,
          spanStartUs,
          spanEndUs,
          resolved,
        ),
      );
    }
  };

  /**
   * Fix round 5: changing the Motion duration re-times the
   * animation already on the clip (one undoable command), instead
   * of only setting the default for the next apply — the applied
   * preset's tile stays active at the new duration.
   */
  const changeAnimDuration = (nextSec: number) => {
    const prevSec = animDurationSec;
    setAnimDurationSec(nextSec);
    if (selectedClip === null || prevSec === nextSec) return;
    const retimed = retimeActiveAnimationPresets(
      selectedClip,
      [...ANIMATION_PRESETS, ...TRENDING_PRESETS],
      prevSec,
      nextSec,
    );
    if (retimed === null) return;
    useProjectStore.getState().dispatch(
      replaceClipKeyframesCommand(
        selectedClip.id,
        `Retiming animation (${prevSec}s → ${nextSec}s)`,
        retimed.properties,
        retimed.spanStartUs,
        retimed.spanEndUs,
        retimed.keyframes,
      ),
    );
  };

  /**
   * Fix round 5: Speed Ramp — not a keyframe preset. It writes a
   * speed curve (50% at the clip start, 200% at the end) through
   * the existing speed engine, so it is undoable and shows up in
   * the Inspector Speed section. Toggling it off restores 100%.
   */
  const applySpeedRamp = () => {
    if (selectedClip === null) return;
    const store = useProjectStore.getState();
    if (isSpeedRampActive(selectedClip)) {
      store.dispatch(
        setClipPropertyCommand(selectedClip.id, {
          speedCurve: [{ timeUs: 0, rate: 100 }],
        }),
      );
    } else {
      store.dispatch(
        setClipPropertyCommand(selectedClip.id, {
          speedCurve: speedRampPoints(selectedClip.timelineDurationUs),
        }),
      );
    }
  };

  const effectLabel = (effect: Clip["effects"][number]): string => {
    if (effect.shaderId === ADJUST_SHADER_ID) {
      const preset =
        selectedClip === null ? null : activePresetOnClip(selectedClip);
      return preset !== null && preset.shaderId === ADJUST_SHADER_ID
        ? `Effect — ${preset.name}`
        : "Adjustments";
    }
    if (effect.shaderId === LUT_SHADER_ID) {
      return `LUT — ${typeof effect.params.lutName === "string" ? effect.params.lutName : "cube"}`;
    }
    if (effect.shaderId === VIGNETTE_SHADER_ID) {
      const strength = effect.params.strength;
      return `Vignette${typeof strength === "number" ? ` — ${strength}%` : ""}`;
    }
    return effect.shaderId;
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <ul className="grid grid-cols-2 gap-1.5" aria-label="Effect presets">
        {EFFECT_PRESETS.map((preset) => {
          const active =
            selectedClip !== null && isPresetActiveOnClip(preset, selectedClip);
          return (
            <li key={preset.id}>
              <button
                type="button"
                data-testid={`effect-preset-${preset.id}`}
                disabled={selectedClip === null}
                aria-pressed={active}
                onClick={() => applyPreset(preset)}
                title={
                  selectedClip === null
                    ? "Select a clip on the timeline first"
                    : active
                      ? `Remove ${preset.name} from “${selectedClip.name}” — ${preset.description}`
                      : `Apply ${preset.name} to “${selectedClip.name}” — ${preset.description}`
                }
                className={`w-full rounded-control border px-2 py-1.5 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
                  active
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-hairline bg-raised text-ink hover:border-accent/50"
                }`}
              >
                <span className="block truncate text-xs font-medium">{preset.name}</span>
                <span className="block truncate text-[11px] text-ink-secondary">
                  {preset.description}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {selectedClip !== null && (
        <>
          <div className="flex items-center justify-between px-1 pb-1 pt-3">
            <span className="text-xs font-medium text-ink-secondary">
              On this clip ({selectedClip.effects.length})
            </span>
            <button
              type="button"
              onClick={addAdjustment}
              disabled={hasAdjust}
              title={hasAdjust ? "This clip already has an adjustment effect" : "Add exposure / contrast / saturation (sliders are in the Inspector's Color section)"}
              className={PANEL_BTN}
            >
              + Adjustment
            </button>
          </div>
          {selectedClip.effects.length === 0 ? (
            <p className="px-1 py-1 text-xs leading-relaxed text-ink-disabled">
              No effects on this clip yet — tap a preset above, or add an
              adjustment and tune it in the Inspector&apos;s Color section.
            </p>
          ) : (
            <ul className="space-y-1">
              {selectedClip.effects.map((effect) => (
                <li
                  key={effect.id}
                  className="flex items-center justify-between rounded-control border border-hairline bg-raised px-2 py-1.5"
                >
                  <span className="min-w-0 truncate text-xs text-ink">
                    {effectLabel(effect)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .dispatch(removeEffectCommand(selectedClip.id, effect.id))
                    }
                    aria-label={`Remove ${effect.shaderId} effect`}
                    title="Remove effect"
                    className="shrink-0 rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
            Animation
          </p>
          <label className="flex items-center gap-1.5 px-1 pb-2">
            <span className="text-xs text-ink-secondary">Motion</span>
            <select
              value={animDurationSec}
              disabled={motionDisabled}
              onChange={(event) => changeAnimDuration(Number(event.target.value))}
              aria-label="Animation duration"
              title={
                motionDisabled
                  ? "Whole-clip motions don't use a duration — change their speed with the Speed multiplier in the Inspector's Animation section."
                  : "How long entrance and exit animations run. Changing it re-times the animation already on the clip. Whole-clip motions (Pulse, Float, Shake, Beat Zoom, …) loop over the full clip instead — their speed is the multiplier in the Inspector's Animation section."
              }
              className="h-7 rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
            >
              <option value={0.5}>0.5 s</option>
              <option value={1}>1 s</option>
              <option value={2}>2 s</option>
            </select>
          </label>
          <ul className="grid grid-cols-2 gap-1.5" aria-label="Clip animation presets">
            {ANIMATION_PRESETS.map((preset) => {
              const active =
                selectedClip !== null &&
                isAnimationPresetActiveAtAnySpeed(preset, selectedClip, animDurationSec);
              const wholeClip = preset.span === "whole";
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    data-testid={`animation-preset-${preset.id}`}
                    aria-pressed={active}
                    onClick={() => applyAnimationPreset(preset)}
                    title={
                      active
                        ? `Remove ${preset.name} from “${selectedClip.name}” — ${preset.description}`
                        : `Apply ${preset.name} to “${selectedClip.name}” — ${preset.description}${wholeClip ? " Runs over the whole clip." : ""}`
                    }
                    className={`w-full rounded-control border px-2 py-1.5 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                      active
                        ? "border-accent bg-accent/15 text-ink"
                        : "border-hairline bg-raised text-ink hover:border-accent/50"
                    }`}
                  >
                    <span className="block truncate text-xs font-medium">{preset.name}</span>
                    <span className="block truncate text-[11px] text-ink-secondary">
                      {preset.description}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {/* Fix round 5: TikTok / Douyin / Reels-style presets —
              same keyframe engine as the CapCut set above, plus the
              Speed Ramp tile (writes the clip's speed curve). */}
          <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
            Trending
          </p>
          <ul className="grid grid-cols-2 gap-1.5" aria-label="Trending animation presets">
            {TRENDING_PRESETS.map((preset) => {
              const active =
                selectedClip !== null &&
                isAnimationPresetActiveAtAnySpeed(preset, selectedClip, animDurationSec);
              const wholeClip = preset.span === "whole";
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    data-testid={`trending-preset-${preset.id}`}
                    aria-pressed={active}
                    onClick={() => applyAnimationPreset(preset)}
                    title={
                      active
                        ? `Remove ${preset.name} from “${selectedClip.name}” — ${preset.description}`
                        : `Apply ${preset.name} to “${selectedClip.name}” — ${preset.description}${wholeClip ? " Runs over the whole clip." : ""}`
                    }
                    className={`w-full rounded-control border px-2 py-1.5 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                      active
                        ? "border-accent bg-accent/15 text-ink"
                        : "border-hairline bg-raised text-ink hover:border-accent/50"
                    }`}
                  >
                    <span className="block truncate text-xs font-medium">{preset.name}</span>
                    <span className="block truncate text-[11px] text-ink-secondary">
                      {preset.description}
                    </span>
                  </button>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                data-testid={`trending-preset-${SPEED_RAMP_PRESET_ID}`}
                aria-pressed={selectedClip !== null && isSpeedRampActive(selectedClip)}
                onClick={applySpeedRamp}
                title={
                  selectedClip !== null && isSpeedRampActive(selectedClip)
                    ? `Remove Speed Ramp from “${selectedClip.name}” — back to 100% speed`
                    : `Apply Speed Ramp to “${selectedClip.name}” — slow start (50%), fast finish (200%). Writes speed points; tune them in the Inspector's Speed section.`
                }
                className={`w-full rounded-control border px-2 py-1.5 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  selectedClip !== null && isSpeedRampActive(selectedClip)
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-hairline bg-raised text-ink hover:border-accent/50"
                }`}
              >
                <span className="block truncate text-xs font-medium">Speed Ramp</span>
                <span className="block truncate text-[11px] text-ink-secondary">
                  Slow start, fast finish.
                </span>
              </button>
            </li>
          </ul>
          {selectedTrackKind === "Text" ? (
            <>
              <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
                Text entrance
              </p>
              <div className="flex flex-wrap gap-1.5 px-1" role="group" aria-label="Text animation presets">
              {TEXT_ANIMATION_PRESETS.map((preset) => {
                const active =
                  (selectedClip.text?.animationPresetId ?? "none") === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`text-animation-${preset.id}`}
                    aria-pressed={active}
                    onClick={() => setTextAnimation(preset.id)}
                    title={`Text entrance: ${preset.label}`}
                    className={`rounded-control border px-2 py-1 text-xs transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                      active
                        ? "border-accent bg-accent/15 text-ink"
                        : "border-hairline bg-raised text-ink-secondary hover:border-accent/50 hover:text-ink"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              </div>
            </>
          ) : (
            <p className="px-1 text-[11px] text-ink-disabled">
              Keyframe motion lives in the Inspector&apos;s Animation section.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Transitions tab: the registry + the project's transitions. */
function TransitionsTab() {
  const project = useProjectStore((s) => s.project);
  const selectedClip = useSelectedClipForPanel();
  const [durationSec, setDurationSec] = useState(1);
  const transitions = projectTransitions(project);

  // The clip right after the selected one on the same track.
  const nextClip: Clip | null = (() => {
    if (selectedClip === null) return null;
    const location = findClipLocation(project, selectedClip.id);
    if (location === null) return null;
    const siblings = [...location.track.clips].sort(
      (a, b) => a.timelineStartUs - b.timelineStartUs,
    );
    const index = siblings.findIndex((c) => c.id === selectedClip.id);
    return siblings[index + 1] ?? null;
  })();

  const addTransition = (shaderId: string) => {
    if (selectedClip === null || nextClip === null) return;
    useProjectStore.getState().dispatch(
      addTransitionCommand({
        id: newId("tr"),
        leftClipId: selectedClip.id,
        rightClipId: nextClip.id,
        durationUs: secondsToUs(durationSec),
        shaderId,
        params: {},
      }),
    );
  };

  const clipName = (clipId: string): string => {
    const found = findClipLocation(project, clipId);
    return found?.clip.name ?? clipId;
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <label className="flex items-center gap-1.5 px-1 pb-2">
        <span className="text-xs text-ink-secondary">Duration</span>
        <select
          value={durationSec}
          onChange={(event) => setDurationSec(Number(event.target.value))}
          aria-label="Transition duration"
          className="h-7 rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <option value={0.5}>0.5 s</option>
          <option value={1}>1 s</option>
          <option value={2}>2 s</option>
        </select>
        <span className="text-[11px] text-ink-disabled">
          {selectedClip === null
            ? "Select a clip first."
            : nextClip === null
              ? `“${selectedClip.name}” has no next clip on its track.`
              : `After “${selectedClip.name}” → “${nextClip.name}”.`}
        </span>
      </label>
      <ul className="space-y-1">
        {TRANSITION_TYPES.map((type) => (
          <li
            key={type.id}
            className="rounded-control border border-hairline bg-raised px-2 py-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-xs font-medium text-ink">
                {type.label}
                <span
                  className="block truncate text-[11px] font-normal text-ink-secondary"
                  title={type.description}
                >
                  {type.description}
                </span>
              </span>
              <button
                type="button"
                data-testid={`transition-add-${type.id}`}
                onClick={() => addTransition(type.id)}
                disabled={!type.implemented || selectedClip === null || nextClip === null}
                title={
                  !type.implemented
                    ? type.disabledReason
                    : selectedClip === null
                      ? "Select a clip on the timeline first"
                      : nextClip === null
                        ? "The selected clip has no next clip on its track"
                        : `Add a ${type.label} transition after “${selectedClip.name}”`
                }
                className={PANEL_BTN}
              >
                Add
              </button>
            </div>
            {!type.implemented && type.disabledReason !== undefined && (
              <p className="pt-1 text-[11px] leading-relaxed text-ink-disabled">
                Disabled — {type.disabledReason}
              </p>
            )}
          </li>
        ))}
      </ul>
      {transitions.length > 0 && (
        <>
          <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
            On the timeline ({transitions.length})
          </p>
          <ul className="space-y-1">
            {transitions.map((transition) => {
              const type = TRANSITION_TYPES.find((t) => t.id === transition.shaderId);
              return (
                <li
                  key={transition.id}
                  className="flex items-center justify-between gap-2 rounded-control border border-hairline bg-raised px-2 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() =>
                      useCreativeUiStore.getState().selectTransition(transition.id)
                    }
                    title={`Select ${type?.label ?? transition.shaderId} transition`}
                    className="min-w-0 flex-1 truncate text-left text-xs text-ink hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {type?.label ?? transition.shaderId} ·{" "}
                    {(transition.durationUs / 1_000_000).toFixed(1)}s
                    <span className="block truncate text-[11px] text-ink-secondary">
                      {clipName(transition.leftClipId)} → {clipName(transition.rightClipId)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .dispatch(removeTransitionCommand(transition.id))
                    }
                    aria-label="Remove transition"
                    title="Remove transition"
                    className="shrink-0 rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** Filters/LUTs tab: built-in looks plus imported .cube files. */
function FiltersTab() {
  const project = useProjectStore((s) => s.project);
  const selectedClip = useSelectedClipForPanel();
  const [lutError, setLutError] = useState<string | null>(null);
  const [lutInfo, setLutInfo] = useState<string | null>(null);
  const [loadingLutId, setLoadingLutId] = useState<string | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);

  const projectLuts = useMemo(() => {
    const luts: Array<{
      clipId: string;
      name: string;
      size: number;
      cubeText: string;
    }> = [];
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        for (const effect of clip.effects) {
          if (effect.shaderId !== LUT_SHADER_ID) continue;
          // Built-ins already have their own library list below;
          // this section is for custom LUTs brought into the project.
          if (typeof effect.params.builtInLutId === "string") continue;
          const cubeText = effect.params.cubeText;
          if (typeof cubeText !== "string") continue;
          luts.push({
            clipId: clip.id,
            name:
              typeof effect.params.lutName === "string"
                ? effect.params.lutName
                : "LUT",
            size:
              typeof effect.params.lutSize === "number" ? effect.params.lutSize : 0,
            cubeText,
          });
        }
      }
    }
    return luts;
  }, [project]);

  const selectedLutEffect =
    selectedClip === null ? null : lutEffectOf(selectedClip);
  const activeBuiltInLutId =
    typeof selectedLutEffect?.params.builtInLutId === "string"
      ? selectedLutEffect.params.builtInLutId
      : null;

  const applyLutToSelected = (
    name: string,
    size: number,
    cubeText: string,
    builtInLutId?: string,
  ) => {
    if (selectedClip === null) return;
    const store = useProjectStore.getState();
    const existing = lutEffectOf(selectedClip);
    const intensity = existing?.params.intensity;
    const params = {
      lutName: name,
      lutSize: size,
      cubeText,
      ...(builtInLutId === undefined ? {} : { builtInLutId }),
      ...(builtInLutId !== undefined && typeof intensity === "number"
        ? { intensity }
        : {}),
    };
    if (existing === null) {
      store.dispatch(
        addEffectCommand(selectedClip.id, {
          id: newId("fx-lut"),
          shaderId: LUT_SHADER_ID,
          params,
        }),
      );
    } else {
      store.dispatch(updateEffectCommand(selectedClip.id, existing.id, params));
    }
  };

  const toggleBuiltInLut = async (lut: DefaultLut) => {
    if (selectedClip === null || loadingLutId !== null) return;
    const store = useProjectStore.getState();
    const existing = lutEffectOf(selectedClip);
    if (existing !== null && activeBuiltInLutId === lut.id) {
      store.dispatch(removeEffectCommand(selectedClip.id, existing.id));
      setLutError(null);
      setLutInfo(`“${lut.name}” removed from “${selectedClip.name}”.`);
      return;
    }

    const clipId = selectedClip.id;
    const clipName = selectedClip.name;
    setLoadingLutId(lut.id);
    setLutError(null);
    setLutInfo(null);
    try {
      const cubeText = await lut.loadCubeText();
      // Parse before dispatching: a broken bundled file should be
      // reported here, never stored as a silently-skipped effect.
      const parsed = parseCube(cubeText);
      const currentClip = findClipLocation(
        useProjectStore.getState().project,
        clipId,
      )?.clip;
      if (currentClip === undefined) return;
      const currentEffect = lutEffectOf(currentClip);
      const intensity = currentEffect?.params.intensity;
      const params = {
        lutName: lut.name,
        lutSize: parsed.size,
        cubeText,
        builtInLutId: lut.id,
        ...(typeof intensity === "number" ? { intensity } : {}),
      };
      if (currentEffect === null) {
        store.dispatch(
          addEffectCommand(clipId, {
            id: newId("fx-lut"),
            shaderId: LUT_SHADER_ID,
            params,
          }),
        );
      } else {
        store.dispatch(updateEffectCommand(clipId, currentEffect.id, params));
      }
      setLutInfo(`“${lut.name}” · ${parsed.size}³ applied to “${clipName}”.`);
    } catch (error) {
      setLutError(
        error instanceof LutParseError
          ? error.message
          : `Could not load the built-in “${lut.name}” LUT`,
      );
    } finally {
      setLoadingLutId(null);
    }
  };

  const importLutFile = async (file: File) => {
    if (selectedClip === null) return;
    const text = await file.text();
    try {
      const parsed = parseCube(text);
      setLutError(null);
      setLutInfo(
        `“${parsed.title ?? file.name.replace(/\.cube$/i, "")}” · ${parsed.size}³ applied to “${selectedClip.name}”.`,
      );
      applyLutToSelected(
        parsed.title ?? file.name.replace(/\.cube$/i, ""),
        parsed.size,
        text,
      );
    } catch (error) {
      setLutInfo(null);
      setLutError(
        error instanceof LutParseError
          ? error.message
          : `Could not parse ${file.name} as a .cube LUT`,
      );
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <button
        type="button"
        onClick={() => lutInputRef.current?.click()}
        disabled={selectedClip === null}
        title={
          selectedClip === null
            ? "Select a clip on the timeline first"
            : "Import a .cube LUT file and apply it to the selected clip — LUTs are stored in the project file (3D LUTs up to 33³ supported)"
        }
        className="w-full rounded-control border border-hairline bg-raised px-2 py-1.5 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:bg-raised/80 hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
      >
        Import .cube LUT…
      </button>
      <input
        ref={lutInputRef}
        type="file"
        accept=".cube"
        aria-label="Import a .cube LUT file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void importLutFile(file);
        }}
      />
      {lutError !== null && (
        <p role="alert" className="px-1 pt-2 text-[11px] leading-relaxed text-danger">
          {lutError}
        </p>
      )}
      {lutInfo !== null && (
        <p className="px-1 pt-2 text-[11px] leading-relaxed text-success">{lutInfo}</p>
      )}
      {selectedClip === null && (
        <p className="px-1 py-2 text-xs leading-relaxed text-ink-disabled">
          Select a clip on the timeline to apply a built-in or imported LUT.
        </p>
      )}

      <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
        Built-in LUTs
      </p>
      <ul className="space-y-1" aria-label="Built-in LUTs">
        {DEFAULT_LUTS.map((lut) => {
          const active = activeBuiltInLutId === lut.id;
          const loading = loadingLutId === lut.id;
          return (
            <li key={lut.id}>
              <button
                type="button"
                data-testid={`default-lut-${lut.id}`}
                disabled={selectedClip === null || loadingLutId !== null}
                aria-pressed={active}
                aria-busy={loading}
                onClick={() => void toggleBuiltInLut(lut)}
                title={
                  selectedClip === null
                    ? "Select a clip on the timeline first"
                    : active
                      ? `Remove “${lut.name}” from “${selectedClip.name}” — ${lut.description}`
                      : `Apply “${lut.name}” to “${selectedClip.name}” — ${lut.description}`
                }
                className={`flex w-full items-center justify-between gap-2 rounded-control border px-2 py-1.5 text-left transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
                  active
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-hairline bg-raised text-ink hover:border-accent/50"
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">
                    {lut.name}
                    <span className="font-normal text-ink-secondary">
                      {" "}
                      · {lut.size}³
                    </span>
                  </span>
                  <span className="block truncate text-[11px] text-ink-secondary">
                    {lut.description}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] font-medium text-ink-secondary">
                  {loading ? "Loading…" : active ? "Applied" : "Apply"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {projectLuts.length > 0 && (
        <>
          <p className="px-1 pb-1 pt-3 text-xs font-medium text-ink-secondary">
            LUTs in this project
          </p>
          <ul className="space-y-1">
            {projectLuts.map((lut) => (
              <li
                key={`${lut.clipId}:${lut.name}`}
                className="flex items-center justify-between gap-2 rounded-control border border-hairline bg-raised px-2 py-1.5"
              >
                <span className="min-w-0 truncate text-xs text-ink">
                  {lut.name}
                  {lut.size > 0 && (
                    <span className="text-ink-secondary"> · {lut.size}³</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => applyLutToSelected(lut.name, lut.size, lut.cubeText)}
                  disabled={selectedClip === null}
                  title={
                    selectedClip === null
                      ? "Select a clip first"
                      : `Apply “${lut.name}” to “${selectedClip.name}”`
                  }
                  className={PANEL_BTN}
                >
                  Apply
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

interface ProjectPanelProps {
  activeTab: ProjectTab;
  onTabChange: (tab: ProjectTab) => void;
  collapsed: boolean;
  maximized: boolean;
  onToggleCollapse: () => void;
  onToggleMaximize: () => void;
  /** Step 6: called with picked or dropped files to import. */
  onImportFiles: (files: File[]) => void;
  /** Step 6: called when the Import button is clicked (opens the picker). */
  onImportClick: () => void;
  /** Step 6: called when the user asks to relink an offline asset. */
  onRelinkRequest: (assetId: string) => void;
}

export default function ProjectPanel({
  activeTab,
  onTabChange,
  collapsed,
  maximized,
  onToggleCollapse,
  onToggleMaximize,
  onImportFiles,
  onImportClick,
  onRelinkRequest,
}: ProjectPanelProps) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const tabRowRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef(new Map<ProjectTab, HTMLButtonElement>());

  // Hover-wheel tab scrolling (fix round 2): the tab strip overflows
  // at narrow widths and shows NO scrollbar, so a cut-off tab (e.g.
  // Effects) is reached by scrolling the mouse wheel while the
  // pointer hovers the row — a vertical wheel delta scrolls the row
  // left/right. Native horizontal wheel / trackpad deltas are left
  // alone (the browser scrolls the row itself). The listener is
  // attached by a callback ref (not a mount-only effect) so it
  // survives the row being remounted when the panel collapses and
  // expands again, and non-passive so the vertical delta can be
  // preventDefaulted.
  const attachTabWheel = useCallback((el: HTMLDivElement | null) => {
    const prev = tabRowRef.current;
    if (prev !== null) prev.removeEventListener("wheel", onTabRowWheel);
    tabRowRef.current = el;
    if (el !== null) el.addEventListener("wheel", onTabRowWheel, { passive: false });
  }, []);

  // The active tab always scrolls into view (nearest edge) when it
  // changes — e.g. a workspace switch to the Effects tab brings it
  // into the visible strip without the user hunting for it. The
  // typeof guard is for non-browser runtimes (jsdom has no
  // scrollIntoView); real browsers always have it.
  useEffect(() => {
    const el = tabButtonRefs.current.get(activeTab);
    if (el !== undefined && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "auto", inline: "nearest", block: "nearest" });
    }
  }, [activeTab]);

  // Step 7: re-render when thumbnails/peaks/proxies arrive in the
  // media cache, so thumbs appear progressively as they generate.
  const mediaVersion = useMediaCacheVersion();
  // Step 7: indexing jobs (progress + cancel) for the panel items.
  const jobs = useMediaJobs();
  const runningJobFor = (assetId: string): MediaJob | undefined =>
    jobs.find((job) => job.assetId === assetId && job.status === "running");

  // Real assets from the project store (Step 6): imported files first,
  // then the 6 seed items, which stay clearly labelled "Sample".
  const assets = useProjectStore((state) => state.project.assets);
  const displayAssets = useMemo(() => {
    const imported = assets.filter((a) => a.isSample !== true);
    const samples = assets.filter((a) => a.isSample === true);
    return [...imported, ...samples];
  }, [assets]);
  const filteredMedia = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return displayAssets;
    return displayAssets.filter((item) => item.sourcePath.toLowerCase().includes(needle));
    // The rendered thumbs/peaks come from the media cache, so the
    // list re-renders when the cache version bumps (Step 7).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, displayAssets, mediaVersion]);

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) onImportFiles(files);
  };

  if (collapsed) {
    return (
      <div className="flex h-full w-full flex-col items-center gap-1 border-r border-hairline bg-panel pt-2">
        <button
          type="button"
          aria-label="Expand Project panel"
          title="Expand Project panel"
          onClick={onToggleCollapse}
          className="rounded-control p-2 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Folder className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="text-[10px] font-medium uppercase tracking-wide text-ink-disabled [writing-mode:vertical-rl]">
          Project
        </span>
      </div>
    );
  }

  const emptyState =
    activeTab === "Audio" || activeTab === "Stickers" ? EMPTY_STATES[activeTab] : null;

  const renderBadges = (item: Asset): ReactElement => {
    const offline = isAssetOffline(item);
    return (
      <span className="flex flex-wrap items-center gap-1">
        {item.isSample === true && (
          <span className="rounded bg-panel px-1 py-px text-[10px] font-medium text-ink-secondary">
            Sample
          </span>
        )}
        {hasProxy(item.id) && (
          <span
            className="rounded bg-accent/15 px-1 py-px text-[10px] font-medium text-accent"
            title="720p preview proxy — a downscaled still, not a re-encoded video"
          >
            Proxy
          </span>
        )}
        {offline && (
          <span className="flex items-center gap-0.5 rounded bg-warning/15 px-1 py-px text-[10px] font-medium text-warning">
            <FileWarning className="h-3 w-3" aria-hidden="true" />
            Offline
          </span>
        )}
      </span>
    );
  };

  /** Indexing progress row (Step 7) shown under an item while it indexes. */
  const renderIndexing = (item: Asset): ReactElement | null => {
    const job = runningJobFor(item.id);
    if (job === undefined) return null;
    return (
      <span className="mt-0.5 flex items-center gap-1 px-0.5 text-[10px] text-ink-secondary">
        <span className="min-w-0 flex-1 truncate">
          Indexing… {Math.round(job.progress * 100)}%
        </span>
        <button
          type="button"
          aria-label={`Cancel indexing ${item.sourcePath}`}
          title="Cancel indexing"
          onClick={() => cancelMediaJob(job.id)}
          className="shrink-0 rounded p-0.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </span>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <PanelHeader
        panel={"project" as PanelId}
        title="Project"
        collapsed={collapsed}
        maximized={maximized}
        onToggleCollapse={onToggleCollapse}
        onToggleMaximize={onToggleMaximize}
      />

      <div
        ref={attachTabWheel}
        data-testid="project-tab-row"
        className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-hairline px-1 py-1"
        role="tablist"
        aria-label="Project panel tabs"
      >
        {PROJECT_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab];
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${tab} tab`}
              title={`${tab} tab — ${TAB_DESCRIPTIONS[tab]} Scroll the tab row with the mouse wheel when it overflows.`}
              ref={(el) => {
                if (el === null) tabButtonRefs.current.delete(tab);
                else tabButtonRefs.current.set(tab, el);
              }}
              onClick={() => onTabChange(tab)}
              className={`flex shrink-0 items-center gap-1 rounded-control px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                active ? "bg-accent/15 text-accent" : "text-ink-secondary hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {tab}
            </button>
          );
        })}
      </div>

      {activeTab === "Media" ? (
        <>
          <div className="flex shrink-0 items-center gap-1 border-b border-hairline px-2 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control border border-hairline bg-raised px-2 py-1">
              <Search className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search media…"
                aria-label="Search media"
                className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-disabled focus:outline-none"
              />
            </div>
            <button
              type="button"
              aria-label="Import media"
              title="Import media (Ctrl+I)"
              onClick={onImportClick}
              className="shrink-0 rounded-control border border-hairline bg-raised p-1.5 text-ink-secondary transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <div className="flex shrink-0 items-center rounded-control border border-hairline bg-raised p-0.5" role="group" aria-label="Media view">
              <button
                type="button"
                aria-pressed={view === "grid"}
                aria-label="Grid view"
                title="Grid view"
                onClick={() => setView("grid")}
                className={`rounded-[4px] p-1 transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  view === "grid" ? "bg-accent/15 text-accent" : "text-ink-secondary hover:text-ink"
                }`}
              >
                <Grid2x2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={view === "list"}
                aria-label="List view"
                title="List view"
                onClick={() => setView("list")}
                className={`rounded-[4px] p-1 transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  view === "list" ? "bg-accent/15 text-accent" : "text-ink-secondary hover:text-ink"
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            data-testid="media-dropzone"
            title="Import your own media with Ctrl+I or by dropping files here. Imported files are cached in this browser (IndexedDB) and stay available after a reload; a saved .k3y keeps the metadata, not the file. Drag an item onto the timeline to add it as a clip (undoable with Ctrl+Z). 4K/HEVC clips get a 720p preview proxy (a downscaled still, not a re-encoded video). If a file ever shows Offline, Relink it."
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            className={`min-h-0 flex-1 overflow-y-auto p-2 ${
              dragOver ? "bg-accent/10 outline-2 outline-accent" : ""
            }`}
          >
            {filteredMedia.length === 0 ? (
              <p className="px-1 py-4 text-center text-xs text-ink-secondary">
                {query.trim() === ""
                  ? "No media yet — drop files here or press Ctrl+I."
                  : `No media matches “${query}”.`}
              </p>
            ) : view === "grid" ? (
              <ul className="grid grid-cols-2 gap-2" aria-label="Media items" data-testid="media-list">
                {filteredMedia.map((item) => {
                  const Icon = TYPE_ICON[item.mediaType];
                  const offline = isAssetOffline(item);
                  // Step 7: real thumb — the 720p preview proxy for
                  // 4K/HEVC assets, else the first filmstrip frame.
                  const thumbSrc = getProxyUrl(item.id) ?? getThumbnailUrl(item.id);
                  const audioPeaks =
                    item.mediaType === "audio" ? getPeaks(item.id) : undefined;
                  const job = runningJobFor(item.id);
                  return (
                    <li key={item.id}>
                      <div
                        className={`rounded-control border p-1 transition-colors duration-ui ease-out ${
                          selectedId === item.id
                            ? "border-accent bg-raised"
                            : "border-hairline bg-raised/50 hover:border-ink-disabled"
                        }`}
                      >
                        <button
                          type="button"
                          data-testid="media-item"
                          data-asset-id={item.id}
                          data-asset-name={item.sourcePath}
                          aria-pressed={selectedId === item.id}
                          title={`${item.sourcePath} — drag onto the timeline to add as a clip`}
                          draggable
                          onDragStart={(event) => startAssetDrag(event, item)}
                          onClick={() => setSelectedId(item.id)}
                          className="block w-full rounded-[4px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <span
                            className="relative block aspect-video w-full overflow-hidden rounded-[4px]"
                            style={{ background: TYPE_GRADIENT[item.mediaType] }}
                          >
                            {thumbSrc !== undefined ? (
                              <img
                                src={thumbSrc}
                                alt=""
                                draggable={false}
                                className="absolute inset-0 h-full w-full object-cover"
                              />
                            ) : (
                              <Icon
                                className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 text-white/80"
                                aria-hidden="true"
                              />
                            )}
                            {audioPeaks !== undefined && (
                              <MiniWaveform
                                peaks={audioPeaks}
                                className="absolute inset-x-1 bottom-1 h-7 w-[calc(100%-8px)]"
                              />
                            )}
                            {job !== undefined && (
                              <span
                                className="absolute inset-x-0 bottom-0 h-1 bg-black/50"
                                aria-hidden="true"
                              >
                                <span
                                  className="block h-full bg-accent"
                                  style={{ width: `${Math.round(job.progress * 100)}%` }}
                                />
                              </span>
                            )}
                            <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[10px] text-white">
                              {formatDurationLabel(item.durationUs)}
                            </span>
                            {item.width !== null && item.height !== null && (
                              <span className="absolute left-1 top-1 rounded bg-black/70 px-1 font-mono text-[10px] text-white">
                                {item.width}×{item.height}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block truncate px-0.5 text-xs text-ink" title={item.sourcePath}>
                            {item.sourcePath}
                          </span>
                        </button>
                        <span className="mt-0.5 flex items-center justify-between gap-1 px-0.5">
                          {renderBadges(item)}
                          {offline && (
                            <button
                              type="button"
                              aria-label={`Relink ${item.sourcePath}`}
                              title={`Relink ${item.sourcePath}`}
                              onClick={() => onRelinkRequest(item.id)}
                              className="flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium text-accent hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <Link2 className="h-3 w-3" aria-hidden="true" />
                              Relink
                            </button>
                          )}
                        </span>
                        {renderIndexing(item)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="space-y-1" aria-label="Media items" data-testid="media-list">
                {filteredMedia.map((item) => {
                  const offline = isAssetOffline(item);
                  const meta = formatAssetMeta(item);
                  const Icon = TYPE_ICON[item.mediaType];
                  const thumbSrc = getProxyUrl(item.id) ?? getThumbnailUrl(item.id);
                  const audioPeaks =
                    item.mediaType === "audio" ? getPeaks(item.id) : undefined;
                  const job = runningJobFor(item.id);
                  return (
                    <li key={item.id}>
                      <div
                        className={`flex w-full items-center gap-2 rounded-control border px-2 py-1.5 transition-colors duration-ui ease-out ${
                          selectedId === item.id
                            ? "border-accent bg-raised"
                            : "border-hairline bg-raised/50 hover:border-ink-disabled"
                        }`}
                      >
                        <button
                          type="button"
                          data-testid="media-item"
                          data-asset-id={item.id}
                          data-asset-name={item.sourcePath}
                          aria-pressed={selectedId === item.id}
                          title={`${item.sourcePath} — drag onto the timeline to add as a clip`}
                          draggable
                          onDragStart={(event) => startAssetDrag(event, item)}
                          onClick={() => setSelectedId(item.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 rounded-[4px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <span
                            className="relative flex h-8 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[4px]"
                            style={{ background: TYPE_GRADIENT[item.mediaType] }}
                            aria-hidden="true"
                          >
                            {thumbSrc !== undefined ? (
                              <img
                                src={thumbSrc}
                                alt=""
                                draggable={false}
                                className="absolute inset-0 h-full w-full object-cover"
                              />
                            ) : (
                              <Icon className="h-4 w-4 text-white/80" aria-hidden="true" />
                            )}
                            {audioPeaks !== undefined && (
                              <MiniWaveform
                                peaks={audioPeaks}
                                className="absolute inset-x-0.5 bottom-0.5 h-4 w-[calc(100%-4px)]"
                              />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs text-ink" title={item.sourcePath}>
                              {item.sourcePath}
                            </span>
                            <span className="block truncate text-[11px] text-ink-secondary">
                              {meta === "" ? item.mediaType : meta}
                              {job !== undefined && ` · Indexing ${Math.round(job.progress * 100)}%`}
                            </span>
                          </span>
                        </button>
                        {renderBadges(item)}
                        {job !== undefined && (
                          <button
                            type="button"
                            aria-label={`Cancel indexing ${item.sourcePath}`}
                            title="Cancel indexing"
                            onClick={() => cancelMediaJob(job.id)}
                            className="shrink-0 rounded p-0.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                        {offline && (
                          <button
                            type="button"
                            aria-label={`Relink ${item.sourcePath}`}
                            title={`Relink ${item.sourcePath}`}
                            onClick={() => onRelinkRequest(item.id)}
                            className="flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[11px] font-medium text-accent hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <Link2 className="h-3 w-3" aria-hidden="true" />
                            Relink
                          </button>
                        )}
                        <span className="shrink-0 font-mono text-[11px] text-ink-secondary">
                          {formatDurationLabel(item.durationUs)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : activeTab === "Text" ? (
        <TextTab />
      ) : activeTab === "Effects" ? (
        <EffectsTab />
      ) : activeTab === "Transitions" ? (
        <TransitionsTab />
      ) : activeTab === "Filters/LUTs" ? (
        <FiltersTab />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
          {activeTab === "Audio" ? (
            <AudioLines className="h-8 w-8 text-ink-disabled" aria-hidden="true" />
          ) : (
            <Sticker className="h-8 w-8 text-ink-disabled" aria-hidden="true" />
          )}
          <p className="text-xs leading-relaxed text-ink-secondary">
            {emptyState?.message}
          </p>
          <p className="text-[11px] text-ink-disabled">
            Available in Step {emptyState?.step}
          </p>
        </div>
      )}
    </div>
  );
}
