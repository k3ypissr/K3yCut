/**
 * Media cache (Step 7, web-only) — IndexedDB persistence for imported
 * media and everything the indexer generates from it.
 *
 * Spec §5 Step 7 (web adaptation): the spec's SQLite cache becomes
 * IndexedDB in the browser. Four object stores, all keyed by asset id:
 *
 * - `sources`: the imported source file itself (Blob + name + MIME
 *   type), so an import survives a reload — this fixes Step 6's
 *   session-only limit. A saved `.k3y` still keeps metadata only;
 *   the bytes live here, in the browser's own storage, never in the
 *   project file.
 * - `thumbnails`: the 96px filmstrip frames (JPEG blobs per frame).
 * - `peaks`: waveform peak arrays (plain numbers, not audio data).
 * - `proxies`: the 720p preview proxy (one downscaled JPEG frame —
 *   a *preview proxy*, not a re-encoded video; see `proxy.ts`).
 *
 * The cache is behind a small `MediaCacheBackend` interface so tests
 * can use the in-memory backend (`createMemoryBackend`) and the app
 * falls back to it when IndexedDB is unavailable (jsdom, private
 * mode, or a denied database) instead of breaking the import. Every
 * method is async and never throws for a missing entry — it returns
 * null / an empty list. A failed *write* is reported to the caller
 * (the indexer logs it and keeps going: the in-memory copy still
 * works for the session, only the reload persistence is lost).
 *
 * Storage note: IndexedDB has no fixed quota in the spec — browsers
 * grant it from the origin's storage pool and may evict it under
 * pressure. Very large libraries can therefore lose cached blobs;
 * Relink always works as the fallback, exactly as in Step 6.
 */

export interface CachedSource {
  blob: Blob;
  name: string;
  type: string;
}

export interface CachedThumbFrame {
  /** Source time of the frame, integer microseconds. */
  timeUs: number;
  blob: Blob;
}

export interface CachedPeaks {
  /** Peak values in [0, 1], one per bucket. */
  peaks: number[];
  peakCount: number;
  durationUs: number;
}

export interface CachedProxy {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Per-entry size + age metadata (Step 12). Every stored record
 * carries `cachedAt` (ms epoch, first write) and `sizeBytes` so the
 * cache budget (src/media/cacheLimits.ts) can sum usage and evict
 * the oldest assets first. Records written before Step 12 have
 * neither: readers treat them as `cachedAt: 0` (oldest — evicted
 * first) and derive the size from the stored blob(s).
 */
export interface CacheEntryMeta {
  assetId: string;
  sizeBytes: number;
  cachedAt: number;
}

export type CacheStoreName = "sources" | "thumbnails" | "peaks" | "proxies";

export interface MediaCacheBackend {
  putSourceBlob(assetId: string, blob: Blob, name: string, type: string): Promise<void>;
  getSourceBlob(assetId: string): Promise<CachedSource | null>;
  putThumbnails(assetId: string, frames: CachedThumbFrame[]): Promise<void>;
  getThumbnails(assetId: string): Promise<CachedThumbFrame[] | null>;
  putPeaks(assetId: string, peaks: CachedPeaks): Promise<void>;
  getPeaks(assetId: string): Promise<CachedPeaks | null>;
  putProxy(assetId: string, proxy: CachedProxy): Promise<void>;
  getProxy(assetId: string): Promise<CachedProxy | null>;
  deleteAsset(assetId: string): Promise<void>;
  listAssetIds(store: CacheStoreName): Promise<string[]>;
  /** Size + age of every entry in one store (Step 12, cache budget). */
  listEntries(store: CacheStoreName): Promise<CacheEntryMeta[]>;
}

export const MEDIA_CACHE_DB_NAME = "k3ycut-media-cache";
export const MEDIA_CACHE_DB_VERSION = 1;

const STORE_NAMES = ["sources", "thumbnails", "peaks", "proxies"] as const;
type StoreName = (typeof STORE_NAMES)[number];

/** In-memory backend: the test double, and the fallback when IndexedDB is unavailable. */
export function createMemoryBackend(): MediaCacheBackend {
  const sources = new Map<string, CachedSource>();
  const thumbnails = new Map<string, CachedThumbFrame[]>();
  const peaks = new Map<string, CachedPeaks>();
  const proxies = new Map<string, CachedProxy>();
  // Step 12: per-entry size + first-cached time, keyed by store.
  const meta = new Map<string, CacheEntryMeta>();
  const metaKey = (store: CacheStoreName, assetId: string) => `${store}:${assetId}`;
  const setMeta = (store: CacheStoreName, assetId: string, sizeBytes: number) => {
    // A re-write refreshes cachedAt: eviction is "least recently
    // (re)cached first", matching the IndexedDB backend.
    meta.set(metaKey(store, assetId), { assetId, sizeBytes, cachedAt: Date.now() });
  };
  return {
    putSourceBlob: (assetId, blob, name, type) => {
      sources.set(assetId, { blob, name, type });
      setMeta("sources", assetId, blob.size);
      return Promise.resolve();
    },
    getSourceBlob: (assetId) => Promise.resolve(sources.get(assetId) ?? null),
    putThumbnails: (assetId, frames) => {
      thumbnails.set(assetId, [...frames]);
      setMeta(
        "thumbnails",
        assetId,
        frames.reduce((sum, frame) => sum + frame.blob.size, 0),
      );
      return Promise.resolve();
    },
    getThumbnails: (assetId) => Promise.resolve(thumbnails.get(assetId) ?? null),
    putPeaks: (assetId, value) => {
      peaks.set(assetId, { ...value, peaks: [...value.peaks] });
      // Peaks are plain numbers, not blobs: 8 bytes per float64.
      setMeta("peaks", assetId, value.peaks.length * 8);
      return Promise.resolve();
    },
    getPeaks: (assetId) => Promise.resolve(peaks.get(assetId) ?? null),
    putProxy: (assetId, proxy) => {
      proxies.set(assetId, { ...proxy });
      setMeta("proxies", assetId, proxy.blob.size);
      return Promise.resolve();
    },
    getProxy: (assetId) => Promise.resolve(proxies.get(assetId) ?? null),
    deleteAsset: (assetId) => {
      sources.delete(assetId);
      thumbnails.delete(assetId);
      peaks.delete(assetId);
      proxies.delete(assetId);
      for (const store of STORE_NAMES) meta.delete(metaKey(store, assetId));
      return Promise.resolve();
    },
    listAssetIds: (store) => {
      switch (store) {
        case "sources":
          return Promise.resolve([...sources.keys()]);
        case "thumbnails":
          return Promise.resolve([...thumbnails.keys()]);
        case "peaks":
          return Promise.resolve([...peaks.keys()]);
        case "proxies":
          return Promise.resolve([...proxies.keys()]);
      }
    },
    listEntries: (store) => {
      const out: CacheEntryMeta[] = [];
      for (const [key, entry] of meta) {
        if (key.startsWith(`${store}:`)) out.push({ ...entry });
      }
      return Promise.resolve(out);
    },
  };
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/**
 * The real IndexedDB backend. `factory` is injectable so tests can
 * pass a fake; the default is the global `indexedDB`. Opening the
 * database is lazy — the first call opens it, later calls reuse the
 * connection. A failed open rejects, and the caller (`backend()`
 * below) falls back to the memory backend.
 */
export function createIndexedDBBackend(
  factory: IDBFactory = indexedDB,
): MediaCacheBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise !== null) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(MEDIA_CACHE_DB_NAME, MEDIA_CACHE_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of STORE_NAMES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "assetId" });
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("Could not open the media cache database"));
      request.onblocked = () =>
        reject(new Error("The media cache database is blocked by another tab"));
    });
    // A failed open must not poison later calls: retry from scratch.
    dbPromise.catch(() => {
      dbPromise = null;
    });
    return dbPromise;
  };

  const put = async <T extends { assetId: string }>(
    store: StoreName,
    value: T,
  ): Promise<void> => {
    const db = await openDb();
    const transaction = db.transaction(store, "readwrite");
    transaction.objectStore(store).put(value);
    await transactionToPromise(transaction);
  };

  const get = async <T>(store: StoreName, assetId: string): Promise<T | null> => {
    const db = await openDb();
    const transaction = db.transaction(store, "readonly");
    const request = transaction
      .objectStore(store)
      .get(assetId) as IDBRequest<T | undefined>;
    const value = await requestToPromise(request);
    return value ?? null;
  };

  return {
    putSourceBlob: (assetId, blob, name, type) =>
      put("sources", { assetId, blob, name, type, cachedAt: Date.now(), sizeBytes: blob.size }),
    getSourceBlob: async (assetId) => {
      const value = await get<{ blob: Blob; name: string; type: string }>(
        "sources",
        assetId,
      );
      return value === null ? null : value;
    },
    putThumbnails: (assetId, frames) =>
      put("thumbnails", {
        assetId,
        frames,
        cachedAt: Date.now(),
        sizeBytes: frames.reduce((sum, frame) => sum + frame.blob.size, 0),
      }),
    getThumbnails: async (assetId) => {
      const value = await get<{ frames: CachedThumbFrame[] }>("thumbnails", assetId);
      return value === null ? null : value.frames;
    },
    putPeaks: (assetId, value) =>
      put("peaks", { assetId, ...value, cachedAt: Date.now(), sizeBytes: value.peaks.length * 8 }),
    getPeaks: async (assetId) => {
      const value = await get<CachedPeaks>("peaks", assetId);
      return value;
    },
    putProxy: (assetId, proxy) =>
      put("proxies", { assetId, ...proxy, cachedAt: Date.now(), sizeBytes: proxy.blob.size }),
    getProxy: async (assetId) => {
      const value = await get<CachedProxy>("proxies", assetId);
      return value;
    },
    deleteAsset: async (assetId) => {
      const db = await openDb();
      const transaction = db.transaction([...STORE_NAMES], "readwrite");
      for (const name of STORE_NAMES) {
        transaction.objectStore(name).delete(assetId);
      }
      await transactionToPromise(transaction);
    },
    listAssetIds: async (store) => {
      const db = await openDb();
      const transaction = db.transaction(store, "readonly");
      const keys = await requestToPromise(
        transaction.objectStore(store).getAllKeys() as IDBRequest<unknown[]>,
      );
      return keys.filter((key): key is string => typeof key === "string");
    },
    listEntries: async (store) => {
      const db = await openDb();
      const transaction = db.transaction(store, "readonly");
      const records = await requestToPromise(
        transaction.objectStore(store).getAll() as IDBRequest<unknown[]>,
      );
      const out: CacheEntryMeta[] = [];
      for (const record of records) {
        if (typeof record !== "object" || record === null) continue;
        const entry = record as {
          assetId?: unknown;
          cachedAt?: unknown;
          sizeBytes?: unknown;
          blob?: { size?: unknown };
          frames?: { blob?: { size?: unknown } }[];
          peaks?: unknown[];
        };
        if (typeof entry.assetId !== "string") continue;
        // Pre-Step-12 records have no cachedAt/sizeBytes: derive
        // the size from the stored blob(s) and treat them as
        // oldest (cachedAt 0), so the budget evicts them first.
        let sizeBytes =
          typeof entry.sizeBytes === "number" ? entry.sizeBytes : 0;
        if (sizeBytes === 0) {
          if (typeof entry.blob?.size === "number") sizeBytes = entry.blob.size;
          else if (Array.isArray(entry.frames)) {
            sizeBytes = entry.frames.reduce(
              (sum, frame) =>
                sum + (typeof frame.blob?.size === "number" ? frame.blob.size : 0),
              0,
            );
          } else if (Array.isArray(entry.peaks)) {
            sizeBytes = entry.peaks.length * 8;
          }
        }
        out.push({
          assetId: entry.assetId,
          sizeBytes,
          cachedAt: typeof entry.cachedAt === "number" ? entry.cachedAt : 0,
        });
      }
      return out;
    },
  };
}

let backendOverride: MediaCacheBackend | null = null;
let backendPromise: Promise<MediaCacheBackend> | null = null;
let persistentBackend = false;

/** Test hook: force the cache to use `backend` (or reset with null). */
export function setMediaCacheBackend(backend: MediaCacheBackend | null): void {
  backendOverride = backend;
  backendPromise = null;
  persistentBackend = false;
}

async function backend(): Promise<MediaCacheBackend> {
  if (backendOverride !== null) return backendOverride;
  if (backendPromise === null) {
    backendPromise = (async (): Promise<MediaCacheBackend> => {
      if (
        typeof indexedDB === "undefined" ||
        typeof indexedDB.open !== "function"
      ) {
        return createMemoryBackend();
      }
      try {
        const idb = createIndexedDBBackend();
        // Probe the open now so a failure falls back before any write.
        await idb.listAssetIds("sources");
        persistentBackend = true;
        return idb;
      } catch {
        return createMemoryBackend();
      }
    })();
  }
  return backendPromise;
}

/** True once the IndexedDB backend has opened successfully (async). */
export async function isMediaCachePersistent(): Promise<boolean> {
  await backend();
  return persistentBackend;
}

/**
 * The app-facing cache. Every method delegates to the resolved
 * backend (IndexedDB when available, memory otherwise).
 */
export const mediaCache: MediaCacheBackend = {
  putSourceBlob: (assetId, blob, name, type) =>
    backend().then((b) => b.putSourceBlob(assetId, blob, name, type)),
  getSourceBlob: (assetId) => backend().then((b) => b.getSourceBlob(assetId)),
  putThumbnails: (assetId, frames) =>
    backend().then((b) => b.putThumbnails(assetId, frames)),
  getThumbnails: (assetId) => backend().then((b) => b.getThumbnails(assetId)),
  putPeaks: (assetId, peaks) => backend().then((b) => b.putPeaks(assetId, peaks)),
  getPeaks: (assetId) => backend().then((b) => b.getPeaks(assetId)),
  putProxy: (assetId, proxy) => backend().then((b) => b.putProxy(assetId, proxy)),
  getProxy: (assetId) => backend().then((b) => b.getProxy(assetId)),
  deleteAsset: (assetId) => backend().then((b) => b.deleteAsset(assetId)),
  listAssetIds: (store) => backend().then((b) => b.listAssetIds(store)),
  listEntries: (store) => backend().then((b) => b.listEntries(store)),
};
