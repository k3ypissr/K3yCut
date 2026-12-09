import { beforeEach, describe, expect, it } from "vitest";
import { buildSeedProject } from "./seed";
import { moveClipCommand } from "./commands";
import {
  AUTOSAVE_STORAGE_KEY,
  LAST_SAVED_STORAGE_KEY,
  clearAutosave,
  readAutosave,
  readLastSavedAt,
  recordSaved,
  shouldOfferRecovery,
  writeAutosave,
} from "./autosave";
import type { AutosaveRecord } from "./autosave";
import { secondsToUs } from "../timeline/time";

/** In-memory stand-in for localStorage (jsdom's is fine too, but an
 * explicit fake keeps these tests independent of App's storage use). */
function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("autosave snapshot (Step 5)", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = fakeStorage();
  });

  it("write then read returns the same project and timestamp", () => {
    const project = buildSeedProject();
    writeAutosave(project, storage, 1_700_000_000_000);
    const record = readAutosave(storage);
    expect(record).not.toBeNull();
    expect(record?.savedAt).toBe(1_700_000_000_000);
    expect(record?.project).toEqual(project);
  });

  it("round-trips an edited project", () => {
    const edited = moveClipCommand("clip-v1-3", secondsToUs(1)).apply(buildSeedProject());
    writeAutosave(edited, storage, 1000);
    expect(readAutosave(storage)?.project).toEqual(edited);
  });

  it("returns null when there is no snapshot", () => {
    expect(readAutosave(storage)).toBeNull();
  });

  it("returns null and clears a corrupt snapshot", () => {
    storage.setItem(AUTOSAVE_STORAGE_KEY, "{not json");
    expect(readAutosave(storage)).toBeNull();
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
  });

  it("returns null and clears a snapshot with a bad project", () => {
    const bad: AutosaveRecord = {
      version: 1,
      savedAt: 1000,
      project: { ...buildSeedProject(), schemaVersion: 99 },
    };
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(bad));
    expect(readAutosave(storage)).toBeNull();
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
  });

  it("returns null and clears a snapshot with a wrong version", () => {
    const record = { version: 2, savedAt: 1000, project: buildSeedProject() };
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(record));
    expect(readAutosave(storage)).toBeNull();
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
  });

  it("clearAutosave removes the snapshot", () => {
    writeAutosave(buildSeedProject(), storage, 1000);
    expect(readAutosave(storage)).not.toBeNull();
    clearAutosave(storage);
    expect(readAutosave(storage)).toBeNull();
  });

  it("a newer snapshot overwrites the old one", () => {
    const first = buildSeedProject();
    const second = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    writeAutosave(first, storage, 1000);
    writeAutosave(second, storage, 2000);
    const record = readAutosave(storage);
    expect(record?.savedAt).toBe(2000);
    expect(record?.project).toEqual(second);
  });
});

describe("crash-recovery decision (Step 5)", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = fakeStorage();
  });

  it("offers recovery when a snapshot exists and nothing was ever saved", () => {
    writeAutosave(buildSeedProject(), storage, 1000);
    const record = readAutosave(storage);
    expect(record).not.toBeNull();
    if (record === null) return;
    expect(shouldOfferRecovery(record, readLastSavedAt(storage))).toBe(true);
  });

  it("offers recovery when the snapshot is newer than the last save", () => {
    recordSaved(storage, 1000);
    writeAutosave(buildSeedProject(), storage, 2000);
    const record = readAutosave(storage);
    expect(record).not.toBeNull();
    if (record === null) return;
    expect(shouldOfferRecovery(record, readLastSavedAt(storage))).toBe(true);
  });

  it("does not offer recovery when the snapshot is older than the last save", () => {
    writeAutosave(buildSeedProject(), storage, 1000);
    recordSaved(storage, 2000);
    const record = readAutosave(storage);
    expect(record).not.toBeNull();
    if (record === null) return;
    expect(shouldOfferRecovery(record, readLastSavedAt(storage))).toBe(false);
  });

  it("does not offer recovery when the snapshot is exactly as old as the last save", () => {
    writeAutosave(buildSeedProject(), storage, 1000);
    recordSaved(storage, 1000);
    const record = readAutosave(storage);
    expect(record).not.toBeNull();
    if (record === null) return;
    expect(shouldOfferRecovery(record, readLastSavedAt(storage))).toBe(false);
  });

  it("recordSaved / readLastSavedAt round-trip the timestamp", () => {
    expect(readLastSavedAt(storage)).toBeNull();
    recordSaved(storage, 1_700_000_000_000);
    expect(readLastSavedAt(storage)).toBe(1_700_000_000_000);
    expect(storage.getItem(LAST_SAVED_STORAGE_KEY)).not.toBeNull();
  });
});
