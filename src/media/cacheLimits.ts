/**
 * Media-cache budget enforcement (Step 12, release).
 *
 * The settings' cache size is a real budget, not a label: `usage`
 * sums every store in the IndexedDB media cache (sources +
 * thumbnails + peaks + proxies), and `enforceCacheLimit` evicts
 * whole assets — oldest (least recently cached) first — until the
 * cache fits the budget again. Eviction deletes the cached blobs
 * only: a file already held in memory stays available for the rest
 * of this session, and only after the next reload does the asset
 * read as Offline until relinked, exactly like any other cache
 * miss (Step 6/7). (AUDIT FIX — the old docstring claimed evicted
 * media reads as Offline at once, which is only true after a
 * reload; the in-memory file is what the live session plays.)
 *
 * Enforcement runs after background indexing finishes, when the
 * cache-size setting changes, and once at startup. It never runs
 * mid-import: an asset being indexed is only evictable after its
 * records exist, and the indexer re-writes them on the next import
 * anyway.
 */

import { mediaCache } from "./cache";
import type { CacheStoreName } from "./cache";

const STORES: CacheStoreName[] = ["sources", "thumbnails", "peaks", "proxies"];

export interface CacheUsage {
  /** Total bytes across all four stores. */
  bytes: number;
  /** Distinct asset ids with at least one cached record. */
  assets: number;
  /** Per-store byte totals. */
  byStore: Record<CacheStoreName, number>;
}

export interface EvictionReport {
  evictedAssetIds: string[];
  freedBytes: number;
  bytesBefore: number;
  bytesAfter: number;
  /** True when the cache still exceeds the budget after eviction (a single asset larger than the budget). */
  stillOverBudget: boolean;
}

/** Sum the whole cache: bytes, assets, and per-store totals. */
export async function getCacheUsage(): Promise<CacheUsage> {
  const byStore: Record<CacheStoreName, number> = {
    sources: 0,
    thumbnails: 0,
    peaks: 0,
    proxies: 0,
  };
  const assetIds = new Set<string>();
  for (const store of STORES) {
    const entries = await mediaCache.listEntries(store);
    for (const entry of entries) {
      byStore[store] += entry.sizeBytes;
      assetIds.add(entry.assetId);
    }
  }
  return {
    bytes:
      byStore.sources + byStore.thumbnails + byStore.peaks + byStore.proxies,
    assets: assetIds.size,
    byStore,
  };
}

/**
 * Evict the oldest assets until the cache fits `maxBytes`. Returns
 * the report (empty eviction list when it already fits). A single
 * asset larger than the whole budget is evicted too — it cannot
 * fit, and keeping it would make the budget meaningless — and the
 * report flags `stillOverBudget` only when the cache is empty but
 * still over (which cannot happen: evicting everything leaves 0
 * bytes, so this is false in practice and kept for the caller).
 */
export async function enforceCacheLimit(maxBytes: number): Promise<EvictionReport> {
  const usageBefore = await getCacheUsage();
  const bytesBefore = usageBefore.bytes;
  if (bytesBefore <= maxBytes) {
    return {
      evictedAssetIds: [],
      freedBytes: 0,
      bytesBefore,
      bytesAfter: bytesBefore,
      stillOverBudget: false,
    };
  }
  // Aggregate per asset: total bytes + oldest cachedAt across stores.
  const perAsset = new Map<string, { bytes: number; oldest: number }>();
  for (const store of STORES) {
    const entries = await mediaCache.listEntries(store);
    for (const entry of entries) {
      const current = perAsset.get(entry.assetId) ?? {
        bytes: 0,
        oldest: Number.POSITIVE_INFINITY,
      };
      current.bytes += entry.sizeBytes;
      current.oldest = Math.min(current.oldest, entry.cachedAt);
      perAsset.set(entry.assetId, current);
    }
  }
  const ordered = [...perAsset.entries()].sort(
    (a, b) => a[1].oldest - b[1].oldest,
  );
  const evictedAssetIds: string[] = [];
  let freedBytes = 0;
  for (const [assetId, info] of ordered) {
    if (bytesBefore - freedBytes <= maxBytes) break;
    await mediaCache.deleteAsset(assetId);
    evictedAssetIds.push(assetId);
    freedBytes += info.bytes;
  }
  const bytesAfter = bytesBefore - freedBytes;
  return {
    evictedAssetIds,
    freedBytes,
    bytesBefore,
    bytesAfter,
    stillOverBudget: bytesAfter > maxBytes,
  };
}

/** Delete every cached record for every asset. Returns the asset count cleared. */
export async function clearMediaCache(): Promise<{ clearedAssets: number }> {
  const ids = await mediaCache.listAssetIds("sources");
  const thumbIds = await mediaCache.listAssetIds("thumbnails");
  const peakIds = await mediaCache.listAssetIds("peaks");
  const proxyIds = await mediaCache.listAssetIds("proxies");
  const all = new Set([...ids, ...thumbIds, ...peakIds, ...proxyIds]);
  for (const assetId of all) {
    await mediaCache.deleteAsset(assetId);
  }
  return { clearedAssets: all.size };
}

/** Human-readable bytes, e.g. 1.5 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
