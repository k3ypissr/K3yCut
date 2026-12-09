/**
 * `.k3y` project files (Step 5, web-only).
 *
 * A `.k3y` file is the project's JSON, nothing else: the `Project`
 * object from `src/project/types.ts` serialised with
 * `JSON.stringify`. The file carries `schemaVersion` (spec §4 rule 2:
 * a project is a JSON file with a `schema_version`); opening a file
 * parses it and runs the same structural + invariant validation as
 * the in-memory model, so a bad file is rejected with a human-readable
 * error instead of corrupting the store.
 *
 * Web adaptations (spec §5 Step 5): there are no native dialogs in
 * the browser build. Save / Save As download the JSON through a Blob
 * URL (the browser's own download), and Open reads a file the user
 * picks with an `<input type="file">`. No Tauri, no filesystem access.
 *
 * Serialisation is deterministic: `serializeProject` is plain
 * `JSON.stringify` over the project's own key order, and every code
 * path that builds a project (seed, commands via immer, JSON
 * round-trip) preserves that order — so
 * `serializeProject(parseProjectFile(serializeProject(p)))` is
 * byte-identical to `serializeProject(p)`, which is what the
 * round-trip test asserts and what makes the store's saved-snapshot
 * dirty check (see `store.ts`) exact.
 */

import {
  BLEND_MODES,
  SCHEMA_VERSION,
} from "./types";
import type {
  Asset,
  Clip,
  Project,
  Track,
  TrackKind,
} from "./types";
import { validateProject } from "./validate";

/** The `.k3y` file extension, including the dot. */
export const PROJECT_FILE_EXTENSION = ".k3y";

/** Serialise a project to its `.k3y` file text. */
export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export type ParseProjectResult =
  | { ok: true; project: Project }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIntegerUs(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

const TRACK_KINDS: TrackKind[] = ["Video", "Audio", "Text", "Effect"];
const MEDIA_TYPES = ["video", "audio", "image"];

/**
 * Validate an unknown parsed-JSON value as a `Project`. Returns the
 * first problem found, or the project when it checks out. This is the
 * single validation path for both `.k3y` files (`parseProjectFile`)
 * and autosave records (`autosave.ts`).
 */
export function validateProjectData(data: unknown): ParseProjectResult {
  if (!isRecord(data)) {
    return { ok: false, error: "Project file must contain a JSON object" };
  }
  if (data.schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false,
      error:
        typeof data.schemaVersion === "number"
          ? `Unsupported schema version ${data.schemaVersion} (this build reads version ${SCHEMA_VERSION})`
          : `Missing schemaVersion (this build reads version ${SCHEMA_VERSION})`,
    };
  }
  if (typeof data.id !== "string" || data.id.length === 0) {
    return { ok: false, error: "Project is missing a string id" };
  }
  if (typeof data.name !== "string") {
    return { ok: false, error: "Project is missing a string name" };
  }
  if (!isRecord(data.canvas)) {
    return { ok: false, error: "Project is missing its canvas" };
  }
  const { width, height, fps } = data.canvas;
  if (!isFiniteNumber(width) || width <= 0 || !isFiniteNumber(height) || height <= 0) {
    return { ok: false, error: "Project canvas needs a positive width and height" };
  }
  if (!isFiniteNumber(fps) || fps <= 0) {
    return { ok: false, error: "Project canvas needs a positive fps" };
  }
  if (!Array.isArray(data.assets)) {
    return { ok: false, error: "Project is missing its assets list" };
  }
  if (!Array.isArray(data.tracks)) {
    return { ok: false, error: "Project is missing its tracks list" };
  }

  for (const rawAsset of data.assets as unknown[]) {
    const asset = rawAsset as Partial<Asset>;
    if (!isRecord(rawAsset) || typeof asset.id !== "string" || asset.id.length === 0) {
      return { ok: false, error: "An asset is missing a string id" };
    }
    if (typeof asset.sourcePath !== "string") {
      return { ok: false, error: `Asset ${asset.id} is missing a source path` };
    }
    if (asset.sha256 !== null && typeof asset.sha256 !== "string") {
      return { ok: false, error: `Asset ${asset.id} has a bad sha256` };
    }
    if (typeof asset.mediaType !== "string" || !MEDIA_TYPES.includes(asset.mediaType)) {
      return { ok: false, error: `Asset ${asset.id} has an unknown media type` };
    }
    if (!isIntegerUs(asset.durationUs) || (asset.durationUs ?? 0) < 0) {
      return { ok: false, error: `Asset ${asset.id} has a bad duration` };
    }
    if (asset.width !== null && !isFiniteNumber(asset.width)) {
      return { ok: false, error: `Asset ${asset.id} has a bad width` };
    }
    if (asset.height !== null && !isFiniteNumber(asset.height)) {
      return { ok: false, error: `Asset ${asset.id} has a bad height` };
    }
    if (asset.proxyPath !== null && typeof asset.proxyPath !== "string") {
      return { ok: false, error: `Asset ${asset.id} has a bad proxy path` };
    }
    if (asset.waveformCacheKey !== null && typeof asset.waveformCacheKey !== "string") {
      return { ok: false, error: `Asset ${asset.id} has a bad waveform cache key` };
    }
    // Step 6 fields are optional: Step 5 files predate them and must
    // still parse. When present they must have the right shape.
    if (asset.codec !== undefined && asset.codec !== null && typeof asset.codec !== "string") {
      return { ok: false, error: `Asset ${asset.id} has a bad codec` };
    }
    if (asset.fps !== undefined && asset.fps !== null && (!isFiniteNumber(asset.fps) || asset.fps <= 0)) {
      return { ok: false, error: `Asset ${asset.id} has a bad fps` };
    }
    if (asset.audioChannels !== undefined && asset.audioChannels !== null && (!Number.isInteger(asset.audioChannels) || asset.audioChannels <= 0)) {
      return { ok: false, error: `Asset ${asset.id} has a bad audio channel count` };
    }
    if (asset.sampleRate !== undefined && asset.sampleRate !== null && (!isFiniteNumber(asset.sampleRate) || asset.sampleRate <= 0)) {
      return { ok: false, error: `Asset ${asset.id} has a bad sample rate` };
    }
    if (asset.fileSizeBytes !== undefined && asset.fileSizeBytes !== null && (!Number.isInteger(asset.fileSizeBytes) || asset.fileSizeBytes < 0)) {
      return { ok: false, error: `Asset ${asset.id} has a bad file size` };
    }
    if (asset.offline !== undefined && typeof asset.offline !== "boolean") {
      return { ok: false, error: `Asset ${asset.id} has a bad offline flag` };
    }
    if (asset.isSample !== undefined && typeof asset.isSample !== "boolean") {
      return { ok: false, error: `Asset ${asset.id} has a bad sample flag` };
    }
  }

  for (const rawTrack of data.tracks as unknown[]) {
    const track = rawTrack as Partial<Track>;
    if (!isRecord(rawTrack) || typeof track.id !== "string" || track.id.length === 0) {
      return { ok: false, error: "A track is missing a string id" };
    }
    if (typeof track.kind !== "string" || !TRACK_KINDS.includes(track.kind as TrackKind)) {
      return { ok: false, error: `Track ${track.id} has an unknown kind` };
    }
    if (typeof track.label !== "string") {
      return { ok: false, error: `Track ${track.id} is missing a label` };
    }
    if (!isFiniteNumber(track.zIndex)) {
      return { ok: false, error: `Track ${track.id} has a bad z-index` };
    }
    if (
      typeof track.muted !== "boolean" ||
      typeof track.locked !== "boolean" ||
      typeof track.visible !== "boolean"
    ) {
      return { ok: false, error: `Track ${track.id} has bad flags` };
    }
    if (!Array.isArray(track.clips)) {
      return { ok: false, error: `Track ${track.id} is missing its clips list` };
    }
    for (const rawClip of track.clips as unknown[]) {
      const clip = rawClip as Partial<Clip>;
      if (!isRecord(rawClip) || typeof clip.id !== "string" || clip.id.length === 0) {
        return { ok: false, error: `A clip on track ${track.id} is missing a string id` };
      }
      if (clip.assetId !== null && typeof clip.assetId !== "string") {
        return { ok: false, error: `Clip ${clip.id} has a bad asset id` };
      }
      if (typeof clip.name !== "string") {
        return { ok: false, error: `Clip ${clip.id} is missing a name` };
      }
      if (
        !isIntegerUs(clip.timelineStartUs) ||
        !isIntegerUs(clip.timelineDurationUs) ||
        !isIntegerUs(clip.sourceInUs)
      ) {
        return { ok: false, error: `Clip ${clip.id} has non-integer times` };
      }
      if (!Array.isArray(clip.speedCurve)) {
        return { ok: false, error: `Clip ${clip.id} is missing its speed curve` };
      }
      if (!isRecord(clip.transform)) {
        return { ok: false, error: `Clip ${clip.id} is missing its transform` };
      }
      const { x, y, scale, rotation, anchorX, anchorY } = clip.transform as Record<
        string,
        unknown
      >;
      if (
        !isFiniteNumber(x) ||
        !isFiniteNumber(y) ||
        !isFiniteNumber(scale) ||
        !isFiniteNumber(rotation) ||
        !isFiniteNumber(anchorX) ||
        !isFiniteNumber(anchorY)
      ) {
        return { ok: false, error: `Clip ${clip.id} has a bad transform` };
      }
      if (!isFiniteNumber(clip.opacity)) {
        return { ok: false, error: `Clip ${clip.id} has a bad opacity` };
      }
      if (
        typeof clip.blendMode !== "string" ||
        !BLEND_MODES.includes(clip.blendMode as (typeof BLEND_MODES)[number])
      ) {
        return { ok: false, error: `Clip ${clip.id} has an unknown blend mode` };
      }
      if (!Array.isArray(clip.effects) || !Array.isArray(clip.keyframes)) {
        return { ok: false, error: `Clip ${clip.id} is missing effects or keyframes` };
      }
      if (!isFiniteNumber(clip.seed)) {
        return { ok: false, error: `Clip ${clip.id} is missing its seed` };
      }
      // Step 11: the caption flag is optional; when present it must
      // be a boolean (Step 5–10 files predate it and still parse).
      if (clip.caption !== undefined && typeof clip.caption !== "boolean") {
        return { ok: false, error: `Clip ${clip.id} has a bad caption flag` };
      }
    }
  }

  const project = data as unknown as Project;
  const invariantProblems = validateProject(project);
  if (invariantProblems.length > 0) {
    return { ok: false, error: invariantProblems[0] ?? "Project breaks an invariant" };
  }
  return { ok: true, project };
}

/** Parse `.k3y` file text into a project, rejecting bad files. */
export function parseProjectFile(text: string): ParseProjectResult {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, error: "File is not valid JSON" };
  }
  return validateProjectData(data);
}

/**
 * File name for a project download: the project name with
 * filename-illegal characters replaced, plus `.k3y`. Falls back to
 * "Untitled Project.k3y" when the name sanitises to nothing.
 */
export function projectFileName(project: Project): string {
  const cleaned = project.name
    // Control characters are illegal in file names, so they are replaced too.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  const base = cleaned.length > 0 ? cleaned : "Untitled Project";
  return `${base}${PROJECT_FILE_EXTENSION}`;
}

/**
 * Download a project as a `.k3y` file in the browser: Blob URL +
 * an anchor click (the browser's own download — no native dialog).
 * The anchor is added to the document because some browsers ignore
 * clicks on detached anchors.
 */
export function downloadProjectFile(project: Project, fileName: string): void {
  const text = serializeProject(project);
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Read a picked file as text (File → Open, Step 5). Uses FileReader
 * rather than `File.text()` so it also works in jsdom, where the
 * Blob text helpers are not implemented.
 */
export function readFileText(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () =>
      reject(reader.error ?? new Error(`Could not read ${file.name}`));
    reader.readAsText(file);
  });
}
