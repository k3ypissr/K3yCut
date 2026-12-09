import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  LAYOUT_STORAGE_KEY,
  WORKSPACES,
  WORKSPACE_HIGHLIGHT_TRACK,
  WORKSPACE_INSPECTOR_SECTIONS,
  clearLayout,
  loadLayout,
  saveLayout,
  workspaceDef,
} from "./layout";

describe("layout persistence (Step 2)", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("returns defaults when nothing is stored", () => {
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it("round-trips a stored layout", () => {
    const stored = {
      ...DEFAULT_LAYOUT,
      projectSize: 28,
      workspace: "audio",
      simpleMode: true,
      projectTab: "Audio",
    } as const;
    saveLayout(stored);
    expect(loadLayout()).toEqual(stored);
  });

  it("falls back to defaults field-by-field on corrupt data", () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, "{not json");
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);

    window.localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ workspace: "bogus", projectSize: "wide", simpleMode: true }),
    );
    const loaded = loadLayout();
    expect(loaded.workspace).toBe(DEFAULT_LAYOUT.workspace);
    expect(loaded.projectSize).toBe(DEFAULT_LAYOUT.projectSize);
    expect(loaded.simpleMode).toBe(true);
  });

  it("clearLayout removes the stored layout", () => {
    saveLayout(DEFAULT_LAYOUT);
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).not.toBeNull();
    clearLayout();
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
  });
});

describe("workspaces (workspaces fix)", () => {
  it("each workspace maps to a distinct Project tab + Inspector sections + highlight", () => {
    const expected: Record<string, { projectTab: string; sections: string[]; highlight: string | null }> = {
      edit: { projectTab: "Media", sections: ["Video", "Audio"], highlight: null },
      color: { projectTab: "Filters/LUTs", sections: ["Color"], highlight: null },
      audio: { projectTab: "Audio", sections: ["Audio"], highlight: "A1" },
      captions: { projectTab: "Text", sections: ["Text"], highlight: "T1" },
      effects: { projectTab: "Effects", sections: ["Animation"], highlight: null },
    };
    expect(WORKSPACES.map((w) => w.id)).toEqual(["edit", "color", "audio", "captions", "effects"]);
    for (const def of WORKSPACES) {
      const want = expected[def.id]!;
      expect(def.projectTab).toBe(want.projectTab);
      expect(WORKSPACE_INSPECTOR_SECTIONS[def.id]).toEqual(want.sections);
      expect(WORKSPACE_HIGHLIGHT_TRACK[def.id]).toBe(want.highlight);
      expect(workspaceDef(def.id).description.length).toBeGreaterThan(0);
    }
  });
});
