/**
 * Settings persistence + validation tests (Step 12).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  loadSettings,
  saveSettings,
  settingsSummary,
  validateSettings,
} from "./settings";

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    length: map.size,
  } as Storage;
}

describe("settings validation", () => {
  it("returns defaults for null, wrong version, and garbage", () => {
    expect(validateSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(validateSettings("nope")).toEqual(DEFAULT_SETTINGS);
    expect(validateSettings({ version: 2, mode: "simple" })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(validateSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it("falls back field-by-field, keeping the valid fields", () => {
    const validated = validateSettings({
      version: 1,
      mode: "simple",
      theme: "neon",
      cacheSizeMB: 12345,
      hardwareAcceleration: "webgpu",
      autosaveIntervalSec: 30,
      shortcutOverrides: { "play-pause": { key: "p", ctrl: false, shift: false, alt: false } },
      unknownField: "dropped",
    });
    expect(validated.mode).toBe("simple");
    expect(validated.theme).toBe("dark");
    expect(validated.cacheSizeMB).toBe(1024);
    expect(validated.hardwareAcceleration).toBe("webgpu");
    expect(validated.autosaveIntervalSec).toBe(30);
    expect(validated.shortcutOverrides).toEqual({
      "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
    });
    expect("unknownField" in validated).toBe(false);
  });

  it("drops malformed shortcut overrides but keeps well-formed ones", () => {
    const validated = validateSettings({
      version: 1,
      shortcutOverrides: {
        "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
        broken: { key: "x" },
        alsoBroken: "space",
      },
    });
    expect(validated.shortcutOverrides).toEqual({
      "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
    });
  });

  it("accepts every offered cache size and autosave interval", () => {
    for (const cacheSizeMB of [256, 512, 1024, 2048, 4096]) {
      expect(validateSettings({ version: 1, cacheSizeMB }).cacheSizeMB).toBe(
        cacheSizeMB,
      );
    }
    for (const autosaveIntervalSec of [0, 15, 30, 60, 120, 300]) {
      expect(
        validateSettings({ version: 1, autosaveIntervalSec })
          .autosaveIntervalSec,
      ).toBe(autosaveIntervalSec);
    }
  });
});

describe("settings persistence", () => {
  it("round-trips through storage", () => {
    const storage = fakeStorage();
    const settings = {
      ...DEFAULT_SETTINGS,
      mode: "simple" as const,
      theme: "light" as const,
      cacheSizeMB: 512,
      hardwareAcceleration: "cpu" as const,
      autosaveIntervalSec: 30,
      shortcutOverrides: {
        "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
      },
    };
    saveSettings(settings, storage);
    expect(loadSettings(storage)).toEqual(settings);
  });

  it("loads defaults when nothing is stored, and after corrupt JSON", () => {
    expect(loadSettings(fakeStorage())).toEqual(DEFAULT_SETTINGS);
    expect(
      loadSettings(fakeStorage({ [SETTINGS_STORAGE_KEY]: "{not json" })),
    ).toEqual(DEFAULT_SETTINGS);
  });

  it("summary names every setting value and the rebind count", () => {
    const summary = settingsSummary({
      ...DEFAULT_SETTINGS,
      mode: "simple",
      shortcutOverrides: {
        "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
      },
    });
    expect(summary).toContain("mode=simple");
    expect(summary).toContain("cache=1024MB");
    expect(summary).toContain("rebinds=1");
  });
});
