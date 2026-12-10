import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Diamond,
  SlidersHorizontal,
} from "lucide-react";
import PanelHeader from "./PanelHeader";
import type { PanelId } from "./PanelHeader";
import type { WorkspaceId } from "../layout";
import { WORKSPACE_INSPECTOR_SECTIONS } from "../layout";
import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  addEffectCommand,
  findClipLocation,
  removeEffectCommand,
  removeKeyframeCommand,
  replaceClipKeyframesCommand,
  setClipPropertyCommand,
  setKeyframeCommand,
  updateEffectCommand,
  useProjectStore,
} from "../project";
import type { BlendMode, TextStyle, Transform } from "../project";
import { usePlaybackStore } from "../playback/store";
import {
  ANIMATABLE_PROPERTIES,
  resolveClipProperties,
} from "../creative/keyframes";
import {
  ANIMATION_PRESETS,
  WHOLE_CLIP_SPEED_MULTIPLIERS,
  findActiveAnimationPreset,
  resolveAnimationPresetKeyframes,
  resolveWholeClipPresetKeyframes,
  retimeActiveAnimationPresets,
  retimeWholeClipPreset,
  wholeClipPresetKind,
} from "../creative/animationPresets";
import type { KeyframeCurve } from "../project/types";
import {
  TRENDING_PRESETS,
  isSpeedRampActive,
} from "../creative/trendingPresets";
import {
  effectParamsWithStrength,
  effectStrengthOf,
} from "../creative/effectStrength";
import {
  ADJUST_SHADER_ID,
  DEFAULT_ADJUSTMENT,
  LUT_SHADER_ID,
  activePresetOnClip,
  adjustmentOf,
  lutEffectOf,
  lutIntensityOfEffect,
} from "../creative/effects";
import SliderRow from "./SliderRow";
import { LutParseError, parseCube } from "../creative/lut";
import { TEXT_ANIMATION_PRESETS } from "../creative/textPresets";
import { useCreativeUiStore } from "../creative/ui";
import { formatTimecode } from "../timeline/time";

/** New id for effects / keyframe-related records (same pattern as Timeline's newClipId). */
function newId(prefix: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9)}`;
}

const CURVE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "Linear", label: "Linear" },
  { id: "EaseIn", label: "EaseIn" },
  { id: "EaseOut", label: "EaseOut" },
  { id: "CubicBezier", label: "CubicBezier" },
];

const DEFAULT_BEZIER = {
  type: "CubicBezier" as const,
  x1: 0.25,
  y1: 0.1,
  x2: 0.25,
  y2: 1,
};

export interface TransformState {
  posX: number;
  posY: number;
  scale: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  opacity: number;
  blend: string;
}

const BLEND_MODES = [
  "Normal",
  "Multiply",
  "Screen",
  "Overlay",
  "Darken",
  "Lighten",
];

/** Inspector sections expanded per workspace (see src/layout.ts). */
const WORKSPACE_PRIMARY_SECTION: Record<WorkspaceId, string> = {
  edit: "Video",
  color: "Color",
  audio: "Audio",
  captions: "Text",
  effects: "Animation",
};

interface ScrubFieldProps {
  label: string;
  value: number;
  defaultValue: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
  disabledTitle?: string;
}

/**
 * Number field with drag-scrub on the label (drag horizontally to change),
 * type-in, and double-click on the label to reset (spec §3).
 */
function ScrubField({
  label,
  value,
  defaultValue,
  onChange,
  min,
  max,
  step = 1,
  suffix = "",
  disabled = false,
  disabledTitle,
}: ScrubFieldProps) {
  const dragRef = useRef<{ startX: number; startValue: number } | null>(null);

  const clamp = (next: number): number => {
    let clamped = next;
    if (min !== undefined) clamped = Math.max(min, clamped);
    if (max !== undefined) clamped = Math.min(max, clamped);
    return clamped;
  };

  const onLabelPointerDown = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled) return;
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startValue: value };
    const onMove = (moveEvent: PointerEvent) => {
      if (dragRef.current === null) return;
      const delta = moveEvent.clientX - dragRef.current.startX;
      onChange(clamp(dragRef.current.startValue + delta * step));
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <label className="flex min-w-0 items-center gap-1.5">
      <span
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} — drag to scrub, double-click to reset to ${defaultValue}${suffix}`}
        title={
          disabled
            ? disabledTitle
            : `${label}: drag to scrub, double-click to reset (${defaultValue}${suffix})`
        }
        onPointerDown={onLabelPointerDown}
        onDoubleClick={() => {
          if (!disabled) onChange(defaultValue);
        }}
        onKeyDown={(event) => {
          if (!disabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onChange(defaultValue);
          }
        }}
        className={`w-14 shrink-0 cursor-ew-resize truncate text-xs select-none ${
          disabled ? "text-ink-disabled" : "text-ink-secondary hover:text-ink"
        }`}
      >
        {label}
      </span>
      <input
        type="number"
        value={value}
        disabled={disabled}
        aria-label={label}
        title={disabled ? disabledTitle : label}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          if (Number.isFinite(parsed)) onChange(clamp(parsed));
        }}
        className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-raised px-2 font-mono text-xs text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:text-ink-disabled"
      />
      {suffix !== "" && (
        <span className="w-4 shrink-0 text-[11px] text-ink-disabled">
          {suffix}
        </span>
      )}
    </label>
  );
}

interface SectionProps {
  title: string;
  /** DOM id for menu-driven reveals (Clip > Speed…). */
  id?: string;
  /** Short status shown next to the title (outside the toggle
   * button, so the button's accessible name stays the title). */
  badge?: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function Section({
  title,
  id,
  badge,
  expanded,
  onToggle,
  children,
}: SectionProps) {
  return (
    <section id={id} className="border-b border-hairline">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-1 px-2 py-2 text-left text-xs font-semibold text-ink transition-colors duration-ui ease-out hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {expanded ? (
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-ink-secondary"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0 text-ink-secondary"
              aria-hidden="true"
            />
          )}
          <span className="truncate">{title}</span>
        </button>
        {badge !== undefined && (
          <span className="shrink-0 truncate px-1 text-[11px] font-medium text-accent">
            {badge}
          </span>
        )}
      </div>
      {expanded && <div className="space-y-2 px-2 pb-3">{children}</div>}
    </section>
  );
}

interface InspectorProps {
  workspace: WorkspaceId;
  maximized: boolean;
  onToggleMaximize: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** True in Pro mode; Simple hides Color + Animation and audio meters. */
  showAdvanced: boolean;
  /** Audio workspace: show the audio meter even in Simple mode. */
  showAudioMeters?: boolean;
}

/**
 * Inspector (Steps 2–4, 10). Transform fields edit the SELECTED clip
 * in the project store via undoable SetClipProperty commands (Step 4);
 * with nothing selected they show defaults, disabled. Step 10 adds
 * Speed (rate / reverse / freeze / speed points), Color
 * (adjustments + .cube LUTs), Animation (keyframes + curve editor)
 * and Text (text-clip style) sections.
 */
export default function Inspector({
  workspace,
  maximized,
  onToggleMaximize,
  collapsed,
  onToggleCollapse,
  showAdvanced,
  showAudioMeters = false,
}: InspectorProps) {
  // Step 4: Transform edits the SELECTED clip in the project store via
  // undoable SetClipProperty commands — no local transform state.
  // With nothing selected the fields show defaults, disabled.
  const selectedClip = useProjectStore((state) => {
    if (state.selectedClipId === null) return null;
    return findClipLocation(state.project, state.selectedClipId)?.clip ?? null;
  });
  const transform: TransformState =
    selectedClip === null
      ? {
          posX: DEFAULT_TRANSFORM.x,
          posY: DEFAULT_TRANSFORM.y,
          scale: DEFAULT_TRANSFORM.scale,
          rotation: DEFAULT_TRANSFORM.rotation,
          anchorX: DEFAULT_TRANSFORM.anchorX,
          anchorY: DEFAULT_TRANSFORM.anchorY,
          opacity: 100,
          blend: "Normal",
        }
      : {
          posX: selectedClip.transform.x,
          posY: selectedClip.transform.y,
          scale: selectedClip.transform.scale,
          rotation: selectedClip.transform.rotation,
          anchorX: selectedClip.transform.anchorX,
          anchorY: selectedClip.transform.anchorY,
          opacity: selectedClip.opacity,
          blend: selectedClip.blendMode,
        };
  // Audit fix: Volume/Pan used to be local UI state the engine never
  // saw — moving the slider did nothing to the sound. They are now
  // the master playback level in the playback store, and the engine
  // applies them to its master gain / stereo panner live.
  const volume = usePlaybackStore((s) => s.volume);
  const pan = usePlaybackStore((s) => s.pan);
  const setVolume = usePlaybackStore((s) => s.setVolume);
  const setPan = usePlaybackStore((s) => s.setPan);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    Video: true,
    Audio: true,
    Speed: false,
    Color: false,
    Animation: false,
    Text: true,
  });

  // A workspace's own sections stay visible even in Simple mode:
  // Simple hides advanced sections in general, but switching to
  // Color must still show Color, and Effects must still show
  // Animation — otherwise the workspace would look like Edit.
  const showColorSection = showAdvanced || workspace === "color";
  const showAnimationSection = showAdvanced || workspace === "effects";

  // When the workspace changes, expand exactly its sections and
  // scroll the primary one into view.
  const [lastWorkspace, setLastWorkspace] = useState<WorkspaceId>(workspace);
  if (workspace !== lastWorkspace) {
    setLastWorkspace(workspace);
    const sections = WORKSPACE_INSPECTOR_SECTIONS[workspace];
    setExpanded((prev) => {
      const next: Record<string, boolean> = {};
      for (const key of Object.keys(prev)) next[key] = sections.includes(key);
      return next;
    });
  }

  // Scroll the workspace's primary section into view after the
  // expand above renders. Fix round 4: the captions workspace note
  // is gone, so there is no fallback target — when the Text section
  // has no text clip selected to render, there is simply nothing to
  // scroll to.
  useEffect(() => {
    const primary = WORKSPACE_PRIMARY_SECTION[workspace];
    const target = document.getElementById(
      `inspector-${primary.toLowerCase()}`,
    );
    if (target === null) return;
    requestAnimationFrame(() => {
      // jsdom (Vitest) has no scrollIntoView — guard so the
      // workspace switch still works in tests.
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  }, [workspace]);

  const toggleSection = (title: string) =>
    setExpanded((prev) => ({ ...prev, [title]: !prev[title] }));

  // AUDIT FIX — Clip > Speed… asks the Inspector to reveal the Speed
  // section: expand it and scroll to it, then clear the request.
  const revealSection = useCreativeUiStore((s) => s.revealSection);
  useEffect(() => {
    if (revealSection === null) return;
    setExpanded((prev) => ({ ...prev, [revealSection]: true }));
    useCreativeUiStore.getState().clearRevealSection();
    // Scroll after the expand renders.
    requestAnimationFrame(() => {
      document
        .getElementById(`inspector-${revealSection.toLowerCase()}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, [revealSection]);

  /**
   * Dispatch a Transform edit for the selected clip. Scrub drags fire
   * many onChange calls; they coalesce by field into one undo step
   * (see the store), so one drag is one Ctrl+Z.
   */
  const setField =
    <K extends keyof TransformState>(key: K) =>
    (value: TransformState[K]) => {
      if (selectedClip === null) return;
      const store = useProjectStore.getState();
      const clipId = selectedClip.id;
      if (key === "opacity") {
        store.dispatch(
          setClipPropertyCommand(clipId, { opacity: value as number }),
          {
            coalesceKey: `clip:${clipId}:opacity`,
          },
        );
        return;
      }
      if (key === "blend") {
        store.dispatch(
          setClipPropertyCommand(clipId, { blendMode: value as BlendMode }),
        );
        return;
      }
      const transformKey: keyof Transform =
        key === "posX" ? "x" : key === "posY" ? "y" : (key as keyof Transform);
      store.dispatch(
        setClipPropertyCommand(clipId, {
          transform: { [transformKey]: value } as Partial<Transform>,
        }),
        { coalesceKey: `clip:${clipId}:transform:${transformKey}` },
      );
    };

  const resetTransform = () => {
    if (selectedClip === null) return;
    useProjectStore.getState().dispatch(
      setClipPropertyCommand(selectedClip.id, {
        transform: { ...DEFAULT_TRANSFORM },
        opacity: 100,
        blendMode: "Normal",
      }),
    );
  };

  // ---- Step 10: creative tools -------------------------------------------
  const selectedTrackKind = useProjectStore((state) => {
    if (state.selectedClipId === null) return null;
    return (
      findClipLocation(state.project, state.selectedClipId)?.track.kind ?? null
    );
  });
  const playheadUs = usePlaybackStore((s) => s.playheadUs);
  const selectedKeyframe = useCreativeUiStore((s) => s.selectedKeyframe);
  const [animProperty, setAnimProperty] = useState("opacity");
  const [lutError, setLutError] = useState<string | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);

  /** Clip-local playhead time, clamped inside the selected clip. */
  const localPlayheadUs =
    selectedClip === null
      ? 0
      : Math.min(
          selectedClip.timelineDurationUs,
          Math.max(0, playheadUs - selectedClip.timelineStartUs),
        );

  // --- Speed ---
  const speedPoints = selectedClip?.speedCurve ?? [];
  const uniformRate = speedPoints.find((p) => p.timeUs === 0)?.rate ?? 100;
  const setUniformRate = (rate: number) => {
    if (selectedClip === null) return;
    const next = [
      { timeUs: 0, rate: Math.round(rate) },
      ...speedPoints.filter((p) => p.timeUs > 0),
    ];
    useProjectStore
      .getState()
      .dispatch(setClipPropertyCommand(selectedClip.id, { speedCurve: next }), {
        coalesceKey: `clip:${selectedClip.id}:speed`,
      });
  };
  const setSpeedFlag = (field: "reverse" | "freezeFrame", value: boolean) => {
    if (selectedClip === null) return;
    useProjectStore
      .getState()
      .dispatch(setClipPropertyCommand(selectedClip.id, { [field]: value }));
  };
  const addSpeedPoint = () => {
    if (selectedClip === null) return;
    const timeUs = Math.max(
      0,
      Math.min(selectedClip.timelineDurationUs, localPlayheadUs),
    );
    const next = [
      ...speedPoints.filter((p) => p.timeUs !== timeUs),
      { timeUs, rate: uniformRate },
    ].sort((a, b) => a.timeUs - b.timeUs);
    useProjectStore
      .getState()
      .dispatch(setClipPropertyCommand(selectedClip.id, { speedCurve: next }));
  };
  const removeSpeedPoint = (timeUs: number) => {
    if (selectedClip === null) return;
    useProjectStore.getState().dispatch(
      setClipPropertyCommand(selectedClip.id, {
        speedCurve: speedPoints.filter((p) => p.timeUs !== timeUs),
      }),
    );
  };

  // --- Color (adjustments + LUT) ---
  const adjustment =
    selectedClip === null
      ? { ...DEFAULT_ADJUSTMENT }
      : adjustmentOf(selectedClip);
  const lutEffect = selectedClip === null ? null : lutEffectOf(selectedClip);
  const setAdjustment = (
    field:
      "exposure" | "contrast" | "saturation" | "sepia" | "hueRotate" | "blurPx",
    value: number,
  ) => {
    if (selectedClip === null) return;
    const store = useProjectStore.getState();
    // Fix round 5: hand-tuning a channel writes the six raw
    // channels only, so a preset id / strength left in the params
    // is dropped — the clip no longer matches the preset, and the
    // Effects tab tile stops claiming it does. Blur keeps one
    // decimal (0.5 px steps); the rest are integers.
    const rounded =
      field === "blurPx" ? Math.round(value * 10) / 10 : Math.round(value);
    const next = { ...adjustment, [field]: rounded };
    const existing = selectedClip.effects.find(
      (e) => e.shaderId === ADJUST_SHADER_ID,
    );
    if (existing === undefined) {
      store.dispatch(
        addEffectCommand(selectedClip.id, {
          id: newId("fx-adjust"),
          shaderId: ADJUST_SHADER_ID,
          params: { ...next },
        }),
      );
    } else {
      store.dispatch(
        updateEffectCommand(selectedClip.id, existing.id, { ...next }),
        {
          coalesceKey: `clip:${selectedClip.id}:adjust:${field}`,
        },
      );
    }
  };
  const importLutFile = async (file: File) => {
    if (selectedClip === null) return;
    const text = await file.text();
    let lutName = file.name.replace(/\.cube$/i, "");
    let lutSize = 0;
    try {
      const parsed = parseCube(text);
      lutName = parsed.title ?? lutName;
      lutSize = parsed.size;
    } catch (error) {
      setLutError(
        error instanceof LutParseError
          ? error.message
          : `Could not parse ${file.name} as a .cube LUT`,
      );
      return;
    }
    setLutError(null);
    const store = useProjectStore.getState();
    const params = { lutName, lutSize, cubeText: text };
    const existing = lutEffectOf(selectedClip);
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

  // --- Animation (keyframes) ---
  const propertyKeyframes =
    selectedClip === null
      ? []
      : selectedClip.keyframes
          .filter((k) => k.property === animProperty)
          .sort((a, b) => a.timeUs - b.timeUs);
  const selectedKeyframeRecord =
    selectedKeyframe !== null &&
    selectedClip !== null &&
    selectedKeyframe.clipId === selectedClip.id &&
    selectedKeyframe.property === animProperty
      ? (selectedClip.keyframes.find(
          (k) =>
            k.property === animProperty && k.timeUs === selectedKeyframe.timeUs,
        ) ?? null)
      : null;
  /** The selected keyframe's bezier control points (null unless its curve is CubicBezier). */
  const selectedBezier =
    selectedKeyframeRecord !== null &&
    typeof selectedKeyframeRecord.curve === "object"
      ? selectedKeyframeRecord.curve
      : null;
  const currentPropertyValue = (property: string): number => {
    if (selectedClip === null) return 0;
    const resolved = resolveClipProperties(selectedClip, localPlayheadUs);
    switch (property) {
      case "transform.x":
        return Math.round(resolved.transform.x);
      case "transform.y":
        return Math.round(resolved.transform.y);
      case "transform.scale":
        return Math.round(resolved.transform.scale);
      case "transform.rotation":
        return Math.round(resolved.transform.rotation);
      case "opacity":
        return Math.round(resolved.opacity);
      default:
        return 0;
    }
  };
  const addKeyframeAtPlayhead = () => {
    if (selectedClip === null) return;
    const value = currentPropertyValue(animProperty);
    useProjectStore.getState().dispatch(
      setKeyframeCommand(selectedClip.id, {
        property: animProperty,
        timeUs: localPlayheadUs,
        value,
        curve: "Linear",
      }),
    );
    useCreativeUiStore
      .getState()
      .selectKeyframe({
        clipId: selectedClip.id,
        property: animProperty,
        timeUs: localPlayheadUs,
      });
  };

  // --- Fix round 5: the applied animation preset + its speed ---
  // The preset the clip currently holds (tried at each Motion
  // duration), so the Inspector can show its name, re-time it and
  // remove it without opening the Effects tab.
  const appliedAnimation =
    selectedClip === null
      ? null
      : findActiveAnimationPreset(selectedClip, [
          ...ANIMATION_PRESETS,
          ...TRENDING_PRESETS,
        ]);
  const speedRampActive =
    selectedClip !== null && isSpeedRampActive(selectedClip);

  // Fix round 6: selecting a clip that carries an animation preset
  // opens the Animation section, so the applied preset and its
  // speed control are visible without hunting for a collapsed
  // section. A manual collapse still sticks until the next
  // selection — this only fires when the selection or the
  // applied-animation state changes.
  const selectedClipId = selectedClip?.id ?? null;
  const hasAppliedAnimation = appliedAnimation !== null || speedRampActive;
  useEffect(() => {
    if (selectedClipId === null || !hasAppliedAnimation) return;
    setExpanded((prev) =>
      prev.Animation === true ? prev : { ...prev, Animation: true },
    );
  }, [selectedClipId, hasAppliedAnimation]);

  const retimeAppliedAnimation = (nextSec: number) => {
    if (selectedClip === null || appliedAnimation === null) return;
    const prevSec = appliedAnimation.durationSec;
    if (prevSec === nextSec) return;
    const retimed = retimeActiveAnimationPresets(
      selectedClip,
      [...ANIMATION_PRESETS, ...TRENDING_PRESETS],
      prevSec,
      nextSec,
    );
    if (retimed === null) return;
    useProjectStore
      .getState()
      .dispatch(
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

  // Fix round 6: the speed multiplier for whole-clip presets —
  // re-tiles the preset's pattern at the new speed (one undoable
  // command). The keyframes ARE the stored multiplier, so save/open
  // keeps it with no extra field.
  const changeWholeClipMultiplier = (nextMultiplier: number) => {
    if (selectedClip === null || appliedAnimation === null) return;
    const prevMultiplier = appliedAnimation.multiplier;
    if (prevMultiplier === nextMultiplier) return;
    const retimed = retimeWholeClipPreset(
      selectedClip,
      appliedAnimation.preset,
      prevMultiplier,
      nextMultiplier,
    );
    if (retimed === null) return;
    useProjectStore
      .getState()
      .dispatch(
        replaceClipKeyframesCommand(
          selectedClip.id,
          `Animation speed (${prevMultiplier}× → ${nextMultiplier}×)`,
          retimed.properties,
          retimed.spanStartUs,
          retimed.spanEndUs,
          retimed.keyframes,
        ),
      );
  };

  const removeAppliedAnimation = () => {
    if (selectedClip === null) return;
    const store = useProjectStore.getState();
    if (appliedAnimation !== null) {
      const resolved =
        appliedAnimation.preset.span === "whole"
          ? resolveWholeClipPresetKeyframes(
              appliedAnimation.preset,
              selectedClip.timelineDurationUs,
              appliedAnimation.multiplier,
            )
          : resolveAnimationPresetKeyframes(
              appliedAnimation.preset,
              selectedClip.timelineDurationUs,
              appliedAnimation.durationSec,
            );
      if (resolved.length === 0) return;
      const properties = [...new Set(resolved.map((k) => k.property))];
      store.dispatch(
        replaceClipKeyframesCommand(
          selectedClip.id,
          `Remove ${appliedAnimation.preset.name} animation`,
          properties,
          Math.min(...resolved.map((k) => k.timeUs)),
          Math.max(...resolved.map((k) => k.timeUs)),
          [],
        ),
      );
      return;
    }
    if (speedRampActive) {
      store.dispatch(
        setClipPropertyCommand(selectedClip.id, {
          speedCurve: [{ timeUs: 0, rate: 100 }],
        }),
      );
    }
  };

  // --- Fix round 5: effect strength (Color section) ---
  const adjustEffect =
    selectedClip?.effects.find((e) => e.shaderId === ADJUST_SHADER_ID) ?? null;
  const adjustStrength =
    selectedClip === null || adjustEffect === null
      ? null
      : effectStrengthOf(selectedClip, adjustEffect);
  const activeEffectPreset =
    selectedClip === null ? null : activePresetOnClip(selectedClip);

  // --- Text ---
  const textStyle: TextStyle = selectedClip?.text ?? { ...DEFAULT_TEXT_STYLE };
  const setTextStyle = (patch: Partial<TextStyle>) => {
    if (selectedClip === null) return;
    useProjectStore.getState().dispatch(
      setClipPropertyCommand(selectedClip.id, {
        text: { ...textStyle, ...patch },
      }),
    );
  };

  if (collapsed) {
    return (
      <div className="flex h-full w-full flex-col items-center gap-1 border-l border-hairline bg-panel pt-2">
        <button
          type="button"
          aria-label="Expand Inspector panel"
          title="Expand Inspector panel"
          onClick={onToggleCollapse}
          className="rounded-control p-2 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="text-[10px] font-medium uppercase tracking-wide text-ink-disabled [writing-mode:vertical-rl]">
          Inspector
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <PanelHeader
        panel={"inspector" as PanelId}
        title="Inspector"
        collapsed={collapsed}
        maximized={maximized}
        onToggleCollapse={onToggleCollapse}
        onToggleMaximize={onToggleMaximize}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section
          title="Video"
          id="inspector-video"
          expanded={expanded.Video === true}
          onToggle={() => toggleSection("Video")}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink-secondary">
              Transform
            </span>
            <button
              type="button"
              onClick={resetTransform}
              disabled={selectedClip === null}
              title="Reset transform to defaults"
              className="rounded-control px-1.5 py-0.5 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
            >
              Reset
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 max-sm:grid-cols-1">
            <ScrubField
              label="Pos X"
              value={transform.posX}
              defaultValue={0}
              onChange={setField("posX")}
              step={1}
              suffix="px"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Pos Y"
              value={transform.posY}
              defaultValue={0}
              onChange={setField("posY")}
              step={1}
              suffix="px"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Scale"
              value={transform.scale}
              defaultValue={100}
              onChange={setField("scale")}
              min={1}
              max={1000}
              step={1}
              suffix="%"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Rotation"
              value={transform.rotation}
              defaultValue={0}
              onChange={setField("rotation")}
              min={-360}
              max={360}
              step={1}
              suffix="°"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Anchor X"
              value={transform.anchorX}
              defaultValue={960}
              onChange={setField("anchorX")}
              step={1}
              suffix="px"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Anchor Y"
              value={transform.anchorY}
              defaultValue={540}
              onChange={setField("anchorY")}
              step={1}
              suffix="px"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
            <ScrubField
              label="Opacity"
              value={transform.opacity}
              defaultValue={100}
              onChange={setField("opacity")}
              min={0}
              max={100}
              step={1}
              suffix="%"
              disabled={selectedClip === null}
              disabledTitle="Select a clip on the timeline to edit its transform"
            />
          </div>
          <label className="flex items-center gap-1.5">
            <span className="w-14 shrink-0 truncate text-xs text-ink-secondary">
              Blend
            </span>
            <select
              value={transform.blend}
              disabled={selectedClip === null}
              onChange={(event) => setField("blend")(event.target.value)}
              aria-label="Blend mode"
              title={
                selectedClip === null
                  ? "Select a clip on the timeline to edit its transform"
                  : "Blend mode"
              }
              className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
            >
              {BLEND_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-1 pt-1">
            {["Crop", "Mirror", "Flip"].map((label) => (
              <button
                key={label}
                type="button"
                disabled
                title={`${label} — Coming soon — Step 10`}
                className="flex-1 rounded-control border border-hairline bg-raised px-2 py-1 text-xs text-ink-disabled transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed"
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-relaxed text-ink-disabled">
            {selectedClip === null
              ? "Select a clip on the timeline to edit its transform."
              : `Editing “${selectedClip.name}” — every change is an undoable command (Ctrl+Z).`}
          </p>
        </Section>

        {selectedTrackKind === "Text" && (
          <Section
            title="Text"
            id="inspector-text"
            expanded={expanded.Text !== false}
            onToggle={() => toggleSection("Text")}
          >
            <label className="flex flex-col gap-1">
              <span className="text-xs text-ink-secondary">Text</span>
              <textarea
                value={textStyle.text}
                disabled={selectedClip === null}
                rows={2}
                aria-label="Text clip content"
                onChange={(event) => setTextStyle({ text: event.target.value })}
                className="min-w-0 resize-y rounded-control border border-hairline bg-raised px-2 py-1.5 text-xs text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:text-ink-disabled"
              />
            </label>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 max-sm:grid-cols-1">
              <ScrubField
                label="Font size"
                value={textStyle.fontSize}
                defaultValue={96}
                onChange={(v) => setTextStyle({ fontSize: Math.round(v) })}
                min={8}
                max={400}
                step={1}
                suffix="px"
                disabled={selectedClip === null}
                disabledTitle="Select a text clip to edit it"
              />
              <label className="flex min-w-0 items-center gap-1.5">
                <span className="w-14 shrink-0 truncate text-xs text-ink-secondary">
                  Colour
                </span>
                <input
                  type="color"
                  value={textStyle.color}
                  disabled={selectedClip === null}
                  aria-label="Text colour"
                  onChange={(event) =>
                    setTextStyle({ color: event.target.value })
                  }
                  className="h-7 w-8 shrink-0 cursor-pointer rounded-control border border-hairline bg-raised disabled:cursor-not-allowed"
                />
                <input
                  type="text"
                  value={textStyle.color}
                  disabled={selectedClip === null}
                  aria-label="Text colour hex"
                  onChange={(event) =>
                    setTextStyle({ color: event.target.value })
                  }
                  className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-raised px-2 font-mono text-xs text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:text-ink-disabled"
                />
              </label>
              <ScrubField
                label="Stroke"
                value={textStyle.strokeWidth}
                defaultValue={4}
                onChange={(v) => setTextStyle({ strokeWidth: Math.round(v) })}
                min={0}
                max={40}
                step={1}
                suffix="px"
                disabled={selectedClip === null}
                disabledTitle="Select a text clip to edit it"
              />
              <label className="flex min-w-0 items-center gap-1.5">
                <span className="w-14 shrink-0 truncate text-xs text-ink-secondary">
                  Stroke col.
                </span>
                <input
                  type="color"
                  value={textStyle.strokeColor ?? "#0B0C10"}
                  disabled={
                    selectedClip === null || textStyle.strokeWidth === 0
                  }
                  aria-label="Stroke colour"
                  onChange={(event) =>
                    setTextStyle({ strokeColor: event.target.value })
                  }
                  className="h-7 w-8 shrink-0 cursor-pointer rounded-control border border-hairline bg-raised disabled:cursor-not-allowed"
                />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-disabled">
                  {textStyle.strokeWidth === 0
                    ? "off (width 0)"
                    : (textStyle.strokeColor ?? "")}
                </span>
              </label>
              <ScrubField
                label="Shadow blur"
                value={textStyle.shadowBlur}
                defaultValue={12}
                onChange={(v) => setTextStyle({ shadowBlur: Math.round(v) })}
                min={0}
                max={60}
                step={1}
                suffix="px"
                disabled={selectedClip === null}
                disabledTitle="Select a text clip to edit it"
              />
              <ScrubField
                label="Shadow Y"
                value={textStyle.shadowOffsetY}
                defaultValue={6}
                onChange={(v) => setTextStyle({ shadowOffsetY: Math.round(v) })}
                min={-60}
                max={60}
                step={1}
                suffix="px"
                disabled={selectedClip === null}
                disabledTitle="Select a text clip to edit it"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={textStyle.backgroundColor !== null}
                disabled={selectedClip === null}
                onChange={(event) =>
                  setTextStyle({
                    backgroundColor: event.target.checked
                      ? "rgba(11,12,16,0.65)"
                      : null,
                  })
                }
                aria-label="Background pill"
                className="h-3.5 w-3.5 accent-[#00D4FF]"
              />
              Background pill
              {textStyle.backgroundColor !== null && (
                <input
                  type="color"
                  value="#0B0C10"
                  aria-label="Background pill colour"
                  onChange={(event) => {
                    const hex = event.target.value;
                    const r = Number.parseInt(hex.slice(1, 3), 16);
                    const g = Number.parseInt(hex.slice(3, 5), 16);
                    const b = Number.parseInt(hex.slice(5, 7), 16);
                    setTextStyle({
                      backgroundColor: `rgba(${r},${g},${b},0.65)`,
                    });
                  }}
                  className="h-7 w-8 cursor-pointer rounded-control border border-hairline bg-raised"
                />
              )}
            </label>
            <label className="flex items-center gap-1.5">
              <span className="w-14 shrink-0 truncate text-xs text-ink-secondary">
                Animation
              </span>
              <select
                value={textStyle.animationPresetId}
                disabled={selectedClip === null}
                onChange={(event) =>
                  setTextStyle({ animationPresetId: event.target.value })
                }
                aria-label="Text animation preset"
                className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
              >
                {TEXT_ANIMATION_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[11px] leading-relaxed text-ink-disabled">
              Text renders in the preview and the export from this style —
              stroke, shadow, pill and entrance animation included.
            </p>
          </Section>
        )}

        <Section
          title="Audio"
          id="inspector-audio"
          expanded={expanded.Audio === true}
          onToggle={() => toggleSection("Audio")}
        >
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 max-sm:grid-cols-1">
            <ScrubField
              label="Volume"
              value={volume}
              defaultValue={100}
              onChange={setVolume}
              min={0}
              max={200}
              step={1}
              suffix="%"
            />
            <ScrubField
              label="Pan"
              value={pan}
              defaultValue={0}
              onChange={setPan}
              min={-100}
              max={100}
              step={1}
              suffix="%"
            />
          </div>
          {(showAdvanced || showAudioMeters) && (
            <div
              className="flex items-center gap-2 rounded-control border border-hairline bg-raised px-2 py-1.5"
              title="Audio meter — mock level; live meters arrive in a later step"
            >
              <span className="text-[11px] text-ink-secondary">Meter</span>
              <span className="flex h-2 flex-1 overflow-hidden rounded-sm bg-workspace">
                <span className="block h-full w-3/5 bg-success" />
              </span>
              <span className="font-mono text-[11px] text-ink-disabled">
                −12 dB
              </span>
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-ink-disabled">
            Master playback level — applies live to the Web Audio mix during
            playback. The meter above is still a mock level.
          </p>
        </Section>

        <Section
          title="Speed"
          id="inspector-speed"
          expanded={expanded.Speed === true}
          onToggle={() => toggleSection("Speed")}
        >
          <ScrubField
            label="Rate"
            value={uniformRate}
            defaultValue={100}
            onChange={setUniformRate}
            min={1}
            max={800}
            step={5}
            suffix="%"
            disabled={selectedClip === null}
            disabledTitle="Select a clip on the timeline to change its speed"
          />
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={selectedClip?.reverse === true}
                disabled={selectedClip === null}
                onChange={(event) =>
                  setSpeedFlag("reverse", event.target.checked)
                }
                aria-label="Reverse clip"
                className="h-3.5 w-3.5 accent-[#00D4FF]"
              />
              Reverse
            </label>
            <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={selectedClip?.freezeFrame === true}
                disabled={selectedClip === null}
                onChange={(event) =>
                  setSpeedFlag("freezeFrame", event.target.checked)
                }
                aria-label="Freeze frame"
                className="h-3.5 w-3.5 accent-[#00D4FF]"
              />
              Freeze frame
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-medium text-ink-secondary">
              Speed points
            </span>
            <button
              type="button"
              onClick={addSpeedPoint}
              disabled={selectedClip === null}
              title="Add a speed point at the playhead (rate = the Rate field)"
              className="rounded-control px-1.5 py-0.5 text-[11px] text-accent transition-colors duration-ui ease-out hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
            >
              + At playhead
            </button>
          </div>
          {speedPoints.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-ink-disabled">
              No speed points — the clip plays at 100%.
            </p>
          ) : (
            <ul className="space-y-1">
              {speedPoints.map((point) => (
                <li
                  key={point.timeUs}
                  className="flex items-center justify-between rounded-control border border-hairline bg-raised px-2 py-1"
                >
                  <span className="font-mono text-[11px] text-ink-secondary">
                    {(point.timeUs / 1_000_000).toFixed(2)}s · {point.rate}%
                  </span>
                  <button
                    type="button"
                    onClick={() => removeSpeedPoint(point.timeUs)}
                    aria-label={`Remove speed point at ${(point.timeUs / 1_000_000).toFixed(2)} seconds`}
                    title="Remove speed point"
                    className="rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] leading-relaxed text-ink-disabled">
            {selectedClip === null
              ? "Select a clip to change its speed."
              : "Rate is the speed at the clip start; points ramp between each other. Reverse plays the source backwards. Freeze holds the first frame."}
          </p>
        </Section>

        {(showColorSection || showAnimationSection) && (
          <>
            {showColorSection && (
              <Section
                title="Color"
                id="inspector-color"
                expanded={expanded.Color === true}
                onToggle={() => toggleSection("Color")}
              >
                <ScrubField
                  label="Exposure"
                  value={adjustment.exposure}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("exposure", v)}
                  min={-100}
                  max={100}
                  step={1}
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                <ScrubField
                  label="Contrast"
                  value={adjustment.contrast}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("contrast", v)}
                  min={-100}
                  max={100}
                  step={1}
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                <ScrubField
                  label="Saturation"
                  value={adjustment.saturation}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("saturation", v)}
                  min={-100}
                  max={100}
                  step={1}
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                {/* Fix round 5: the adjust engine's other channels
                  finally get sliders — Sepia, Hue, Blur — so every
                  filter channel is tunable, not just the first three. */}
                <ScrubField
                  label="Sepia"
                  value={adjustment.sepia ?? 0}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("sepia", v)}
                  min={0}
                  max={100}
                  step={1}
                  suffix="%"
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                <ScrubField
                  label="Hue"
                  value={adjustment.hueRotate ?? 0}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("hueRotate", v)}
                  min={-180}
                  max={180}
                  step={1}
                  suffix="°"
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                <ScrubField
                  label="Blur"
                  value={adjustment.blurPx ?? 0}
                  defaultValue={0}
                  onChange={(v) => setAdjustment("blurPx", v)}
                  min={0}
                  max={20}
                  step={0.5}
                  suffix="px"
                  disabled={selectedClip === null}
                  disabledTitle="Select a clip on the timeline to adjust it"
                />
                {/* Fix round 5: Strength scales the applied preset
                  (0% = no effect, 100% = full preset). Hand-tuned
                  adjustments have no preset, so no slider — their
                  channels above ARE the tuning. */}
                {adjustEffect !== null && adjustStrength !== null && (
                  <SliderRow
                    label="Strength"
                    value={adjustStrength}
                    min={0}
                    max={100}
                    ariaLabel="Effect strength"
                    title={`${activeEffectPreset?.name ?? "Effect"} strength — scales the preset (0% = no effect)`}
                    disabled={selectedClip === null}
                    onChange={(value) => {
                      if (selectedClip === null) return;
                      const params = effectParamsWithStrength(
                        adjustEffect,
                        value,
                      );
                      if (params === null) return;
                      useProjectStore
                        .getState()
                        .dispatch(
                          updateEffectCommand(
                            selectedClip.id,
                            adjustEffect.id,
                            params,
                          ),
                          {
                            coalesceKey: `clip:${selectedClip.id}:effect:${adjustEffect.id}:strength`,
                          },
                        );
                    }}
                  />
                )}
                <div className="border-t border-hairline pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-ink-secondary">
                      3D LUT (.cube)
                    </span>
                    <button
                      type="button"
                      onClick={() => lutInputRef.current?.click()}
                      disabled={selectedClip === null}
                      title="Import a .cube LUT file and apply it to the selected clip"
                      className="rounded-control px-1.5 py-0.5 text-[11px] text-accent transition-colors duration-ui ease-out hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
                    >
                      Import .cube…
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
                  </div>
                  {lutEffect === null ? (
                    <p className="pt-1 text-[11px] leading-relaxed text-ink-disabled">
                      No LUT on this clip. The LUT is stored in the project
                      file, so it survives save/open.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center justify-between rounded-control border border-hairline bg-raised px-2 py-1">
                        <span className="min-w-0 truncate text-[11px] text-ink-secondary">
                          {(typeof lutEffect.params.lutName === "string"
                            ? lutEffect.params.lutName
                            : "LUT") +
                            (typeof lutEffect.params.lutSize === "number"
                              ? ` · ${lutEffect.params.lutSize}³`
                              : "")}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedClip === null) return;
                            useProjectStore
                              .getState()
                              .dispatch(
                                removeEffectCommand(
                                  selectedClip.id,
                                  lutEffect.id,
                                ),
                              );
                          }}
                          aria-label="Remove LUT from clip"
                          title="Remove LUT"
                          className="shrink-0 rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          ✕
                        </button>
                      </div>
                      {/* Fix round 5: LUT strength — the compositor
                        blends the LUT pass over the plain frame by
                        this amount (0% = no LUT, 100% = full LUT). */}
                      <div className="pt-1">
                        <SliderRow
                          label="LUT strength"
                          value={lutIntensityOfEffect(lutEffect)}
                          min={0}
                          max={100}
                          ariaLabel="LUT strength"
                          title="LUT strength — blends the LUT over the plain frame (0% = no LUT)"
                          disabled={selectedClip === null}
                          onChange={(value) => {
                            if (selectedClip === null) return;
                            useProjectStore.getState().dispatch(
                              updateEffectCommand(
                                selectedClip.id,
                                lutEffect.id,
                                {
                                  ...lutEffect.params,
                                  intensity: Math.round(value),
                                },
                              ),
                              {
                                coalesceKey: `clip:${selectedClip.id}:lut:${lutEffect.id}:intensity`,
                              },
                            );
                          }}
                        />
                      </div>
                    </>
                  )}
                  {lutError !== null && (
                    <p
                      role="alert"
                      className="pt-1 text-[11px] leading-relaxed text-danger"
                    >
                      {lutError}
                    </p>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-ink-disabled">
                  Adjustments and LUTs render in the preview and the export
                  through the same compositor path.
                </p>
              </Section>
            )}
            {showAnimationSection && (
              <Section
                title="Animation"
                id="inspector-animation"
                badge={
                  appliedAnimation !== null
                    ? appliedAnimation.preset.span === "whole"
                      ? `${appliedAnimation.preset.name} · ${appliedAnimation.multiplier}×`
                      : `${appliedAnimation.preset.name} · ${appliedAnimation.durationSec} s`
                    : speedRampActive
                      ? "Speed Ramp"
                      : undefined
                }
                expanded={expanded.Animation === true}
                onToggle={() => toggleSection("Animation")}
              >
                {/* Fix round 5: the animation preset on this clip —
                  its name, its speed (re-times the keyframes), and
                  a remove button — without opening the Effects tab.
                  Fix round 6: whole-clip motions get a speed
                  multiplier here instead of a duration — the Motion
                  duration dropdown does nothing for them. */}
                {(appliedAnimation !== null || speedRampActive) && (
                  <div className="rounded-control border border-hairline bg-raised px-2 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-ink">
                        Applied:{" "}
                        {appliedAnimation !== null
                          ? appliedAnimation.preset.name
                          : "Speed Ramp"}
                      </span>
                      <button
                        type="button"
                        onClick={removeAppliedAnimation}
                        aria-label={`Remove ${appliedAnimation !== null ? appliedAnimation.preset.name : "Speed Ramp"} animation`}
                        title="Remove animation"
                        className="shrink-0 rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        ✕
                      </button>
                    </div>
                    {appliedAnimation !== null &&
                    appliedAnimation.preset.span !== "whole" ? (
                      <label className="flex items-center gap-1.5 pt-1.5">
                        <span className="text-xs text-ink-secondary">
                          Speed
                        </span>
                        <select
                          value={appliedAnimation.durationSec}
                          onChange={(event) =>
                            retimeAppliedAnimation(Number(event.target.value))
                          }
                          aria-label="Applied animation duration"
                          title="How fast the animation runs — changing it re-times the keyframes (Fast = 0.5 s, Normal = 1 s, Slow = 2 s)"
                          className="h-7 rounded-control border border-hairline bg-workspace px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <option value={0.5}>Fast · 0.5 s</option>
                          <option value={1}>Normal · 1 s</option>
                          <option value={2}>Slow · 2 s</option>
                        </select>
                      </label>
                    ) : appliedAnimation !== null ? (
                      <>
                        <label className="flex items-center gap-1.5 pt-1.5">
                          <span className="text-xs text-ink-secondary">
                            Speed
                          </span>
                          <select
                            value={appliedAnimation.multiplier}
                            onChange={(event) =>
                              changeWholeClipMultiplier(
                                Number(event.target.value),
                              )
                            }
                            aria-label="Whole-clip animation speed"
                            title="How fast the motion runs over the whole clip — 2× repeats the motion twice as often. The clip stays the same length."
                            className="h-7 rounded-control border border-hairline bg-workspace px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            {WHOLE_CLIP_SPEED_MULTIPLIERS.map((m) => (
                              <option key={m} value={m}>
                                {m}×
                                {m === 0.5
                                  ? " · Slow"
                                  : m === 1
                                    ? " · Normal"
                                    : m === 2
                                      ? " · Fast"
                                      : " · Fastest"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <p className="pt-1 text-[11px] text-ink-disabled">
                          {wholeClipPresetKind(appliedAnimation.preset) ===
                          "drift"
                            ? "The drift finishes earlier and holds the end frame — the clip stays the same length."
                            : "Repeats the motion faster over the whole clip — the clip stays the same length."}
                        </p>
                      </>
                    ) : (
                      <p className="pt-1 text-[11px] text-ink-disabled">
                        Slow start (50%), fast finish (200%) — tune the points
                        in the Speed section.
                      </p>
                    )}
                  </div>
                )}
                <label className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0 truncate text-xs text-ink-secondary">
                    Property
                  </span>
                  <select
                    value={animProperty}
                    disabled={selectedClip === null}
                    onChange={(event) => setAnimProperty(event.target.value)}
                    aria-label="Animated property"
                    className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
                  >
                    {ANIMATABLE_PROPERTIES.map((prop) => (
                      <option key={prop.id} value={prop.id}>
                        {prop.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink-secondary">
                    {propertyKeyframes.length === 0
                      ? "No keyframes for this property."
                      : `${propertyKeyframes.length} keyframe${propertyKeyframes.length === 1 ? "" : "s"}.`}
                  </span>
                  <button
                    type="button"
                    onClick={addKeyframeAtPlayhead}
                    disabled={selectedClip === null}
                    title={`Add a ${ANIMATABLE_PROPERTIES.find((p) => p.id === animProperty)?.label ?? animProperty} keyframe at the playhead (value ${currentPropertyValue(animProperty)})`}
                    className="rounded-control px-1.5 py-0.5 text-[11px] text-accent transition-colors duration-ui ease-out hover:bg-accent/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
                  >
                    ◆ Add at playhead
                  </button>
                </div>
                {propertyKeyframes.length > 0 && (
                  <ul className="space-y-1">
                    {propertyKeyframes.map((kf) => {
                      const isSelected =
                        selectedKeyframeRecord !== null &&
                        selectedKeyframeRecord.timeUs === kf.timeUs;
                      return (
                        <li
                          key={`${kf.property}:${kf.timeUs}`}
                          className={`rounded-control border px-2 py-1 ${
                            isSelected
                              ? "border-accent bg-accent/10"
                              : "border-hairline bg-raised"
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (selectedClip === null) return;
                                useCreativeUiStore.getState().selectKeyframe({
                                  clipId: selectedClip.id,
                                  property: kf.property,
                                  timeUs: kf.timeUs,
                                });
                                usePlaybackStore
                                  .getState()
                                  .seekTo(
                                    selectedClip.timelineStartUs + kf.timeUs,
                                  );
                              }}
                              title={`Seek to this keyframe (${formatTimecode(selectedClip === null ? 0 : selectedClip.timelineStartUs + kf.timeUs)})`}
                              className="flex items-center gap-1 font-mono text-[11px] text-ink-secondary hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <Diamond
                                className="h-3 w-3 text-accent"
                                aria-hidden="true"
                              />
                              {(kf.timeUs / 1_000_000).toFixed(2)}s
                            </button>
                            <input
                              type="number"
                              value={kf.value}
                              aria-label={`Keyframe value at ${(kf.timeUs / 1_000_000).toFixed(2)} seconds`}
                              onChange={(event) => {
                                const parsed = Number(event.target.value);
                                if (
                                  selectedClip === null ||
                                  !Number.isFinite(parsed)
                                )
                                  return;
                                useProjectStore.getState().dispatch(
                                  setKeyframeCommand(selectedClip.id, {
                                    ...kf,
                                    value: parsed,
                                  }),
                                );
                              }}
                              className="h-6 min-w-0 flex-1 rounded-control border border-hairline bg-workspace px-1.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                            />
                            <select
                              value={
                                typeof kf.curve === "string"
                                  ? kf.curve
                                  : "CubicBezier"
                              }
                              aria-label="Keyframe curve"
                              onChange={(event) => {
                                if (selectedClip === null) return;
                                const next = event.target.value;
                                const curve: KeyframeCurve =
                                  next === "CubicBezier"
                                    ? { ...DEFAULT_BEZIER }
                                    : (next as "Linear" | "EaseIn" | "EaseOut");
                                useProjectStore
                                  .getState()
                                  .dispatch(
                                    setKeyframeCommand(selectedClip.id, {
                                      ...kf,
                                      curve,
                                    }),
                                  );
                              }}
                              className="h-6 w-24 rounded-control border border-hairline bg-workspace px-1 text-[11px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              {CURVE_OPTIONS.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                if (selectedClip === null) return;
                                useProjectStore
                                  .getState()
                                  .dispatch(
                                    removeKeyframeCommand(
                                      selectedClip.id,
                                      kf.property,
                                      kf.timeUs,
                                    ),
                                  );
                              }}
                              aria-label={`Delete keyframe at ${(kf.timeUs / 1_000_000).toFixed(2)} seconds`}
                              title="Delete keyframe"
                              className="rounded px-1 text-[11px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              ✕
                            </button>
                          </div>
                          {isSelected && selectedBezier !== null && (
                            <div className="flex items-center gap-2 pt-1.5">
                              <svg
                                viewBox="0 0 64 40"
                                className="h-10 w-16 shrink-0 rounded-control border border-hairline bg-workspace"
                                aria-hidden="true"
                              >
                                <line
                                  x1="0"
                                  y1="40"
                                  x2="64"
                                  y2="0"
                                  stroke="#2A2E3B"
                                  strokeWidth="1"
                                />
                                <path
                                  d={`M 0 40 C ${selectedBezier.x1 * 64} ${40 - selectedBezier.y1 * 40}, ${selectedBezier.x2 * 64} ${40 - selectedBezier.y2 * 40}, 64 0`}
                                  fill="none"
                                  stroke="#00D4FF"
                                  strokeWidth="1.5"
                                />
                              </svg>
                              <div className="grid flex-1 grid-cols-4 gap-1">
                                {(["x1", "y1", "x2", "y2"] as const).map(
                                  (field) => (
                                    <label
                                      key={field}
                                      className="flex flex-col gap-0.5"
                                    >
                                      <span className="text-[10px] text-ink-disabled">
                                        {field}
                                      </span>
                                      <input
                                        type="number"
                                        step={0.05}
                                        min={0}
                                        max={1}
                                        value={selectedBezier[field]}
                                        aria-label={`Bezier ${field}`}
                                        onChange={(event) => {
                                          const parsed = Number(
                                            event.target.value,
                                          );
                                          if (
                                            selectedClip === null ||
                                            !Number.isFinite(parsed) ||
                                            selectedKeyframeRecord === null
                                          ) {
                                            return;
                                          }
                                          useProjectStore.getState().dispatch(
                                            setKeyframeCommand(
                                              selectedClip.id,
                                              {
                                                ...selectedKeyframeRecord,
                                                curve: {
                                                  ...selectedBezier,
                                                  [field]: Math.min(
                                                    1,
                                                    Math.max(0, parsed),
                                                  ),
                                                },
                                              },
                                            ),
                                          );
                                        }}
                                        className="h-6 w-full min-w-0 rounded-control border border-hairline bg-workspace px-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                                      />
                                    </label>
                                  ),
                                )}
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="text-[11px] leading-relaxed text-ink-disabled">
                  Keyframes also show as diamonds on the timeline — click one to
                  edit its curve, drag it to move it. Values animate in the
                  preview and the export.
                </p>
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
