/**
 * Commands (spec §4) — every edit goes through a Command.
 *
 * A Command is a pure function pair: `apply(state) -> state` and
 * `invert() -> Command`. The UI never mutates project state directly;
 * it dispatches commands through the store (`src/project/store.ts`),
 * which keeps the undo/redo history.
 *
 * All `apply` implementations use immer `produce` (no mutation of the
 * input project) and clamp instead of rejecting where the spec allows
 * it:
 * - Move/trim clamp to the neighbouring clips on the same track, so
 *   clips never overlap and never go before 0 (same rule as the Step 3
 *   `moveClip`/`trimClip` helpers).
 * - Split is a no-op (identity inverse) when the split point is not
 *   strictly inside the clip with at least one frame on each side.
 *
 * `invert()` is only valid after `apply()` has run once: the inverse
 * is recorded during apply (the pre-edit values are only known then).
 * Calling `invert()` before `apply()` returns an identity command.
 * The property tests assert the spec invariant
 * `invert(apply(state)) == state` for every command.
 */

import { produce } from "immer";
import { MIN_CLIP_DURATION_US, clipEndUs, findClipLocation, projectTransitions } from "./types";
import type {
  Asset,
  BlendMode,
  Clip,
  ClipEffect,
  Keyframe,
  Project,
  SpeedPoint,
  TextStyle,
  Track,
  Transform,
  Transition,
} from "./types";

export interface Command {
  /** Command kind, e.g. "MoveClip". */
  kind: string;
  /** Human-readable label for menus / history UI. */
  label: string;
  apply: (project: Project) => Project;
  invert: () => Command;
}

export function identityCommand(label = "No-op"): Command {
  return {
    kind: "NoOp",
    label,
    apply: (project) => project,
    invert: () => identityCommand(label),
  };
}

function makeCommand(
  kind: string,
  label: string,
  apply: (project: Project) => Project,
  invert: () => Command,
): Command {
  return { kind, label, apply, invert };
}

/** Find a track inside an immer draft. Returns undefined when missing. */
function draftTrack(draft: Project, trackId: string): Track | undefined {
  return draft.tracks.find((t) => t.id === trackId);
}

function draftClipLocation(
  draft: Project,
  clipId: string,
): { track: Track; clip: Clip; clipIndex: number } | null {
  for (const track of draft.tracks) {
    const clipIndex = track.clips.findIndex((c) => c.id === clipId);
    if (clipIndex !== -1) {
      return { track, clip: track.clips[clipIndex], clipIndex };
    }
  }
  return null;
}

interface Neighbours {
  prevEndUs: number;
  nextStartUs: number;
}

/** Neighbour bounds for a clip at its current position. */
function neighboursOf(track: Track, clip: Clip): Neighbours {
  const siblings = track.clips
    .filter((c) => c.id !== clip.id)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  const prev = siblings.filter((c) => clipEndUs(c) <= clip.timelineStartUs).at(-1);
  const next = siblings.find((c) => c.timelineStartUs >= clipEndUs(clip));
  return {
    prevEndUs: prev === undefined ? 0 : clipEndUs(prev),
    nextStartUs: next === undefined ? Number.MAX_SAFE_INTEGER : next.timelineStartUs,
  };
}

// ---------------------------------------------------------- ReplaceProject

/**
 * Replace the whole project (Step 5: Open / New / crash recovery).
 * The inverse restores a deep copy of the project being replaced, so
 * opening a file is undoable like any other mutation (spec §8: every
 * new mutation is undoable). The store's `loadProject` decides
 * whether the replacement becomes the new saved baseline (Open/New)
 * or stays dirty (recovery).
 */
export function replaceProjectCommand(next: Project): Command {
  let inverse: Command = identityCommand("Undo OpenProject");
  const apply = (project: Project): Project => {
    const snapshot: Project = JSON.parse(JSON.stringify(project)) as Project;
    inverse = replaceProjectCommand(snapshot);
    return next;
  };
  return makeCommand("ReplaceProject", `Open project ${next.name}`, apply, () => inverse);
}

// ---------------------------------------------------------------- AddTrack

export function addTrackCommand(track: Track): Command {
  let inverse: Command = identityCommand("Undo AddTrack");
  const apply = (project: Project): Project => {
    if (project.tracks.some((t) => t.id === track.id)) return project;
    inverse = removeTrackCommand(track.id);
    return produce(project, (draft) => {
      draft.tracks.push(track);
      draft.tracks.sort((a, b) => b.zIndex - a.zIndex);
    });
  };
  return makeCommand("AddTrack", `Add track ${track.label}`, apply, () => inverse);
}

// ------------------------------------------------------------- RemoveTrack

export function removeTrackCommand(trackId: string): Command {
  let inverse: Command = identityCommand("Undo RemoveTrack");
  const apply = (project: Project): Project => {
    const track = project.tracks.find((t) => t.id === trackId);
    if (track === undefined) return project;
    // Structured clone: the inverse must restore the exact track,
    // including its clips — capture a deep copy before removing it.
    const snapshot: Track = JSON.parse(JSON.stringify(track)) as Track;
    inverse = addTrackCommand(snapshot);
    return produce(project, (draft) => {
      draft.tracks = draft.tracks.filter((t) => t.id !== trackId);
    });
  };
  return makeCommand("RemoveTrack", `Remove track ${trackId}`, apply, () => inverse);
}

// ------------------------------------------- AddClipOnNewTrack (unlimited tracks)

/**
 * Add a clip on a brand-new track, as ONE history entry: one drop,
 * one Ctrl+Z. Undo removes the whole track (clip included), which
 * restores the project exactly as it was before the drop; redo
 * re-adds the track with its clip (RemoveTrack's inverse snapshots
 * the track, clips included).
 */
export function addClipOnNewTrackCommand(track: Track, clip: Clip): Command {
  const addTrack = addTrackCommand(track);
  const addClip = addClipCommand(track.id, clip);
  return makeCommand(
    "AddClipOnNewTrack",
    `Add clip ${clip.name} on new track ${track.label}`,
    (project) => addClip.apply(addTrack.apply(project)),
    () => removeTrackCommand(track.id),
  );
}

// -------------------------------------------------------------- AddAssets

/**
 * Add one or more imported assets (Step 6). A multi-file import is
 * one history entry, so one Ctrl+Z removes the whole import. The
 * inverse removes exactly the assets this command added.
 */
export function addAssetsCommand(assets: Asset[]): Command {
  let inverse: Command = identityCommand("Undo AddAssets");
  const apply = (project: Project): Project => {
    const fresh = assets.filter(
      (a) => !project.assets.some((existing) => existing.id === a.id),
    );
    if (fresh.length === 0) return project;
    inverse = removeAssetsCommand(fresh.map((a) => a.id));
    return produce(project, (draft) => {
      draft.assets.push(...fresh);
    });
  };
  return makeCommand(
    "AddAssets",
    assets.length === 1
      ? `Import ${assets[0]?.sourcePath ?? "media"}`
      : `Import ${assets.length} media files`,
    apply,
    () => inverse,
  );
}

/** Remove assets by id (inverse of AddAssets; also used by tests). */
export function removeAssetsCommand(assetIds: string[]): Command {
  let inverse: Command = identityCommand("Undo RemoveAssets");
  const apply = (project: Project): Project => {
    const removed: Array<{ asset: Asset; index: number }> = [];
    project.assets.forEach((asset, index) => {
      if (assetIds.includes(asset.id)) {
        removed.push({
          asset: JSON.parse(JSON.stringify(asset)) as Asset,
          index,
        });
      }
    });
    if (removed.length === 0) return project;
    // The inverse splices each asset back at its original index, so
    // apply-then-invert returns the exact original project order.
    inverse = makeCommand(
      "AddAssets",
      `Undo remove ${removed.length} asset(s)`,
      (current) =>
        produce(current, (draft) => {
          for (const { asset, index } of [...removed].sort((a, b) => a.index - b.index)) {
            if (draft.assets.some((a) => a.id === asset.id)) continue;
            draft.assets.splice(Math.min(index, draft.assets.length), 0, asset);
          }
        }),
      () => removeAssetsCommand(assetIds),
    );
    return produce(project, (draft) => {
      draft.assets = draft.assets.filter((a) => !assetIds.includes(a.id));
    });
  };
  return makeCommand("RemoveAssets", `Remove ${assetIds.length} asset(s)`, apply, () => inverse);
}

export interface AssetPatch {
  sourcePath?: string;
  durationUs?: number;
  width?: number | null;
  height?: number | null;
  codec?: string | null;
  fps?: number | null;
  audioChannels?: number | null;
  sampleRate?: number | null;
  fileSizeBytes?: number | null;
  offline?: boolean;
  isSample?: boolean;
}

/**
 * Update an asset's metadata (Step 6: Relink — re-pick the source
 * file for an offline asset, replacing its path + probed metadata).
 * The inverse restores the previous values of exactly the fields the
 * patch touched, so relink is undoable like any other edit.
 */
export function updateAssetCommand(assetId: string, patch: AssetPatch): Command {
  let inverse: Command = identityCommand("Undo UpdateAsset");
  const apply = (project: Project): Project => {
    const asset = project.assets.find((a) => a.id === assetId);
    if (asset === undefined) return project;
    const previous: AssetPatch = {};
    if (patch.sourcePath !== undefined) previous.sourcePath = asset.sourcePath;
    if (patch.durationUs !== undefined) previous.durationUs = asset.durationUs;
    if (patch.width !== undefined) previous.width = asset.width;
    if (patch.height !== undefined) previous.height = asset.height;
    if (patch.codec !== undefined) previous.codec = asset.codec ?? null;
    if (patch.fps !== undefined) previous.fps = asset.fps ?? null;
    if (patch.audioChannels !== undefined) previous.audioChannels = asset.audioChannels ?? null;
    if (patch.sampleRate !== undefined) previous.sampleRate = asset.sampleRate ?? null;
    if (patch.fileSizeBytes !== undefined) previous.fileSizeBytes = asset.fileSizeBytes ?? null;
    if (patch.offline !== undefined) previous.offline = asset.offline ?? false;
    if (patch.isSample !== undefined) previous.isSample = asset.isSample ?? false;
    if (Object.keys(previous).length === 0) return project;
    inverse = updateAssetCommand(assetId, previous);
    return produce(project, (draft) => {
      const target = draft.assets.find((a) => a.id === assetId);
      if (target === undefined) return;
      if (patch.sourcePath !== undefined) target.sourcePath = patch.sourcePath;
      if (patch.durationUs !== undefined) target.durationUs = patch.durationUs;
      if (patch.width !== undefined) target.width = patch.width;
      if (patch.height !== undefined) target.height = patch.height;
      if (patch.codec !== undefined) target.codec = patch.codec;
      if (patch.fps !== undefined) target.fps = patch.fps;
      if (patch.audioChannels !== undefined) target.audioChannels = patch.audioChannels;
      if (patch.sampleRate !== undefined) target.sampleRate = patch.sampleRate;
      if (patch.fileSizeBytes !== undefined) target.fileSizeBytes = patch.fileSizeBytes;
      if (patch.offline !== undefined) target.offline = patch.offline;
      if (patch.isSample !== undefined) target.isSample = patch.isSample;
    });
  };
  return makeCommand("UpdateAsset", `Update asset ${assetId}`, apply, () => inverse);
}

// ----------------------------------------------------------------- AddClip

export function addClipCommand(trackId: string, clip: Clip, index?: number): Command {
  let inverse: Command = identityCommand("Undo AddClip");
  const apply = (project: Project): Project => {
    const track = draftTrack(project, trackId);
    if (track === undefined) return project;
    if (track.clips.some((c) => c.id === clip.id)) return project;
    inverse = deleteClipCommand(clip.id);
    return produce(project, (draft) => {
      const target = draftTrack(draft, trackId);
      if (target === undefined) return;
      if (index === undefined || index < 0 || index > target.clips.length) {
        target.clips.push(clip);
      } else {
        target.clips.splice(index, 0, clip);
      }
      target.clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    });
  };
  return makeCommand("AddClip", `Add clip ${clip.name}`, apply, () => inverse);
}

// ------------------------------------------------------------- AddCaptionClips

/**
 * Step 11: add several caption clips to a Text track in ONE history
 * entry, so one auto-caption / import run is one Ctrl+Z. Clips that
 * would overlap an existing clip on the track (or an earlier clip
 * in the same batch) are skipped, never forced in — the caller
 * reports the count. The inverse removes exactly the clips this
 * command added.
 */
export function addCaptionClipsCommand(trackId: string, clips: Clip[]): Command {
  let inverse: Command = identityCommand("Undo AddCaptionClips");
  const apply = (project: Project): Project => {
    const track = draftTrack(project, trackId);
    if (track === undefined || clips.length === 0) return project;
    const fresh = clips.filter(
      (clip) => !track.clips.some((c) => c.id === clip.id),
    );
    if (fresh.length === 0) return project;
    const addedIds = new Set(fresh.map((c) => c.id));
    inverse = makeCommand(
      "RemoveCaptionClips",
      `Undo add ${fresh.length} caption clip(s)`,
      (current) =>
        produce(current, (draft) => {
          const target = draftTrack(draft, trackId);
          if (target === undefined) return;
          target.clips = target.clips.filter((c) => !addedIds.has(c.id));
        }),
      () => addCaptionClipsCommand(trackId, fresh),
    );
    return produce(project, (draft) => {
      const target = draftTrack(draft, trackId);
      if (target === undefined) return;
      for (const clip of fresh) {
        // Skip a clip that would overlap a clip already on the
        // track (including one added earlier in this batch).
        const overlaps = target.clips.some(
          (c) =>
            clip.timelineStartUs < clipEndUs(c) &&
            clipEndUs(clip) > c.timelineStartUs,
        );
        if (overlaps) continue;
        target.clips.push(clip);
      }
      target.clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    });
  };
  return makeCommand(
    "AddCaptionClips",
    `Add ${clips.length} caption clip(s)`,
    apply,
    () => inverse,
  );
}

// --------------------------------------------------------------- MoveClip

export function moveClipCommand(clipId: string, deltaUs: number): Command {
  let inverse: Command = identityCommand("Undo MoveClip");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const { track, clip } = location;
    const { prevEndUs, nextStartUs } = neighboursOf(track, clip);
    const minStart = prevEndUs;
    const maxStart = nextStartUs - clip.timelineDurationUs;
    const newStart = Math.min(
      maxStart,
      Math.max(minStart, clip.timelineStartUs + deltaUs),
    );
    const appliedDelta = newStart - clip.timelineStartUs;
    inverse = moveClipCommand(clipId, -appliedDelta);
    if (appliedDelta === 0) return project;
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.timelineStartUs = newStart;
    });
  };
  return makeCommand("MoveClip", `Move clip ${clipId}`, apply, () => inverse);
}

// --------------------------------------------------------------- TrimClip

export function trimClipCommand(
  clipId: string,
  edge: "left" | "right",
  deltaUs: number,
): Command {
  let inverse: Command = identityCommand("Undo TrimClip");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const { track, clip } = location;
    const { prevEndUs, nextStartUs } = neighboursOf(track, clip);
    let newStart = clip.timelineStartUs;
    let newDuration = clip.timelineDurationUs;
    if (edge === "left") {
      // The left edge cannot move earlier than the clip's source start:
      // sourceInUs must stay >= 0 (trimming left earlier reveals
      // earlier source frames, and there are none before sourceIn 0).
      // Clamping here — instead of clamping sourceInUs at 0 after the
      // fact — keeps the trim exactly invertible: a clamped sourceInUs
      // would lose the delta and break apply-then-invert.
      const minStart = Math.max(prevEndUs, clip.timelineStartUs - clip.sourceInUs);
      const maxStart = clipEndUs(clip) - MIN_CLIP_DURATION_US;
      newStart = Math.min(maxStart, Math.max(minStart, clip.timelineStartUs + deltaUs));
      newDuration = clipEndUs(clip) - newStart;
    } else {
      const end = Math.min(
        nextStartUs,
        Math.max(clip.timelineStartUs + MIN_CLIP_DURATION_US, clipEndUs(clip) + deltaUs),
      );
      newDuration = end - clip.timelineStartUs;
    }
    const appliedDelta =
      edge === "left"
        ? newStart - clip.timelineStartUs
        : newDuration - clip.timelineDurationUs;
    inverse = trimClipCommand(clipId, edge, -appliedDelta);
    if (appliedDelta === 0) return project;
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.timelineStartUs = newStart;
      found.clip.timelineDurationUs = newDuration;
      if (edge === "left") {
        // Trimming the left edge moves the source offset with it so the
        // clip still shows the same source frames at its new start.
        found.clip.sourceInUs = Math.max(0, clip.sourceInUs + appliedDelta);
      }
    });
  };
  return makeCommand("TrimClip", `Trim clip ${clipId}`, apply, () => inverse);
}

// -------------------------------------------------------------- SplitClip

export function splitClipCommand(
  clipId: string,
  atUs: number,
  newClipId: string,
): Command {
  let inverse: Command = identityCommand("Undo SplitClip");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const { clip } = location;
    const leftDuration = atUs - clip.timelineStartUs;
    const rightDuration = clipEndUs(clip) - atUs;
    // Both halves need at least one frame, otherwise this is a no-op.
    if (
      leftDuration < MIN_CLIP_DURATION_US ||
      rightDuration < MIN_CLIP_DURATION_US
    ) {
      return project;
    }
    const rightClip: Clip = {
      ...clip,
      id: newClipId,
      timelineStartUs: atUs,
      timelineDurationUs: rightDuration,
      sourceInUs: clip.sourceInUs + leftDuration,
      keyframes: clip.keyframes
        .filter((k) => k.timeUs >= leftDuration)
        .map((k) => ({ ...k, timeUs: k.timeUs - leftDuration })),
    };
    const leftClip: Clip = {
      ...clip,
      timelineDurationUs: leftDuration,
      keyframes: clip.keyframes.filter((k) => k.timeUs < leftDuration),
    };
    inverse = makeCommand(
      "UnsplitClip",
      `Undo split of ${clipId}`,
      (current) =>
        produce(current, (draft) => {
          const found = draftClipLocation(draft, newClipId);
          if (found === null) return;
          found.track.clips = found.track.clips.filter((c) => c.id !== newClipId);
          const left = draftClipLocation(draft, clipId);
          if (left === null) return;
          left.clip.timelineDurationUs = clip.timelineDurationUs;
          left.clip.keyframes = clip.keyframes;
        }),
      () => splitClipCommand(clipId, atUs, newClipId),
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.track.clips[found.clipIndex] = leftClip;
      found.track.clips.splice(found.clipIndex + 1, 0, rightClip);
    });
  };
  return makeCommand("SplitClip", `Split clip ${clipId}`, apply, () => inverse);
}

// ------------------------------------------------------------- DeleteClip

export function deleteClipCommand(clipId: string): Command {
  let inverse: Command = identityCommand("Undo DeleteClip");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const snapshot: Clip = JSON.parse(JSON.stringify(location.clip)) as Clip;
    inverse = addClipCommand(location.track.id, snapshot, location.clipIndex);
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.track.clips.splice(found.clipIndex, 1);
    });
  };
  return makeCommand("DeleteClip", `Delete clip ${clipId}`, apply, () => inverse);
}

// ----------------------------------------------------------- RippleDelete

export function rippleDeleteCommand(clipId: string): Command {
  let inverse: Command = identityCommand("Undo RippleDelete");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const { track, clip } = location;
    const gap = clip.timelineDurationUs;
    const clipEnd = clipEndUs(clip);
    const shiftedIds = track.clips
      .filter((c) => c.timelineStartUs >= clipEnd)
      .map((c) => c.id);
    const snapshot: Clip = JSON.parse(JSON.stringify(clip)) as Clip;
    const trackId = track.id;
    const clipIndex = location.clipIndex;
    inverse = makeCommand(
      "UnrippleDelete",
      `Undo ripple delete of ${clipId}`,
      (current) =>
        produce(current, (draft) => {
          const target = draftTrack(draft, trackId);
          if (target === undefined) return;
          for (const shiftedId of shiftedIds) {
            const shifted = target.clips.find((c) => c.id === shiftedId);
            if (shifted !== undefined) shifted.timelineStartUs += gap;
          }
          target.clips.splice(clipIndex, 0, snapshot);
          target.clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
        }),
      () => rippleDeleteCommand(clipId),
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.track.clips.splice(found.clipIndex, 1);
      for (const later of found.track.clips) {
        if (later.timelineStartUs >= clipEnd) later.timelineStartUs -= gap;
      }
    });
  };
  return makeCommand("RippleDelete", `Ripple delete clip ${clipId}`, apply, () => inverse);
}

// -------------------------------------------------------- SetClipProperty

export interface ClipPatch {
  name?: string;
  transform?: Partial<Transform>;
  opacity?: number;
  blendMode?: BlendMode;
  sourceInUs?: number;
  // --- Step 10 ---
  speedCurve?: SpeedPoint[];
  reverse?: boolean;
  freezeFrame?: boolean;
  text?: TextStyle;
}

/** The previous values for exactly the fields a patch touched. */
type InversePatch = ClipPatch & { transform?: Transform };

export function setClipPropertyCommand(clipId: string, patch: ClipPatch): Command {
  let inverse: Command = identityCommand("Undo SetClipProperty");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const { clip } = location;
    const previous: InversePatch = {};
    if (patch.name !== undefined) previous.name = clip.name;
    if (patch.opacity !== undefined) previous.opacity = clip.opacity;
    if (patch.blendMode !== undefined) previous.blendMode = clip.blendMode;
    if (patch.sourceInUs !== undefined) previous.sourceInUs = clip.sourceInUs;
    if (patch.transform !== undefined) {
      previous.transform = { ...clip.transform };
    }
    if (patch.speedCurve !== undefined) {
      previous.speedCurve = clip.speedCurve.map((p) => ({ ...p }));
    }
    // reverse / freezeFrame are optional on the clip: capture the
    // raw value (undefined when the clip never had the field) so
    // the inverse deletes the field instead of leaving `false` behind.
    if (patch.reverse !== undefined) previous.reverse = clip.reverse;
    if (patch.freezeFrame !== undefined) previous.freezeFrame = clip.freezeFrame;
    if (patch.text !== undefined) {
      previous.text = clip.text === undefined ? undefined : { ...clip.text };
    }
    const hasChange = Object.keys(previous).length > 0;
    if (!hasChange) return project;
    // The inverse applies the captured previous values. It is a
    // custom command (not a recursive SetClipProperty) because a
    // previous `text` of undefined must DELETE the field — a patch
    // with `text: undefined` means "not touched", so the recursion
    // could never undo adding text to a clip that had none.
    inverse = makeCommand(
      "SetClipProperty",
      `Undo set clip ${clipId} property`,
      (current) =>
        produce(current, (draft) => {
          const found = draftClipLocation(draft, clipId);
          if (found === null) return;
          if (previous.name !== undefined) found.clip.name = previous.name;
          if (previous.opacity !== undefined) found.clip.opacity = previous.opacity;
          if (previous.blendMode !== undefined) found.clip.blendMode = previous.blendMode;
          if (previous.sourceInUs !== undefined) found.clip.sourceInUs = previous.sourceInUs;
          if (previous.transform !== undefined) {
            found.clip.transform = { ...previous.transform };
          }
          if (previous.speedCurve !== undefined) {
            found.clip.speedCurve = previous.speedCurve.map((p) => ({ ...p }));
          }
          if ("reverse" in previous) {
            if (previous.reverse === undefined) delete found.clip.reverse;
            else found.clip.reverse = previous.reverse;
          }
          if ("freezeFrame" in previous) {
            if (previous.freezeFrame === undefined) delete found.clip.freezeFrame;
            else found.clip.freezeFrame = previous.freezeFrame;
          }
          if ("text" in previous) {
            if (previous.text === undefined) delete found.clip.text;
            else found.clip.text = { ...previous.text };
          }
        }),
      () => setClipPropertyCommand(clipId, patch),
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      if (patch.name !== undefined) found.clip.name = patch.name;
      if (patch.opacity !== undefined) {
        found.clip.opacity = Math.min(100, Math.max(0, patch.opacity));
      }
      if (patch.blendMode !== undefined) found.clip.blendMode = patch.blendMode;
      if (patch.sourceInUs !== undefined) {
        found.clip.sourceInUs = Math.max(0, patch.sourceInUs);
      }
      if (patch.transform !== undefined) {
        found.clip.transform = { ...found.clip.transform, ...patch.transform };
      }
      if (patch.speedCurve !== undefined) {
        found.clip.speedCurve = patch.speedCurve
          .map((p) => ({ ...p }))
          .sort((a, b) => a.timeUs - b.timeUs);
      }
      if (patch.reverse !== undefined) found.clip.reverse = patch.reverse;
      if (patch.freezeFrame !== undefined) found.clip.freezeFrame = patch.freezeFrame;
      if (patch.text !== undefined) found.clip.text = { ...patch.text };
    });
  };
  return makeCommand("SetClipProperty", `Set clip ${clipId} property`, apply, () => inverse);
}

// ------------------------------------------------------------- SetKeyframe

export function setKeyframeCommand(clipId: string, keyframe: Keyframe): Command {
  let inverse: Command = identityCommand("Undo SetKeyframe");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const existing = location.clip.keyframes.find(
      (k) => k.property === keyframe.property && k.timeUs === keyframe.timeUs,
    );
    if (existing !== undefined) {
      const previous: Keyframe = { ...existing };
      inverse = setKeyframeCommand(clipId, previous);
    } else {
      inverse = makeCommand(
        "RemoveKeyframe",
        `Undo keyframe on ${clipId}`,
        (current) =>
          produce(current, (draft) => {
            const found = draftClipLocation(draft, clipId);
            if (found === null) return;
            found.clip.keyframes = found.clip.keyframes.filter(
              (k) => !(k.property === keyframe.property && k.timeUs === keyframe.timeUs),
            );
          }),
        () => setKeyframeCommand(clipId, keyframe),
      );
    }
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      const index = found.clip.keyframes.findIndex(
        (k) => k.property === keyframe.property && k.timeUs === keyframe.timeUs,
      );
      if (index === -1) found.clip.keyframes.push({ ...keyframe });
      else found.clip.keyframes[index] = { ...keyframe };
    });
  };
  return makeCommand("SetKeyframe", `Set keyframe on ${clipId}`, apply, () => inverse);
}

// --------------------------------------------------------------- AddEffect

export function addEffectCommand(clipId: string, effect: ClipEffect): Command {
  let inverse: Command = identityCommand("Undo AddEffect");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    if (location.clip.effects.some((e) => e.id === effect.id)) return project;
    const effectId = effect.id;
    inverse = makeCommand(
      "RemoveEffect",
      `Undo add effect on ${clipId}`,
      (current) =>
        produce(current, (draft) => {
          const found = draftClipLocation(draft, clipId);
          if (found === null) return;
          found.clip.effects = found.clip.effects.filter((e) => e.id !== effectId);
        }),
      () => addEffectCommand(clipId, effect),
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.effects.push({ ...effect, params: { ...effect.params } });
    });
  };
  return makeCommand("AddEffect", `Add effect to ${clipId}`, apply, () => inverse);
}

// ---------------------------------------------------------- RemoveKeyframe

/**
 * Step 10: remove one keyframe (property + time). The inverse
 * re-adds exactly that keyframe.
 */
export function removeKeyframeCommand(
  clipId: string,
  property: string,
  timeUs: number,
): Command {
  let inverse: Command = identityCommand("Undo RemoveKeyframe");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const existing = location.clip.keyframes.find(
      (k) => k.property === property && k.timeUs === timeUs,
    );
    if (existing === undefined) return project;
    inverse = setKeyframeCommand(clipId, { ...existing });
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.keyframes = found.clip.keyframes.filter(
        (k) => !(k.property === property && k.timeUs === timeUs),
      );
    });
  };
  return makeCommand("RemoveKeyframe", `Remove keyframe on ${clipId}`, apply, () => inverse);
}

// ------------------------------------------------------------- MoveKeyframe

/**
 * Step 10: move one keyframe to a new time (timeline diamond drag).
 * One command, so one drag is one undo step. Moving onto an
 * existing keyframe for the same property replaces it.
 */
export function moveKeyframeCommand(
  clipId: string,
  property: string,
  fromTimeUs: number,
  toTimeUs: number,
): Command {
  let inverse: Command = identityCommand("Undo MoveKeyframe");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const existing = location.clip.keyframes.find(
      (k) => k.property === property && k.timeUs === fromTimeUs,
    );
    if (existing === undefined || fromTimeUs === toTimeUs) return project;
    const moved: Keyframe = { ...existing, timeUs: toTimeUs };
    const replaced = location.clip.keyframes.find(
      (k) => k.property === property && k.timeUs === toTimeUs,
    );
    inverse = makeCommand(
      "MoveKeyframe",
      `Undo move keyframe on ${clipId}`,
      (current) =>
        produce(current, (draft) => {
          const found = draftClipLocation(draft, clipId);
          if (found === null) return;
          // Drop the moved keyframe, then restore the original and
          // (when the move replaced one) the keyframe it replaced.
          found.clip.keyframes = found.clip.keyframes.filter(
            (k) => !(k.property === property && k.timeUs === toTimeUs),
          );
          found.clip.keyframes.push({ ...existing });
          if (replaced !== undefined) {
            found.clip.keyframes.push({ ...replaced });
          }
        }),
      () => moveKeyframeCommand(clipId, property, fromTimeUs, toTimeUs),
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.keyframes = found.clip.keyframes.filter(
        (k) => !(k.property === property && k.timeUs === toTimeUs),
      );
      const index = found.clip.keyframes.findIndex(
        (k) => k.property === property && k.timeUs === fromTimeUs,
      );
      if (index === -1) return;
      found.clip.keyframes[index] = moved;
    });
  };
  return makeCommand("MoveKeyframe", `Move keyframe on ${clipId}`, apply, () => inverse);
}

// ------------------------------------------- ReplaceClipKeyframes (animation presets)

/**
 * Fix round 4: replace a clip's keyframes for the given properties
 * inside [spanStartUs, spanEndUs] with `next` — one command, so one
 * undo step. This is what applying (or removing) an animation
 * preset dispatches: the preset's resolved keyframes replace
 * whatever the clip had in that span, and the inverse restores the
 * previous keyframes exactly. Passing an empty `next` removes the
 * span's keyframes (toggle a preset off).
 */
export function replaceClipKeyframesCommand(
  clipId: string,
  label: string,
  properties: string[],
  spanStartUs: number,
  spanEndUs: number,
  next: Keyframe[],
): Command {
  let inverse: Command = identityCommand(`Undo ${label}`);
  const inSpan = (k: Keyframe): boolean =>
    properties.includes(k.property) && k.timeUs >= spanStartUs && k.timeUs <= spanEndUs;
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const previous: Keyframe[] = location.clip.keyframes
      .filter(inSpan)
      .map((k) => ({ ...k, curve: k.curve }));
    inverse = replaceClipKeyframesCommand(
      clipId,
      `Undo ${label}`,
      properties,
      spanStartUs,
      spanEndUs,
      previous,
    );
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      const kept = found.clip.keyframes.filter((k) => !inSpan(k));
      for (const kf of next) {
        const index = kept.findIndex(
          (k) => k.property === kf.property && k.timeUs === kf.timeUs,
        );
        if (index === -1) kept.push({ ...kf });
        else kept[index] = { ...kf };
      }
      found.clip.keyframes = kept.sort((a, b) => a.timeUs - b.timeUs);
    });
  };
  return makeCommand("ReplaceClipKeyframes", label, apply, () => inverse);
}

// ------------------------------------------------------------- RemoveEffect

/** Step 10: remove an effect from a clip (inverse re-adds it). */
export function removeEffectCommand(clipId: string, effectId: string): Command {
  let inverse: Command = identityCommand("Undo RemoveEffect");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const existing = location.clip.effects.find((e) => e.id === effectId);
    if (existing === undefined) return project;
    inverse = addEffectCommand(clipId, {
      ...existing,
      params: { ...existing.params },
    });
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      found.clip.effects = found.clip.effects.filter((e) => e.id !== effectId);
    });
  };
  return makeCommand("RemoveEffect", `Remove effect from ${clipId}`, apply, () => inverse);
}

// ------------------------------------------------------------- UpdateEffect

/**
 * Step 10: replace an effect's params (e.g. adjustment sliders).
 * The inverse restores the previous params exactly.
 */
export function updateEffectCommand(
  clipId: string,
  effectId: string,
  params: Record<string, number | string | boolean>,
): Command {
  let inverse: Command = identityCommand("Undo UpdateEffect");
  const apply = (project: Project): Project => {
    const location = draftClipLocation(project, clipId);
    if (location === null) return project;
    const existing = location.clip.effects.find((e) => e.id === effectId);
    if (existing === undefined) return project;
    inverse = updateEffectCommand(clipId, effectId, { ...existing.params });
    return produce(project, (draft) => {
      const found = draftClipLocation(draft, clipId);
      if (found === null) return;
      const target = found.clip.effects.find((e) => e.id === effectId);
      if (target === undefined) return;
      target.params = { ...params };
    });
  };
  return makeCommand("UpdateEffect", `Update effect on ${clipId}`, apply, () => inverse);
}

// ------------------------------------------------------------ AddTransition

/** Step 10: add a transition between two clips (inverse removes it). */
export function addTransitionCommand(transition: Transition): Command {
  let inverse: Command = identityCommand("Undo AddTransition");
  const apply = (project: Project): Project => {
    if (projectTransitions(project).some((t) => t.id === transition.id)) {
      return project;
    }
    const left = findClipLocation(project, transition.leftClipId);
    const right = findClipLocation(project, transition.rightClipId);
    if (left === null || right === null) return project;
    if (left.track.id !== right.track.id) return project;
    if (transition.durationUs < 1) return project;
    // The inverse restores the exact previous `transitions` value
    // (or deletes the field when the project predates Step 10), so
    // undoing an add returns the byte-identical original project.
    const previousTransitions =
      project.transitions === undefined
        ? undefined
        : (JSON.parse(JSON.stringify(project.transitions)) as Transition[]);
    inverse = makeCommand(
      "RemoveTransition",
      `Undo add ${transition.shaderId} transition`,
      (current) =>
        produce(current, (draft) => {
          if (previousTransitions === undefined) {
            delete draft.transitions;
          } else {
            draft.transitions = previousTransitions.map((t) => ({
              ...t,
              params: { ...t.params },
            }));
          }
        }),
      () => addTransitionCommand(transition),
    );
    return produce(project, (draft) => {
      if (draft.transitions === undefined) draft.transitions = [];
      draft.transitions.push({
        ...transition,
        params: { ...transition.params },
      });
    });
  };
  return makeCommand(
    "AddTransition",
    `Add ${transition.shaderId} transition`,
    apply,
    () => inverse,
  );
}

// --------------------------------------------------------- RemoveTransition

/** Step 10: remove a transition (inverse re-adds it). */
export function removeTransitionCommand(transitionId: string): Command {
  let inverse: Command = identityCommand("Undo RemoveTransition");
  const apply = (project: Project): Project => {
    const existing = projectTransitions(project).find((t) => t.id === transitionId);
    if (existing === undefined) return project;
    inverse = addTransitionCommand({
      ...existing,
      params: { ...existing.params },
    });
    return produce(project, (draft) => {
      draft.transitions = (draft.transitions ?? []).filter((t) => t.id !== transitionId);
    });
  };
  return makeCommand("RemoveTransition", `Remove transition`, apply, () => inverse);
}

// --------------------------------------------------------- UpdateTransition

/** Step 10: change a transition's duration (inverse restores it). */
export function updateTransitionCommand(
  transitionId: string,
  durationUs: number,
): Command {
  let inverse: Command = identityCommand("Undo UpdateTransition");
  const apply = (project: Project): Project => {
    const existing = projectTransitions(project).find((t) => t.id === transitionId);
    if (existing === undefined || durationUs < 1) return project;
    inverse = updateTransitionCommand(transitionId, existing.durationUs);
    return produce(project, (draft) => {
      const target = (draft.transitions ?? []).find((t) => t.id === transitionId);
      if (target === undefined) return;
      target.durationUs = durationUs;
    });
  };
  return makeCommand("UpdateTransition", `Update transition`, apply, () => inverse);
}
