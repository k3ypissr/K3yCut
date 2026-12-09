/**
 * Import orchestration (Steps 6–7).
 *
 * `importMediaFiles` probes each picked/dropped file in turn and
 * registers the ones that probe cleanly; files that are unsupported
 * or unreadable are reported in `skipped` with the reason instead of
 * failing the whole import. The caller dispatches one
 * `addAssetsCommand` for the imported batch (one undo step) and shows
 * a toast for the skipped ones.
 *
 * Step 7: every imported file is also persisted to the IndexedDB
 * media cache (`mediaCache.putSourceBlob`), so the import survives a
 * reload — the App restores it on load (`restoreMediaCache`) and
 * starts background indexing (thumbnails / waveform / proxy) for the
 * returned files. Persisting never fails the import: a cache write
 * error is recorded on the result as `cacheError` and the import
 * still succeeds session-only, exactly as in Step 6.
 *
 * `relinkMediaFile` probes a replacement file for one offline asset
 * and returns the metadata patch for `updateAssetCommand` — it never
 * touches the store itself, so Relink stays undoable through the
 * command the caller dispatches. It also persists the replacement
 * blob, so a relinked asset stays online across reloads too.
 */

import type { AssetPatch } from "../project/commands";
import type { Asset } from "../project/types";
import { mediaCache } from "./cache";
import { buildImportedAsset, probeMediaFile } from "./metadata";
import type { ProbeDeps, ProbedMedia } from "./metadata";
import { registerImportedFile } from "./registry";

export interface SkippedFile {
  name: string;
  reason: string;
}

export interface ImportResult {
  imported: Asset[];
  skipped: SkippedFile[];
  /** The picked File per imported asset id (for indexing + caching). */
  filesByAssetId: Map<string, File>;
  /** Set when the IndexedDB write failed — the import still succeeded, session-only. */
  cacheError?: string;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Unknown error";
}

/** Persist one imported file's bytes; returns the error or null. */
async function persistSourceBlob(asset: Asset, file: File): Promise<string | null> {
  try {
    await mediaCache.putSourceBlob(asset.id, file, file.name, file.type);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

/** Probe + register each file; unsupported/unreadable files are skipped. */
export async function importMediaFiles(
  files: Iterable<File>,
  deps: ProbeDeps = {},
): Promise<ImportResult> {
  const imported: Asset[] = [];
  const skipped: SkippedFile[] = [];
  const filesByAssetId = new Map<string, File>();
  let cacheError: string | undefined;
  for (const file of files) {
    try {
      const probed = await probeMediaFile(file, deps);
      const asset = buildImportedAsset(file, probed);
      registerImportedFile(asset.id, file);
      filesByAssetId.set(asset.id, file);
      const persistError = await persistSourceBlob(asset, file);
      if (persistError !== null && cacheError === undefined) {
        cacheError = persistError;
      }
      imported.push(asset);
    } catch (error) {
      skipped.push({ name: file.name, reason: errorMessage(error) });
    }
  }
  return { imported, skipped, filesByAssetId, cacheError };
}

/**
 * Probe a replacement file for an offline asset. Returns the patch
 * for `updateAssetCommand` plus the probed metadata, or throws the
 * probe error (the caller shows it as a toast).
 */
export async function relinkMediaFile(
  asset: Asset,
  file: File,
  deps: ProbeDeps = {},
): Promise<{ patch: AssetPatch; probed: ProbedMedia }> {
  const probed = await probeMediaFile(file, deps);
  const replacement = buildImportedAsset(file, probed, asset.id);
  registerImportedFile(asset.id, file);
  await persistSourceBlob(replacement, file).catch(() => undefined);
  const patch: AssetPatch = {
    sourcePath: replacement.sourcePath,
    durationUs: replacement.durationUs,
    width: replacement.width,
    height: replacement.height,
    codec: replacement.codec,
    fps: replacement.fps,
    audioChannels: replacement.audioChannels,
    sampleRate: replacement.sampleRate,
    fileSizeBytes: replacement.fileSizeBytes,
    offline: false,
    isSample: false,
  };
  return { patch, probed };
}
