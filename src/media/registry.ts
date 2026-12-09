/**
 * Registry of imported source files (Steps 6–7, web-only).
 *
 * Imported media is held as browser `File` objects + object URLs in
 * this module-level map. Since Step 7 the file bytes are *also*
 * persisted in IndexedDB (`src/media/cache.ts`, written by
 * `import.ts`), and `restoreMediaCache` (`src/media/indexer.ts`)
 * re-registers them here after a reload — so an import is no longer
 * session-only when the cache holds it. When the cache has no blob
 * for an asset (cache miss, eviction, or a `.k3y` opened on a fresh
 * browser), the asset reads as offline exactly as in Step 6 and the
 * Project panel offers Relink.
 *
 * A saved `.k3y` still keeps the asset's metadata only, never the
 * file bytes; localStorage autosaves are JSON too. `isAssetOffline`
 * is derived from whether a file is held here, never from a stored
 * flag alone.
 *
 * jsdom has no `URL.createObjectURL`, so registration degrades to a
 * `blob:` placeholder URL there — the registry still tracks the File,
 * which is what availability checks use.
 */

import type { Asset } from "../project/types";

export interface RegisteredFile {
  file: File;
  objectUrl: string;
}

const entries = new Map<string, RegisteredFile>();

function createObjectUrl(assetId: string, file: File): string {
  try {
    return URL.createObjectURL(file);
  } catch {
    return `blob:k3ycut-${assetId}`;
  }
}

/** Hold a picked file for an asset id; returns its object URL. */
export function registerImportedFile(assetId: string, file: File): string {
  const previous = entries.get(assetId);
  if (previous !== undefined) revokeImportedFile(assetId);
  const objectUrl = createObjectUrl(assetId, file);
  entries.set(assetId, { file, objectUrl });
  return objectUrl;
}

/**
 * Hold a blob restored from the IndexedDB cache for an asset id
 * (Step 7): the blob is wrapped in a File with its original name and
 * MIME type so the rest of the registry API works unchanged.
 */
export function registerImportedBlob(
  assetId: string,
  blob: Blob,
  name: string,
  type: string,
): string {
  return registerImportedFile(assetId, new File([blob], name, { type }));
}

export function getImportedFile(assetId: string): File | undefined {
  return entries.get(assetId)?.file;
}

export function getImportedObjectUrl(assetId: string): string | undefined {
  return entries.get(assetId)?.objectUrl;
}

export function hasImportedFile(assetId: string): boolean {
  return entries.has(assetId);
}

/** Drop an asset's file (e.g. when its import is undone). */
export function revokeImportedFile(assetId: string): void {
  const entry = entries.get(assetId);
  if (entry === undefined) return;
  entries.delete(assetId);
  try {
    URL.revokeObjectURL(entry.objectUrl);
  } catch {
    // Revoking is best-effort cleanup only.
  }
}

/** Test helper / full reset: drop every held file. */
export function clearImportedFiles(): void {
  for (const assetId of [...entries.keys()]) revokeImportedFile(assetId);
}

/**
 * An asset is offline when it is a real import whose source file is
 * not held in this session. Sample assets (the 6 seed items) are
 * never offline — they are labelled "Sample" instead and have no
 * real file to lose.
 */
export function isAssetOffline(asset: Asset): boolean {
  if (asset.isSample === true) return false;
  if (asset.offline === true) return true;
  return !hasImportedFile(asset.id);
}

/** True when the asset can be previewed/played from a held file. */
export function isAssetAvailable(asset: Asset): boolean {
  if (asset.isSample === true) return true;
  return hasImportedFile(asset.id);
}
