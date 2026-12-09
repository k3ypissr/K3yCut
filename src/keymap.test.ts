import { describe, expect, it } from "vitest";
import { SHORTCUTS, matchShortcut, shortcutAvailability } from "./keymap";

describe("keymap (Step 2)", () => {
  it("matches tool shortcuts case-insensitively", () => {
    expect(matchShortcut({ key: "v" })?.id).toBe("tool-select");
    expect(matchShortcut({ key: "B" })?.id).toBe("tool-razor");
    expect(matchShortcut({ key: "h" })?.id).toBe("tool-hand");
    expect(matchShortcut({ key: "z" })?.id).toBe("tool-zoom");
  });

  it("prefers the more specific Ctrl+Shift+Z (redo) over Ctrl+Z (undo)", () => {
    expect(matchShortcut({ key: "z", ctrlKey: true })?.id).toBe("undo");
    expect(matchShortcut({ key: "z", ctrlKey: true, shiftKey: true })?.id).toBe("redo");
  });

  it("treats Cmd like Ctrl", () => {
    expect(matchShortcut({ key: "s", metaKey: true })?.id).toBe("save");
  });

  it("returns null for unbound keys", () => {
    expect(matchShortcut({ key: "q" })).toBeNull();
    expect(matchShortcut({ key: "Enter" })).toBeNull();
  });

  it("marks implemented shortcuts with their step (2, 3, 4, 5, 6, 8 or 9)", () => {
    const implemented = SHORTCUTS.filter((def) => def.implemented);
    expect(implemented.map((def) => def.id)).toEqual(
      expect.arrayContaining([
        "tool-select",
        "tool-razor",
        "tool-hand",
        "tool-zoom",
        "toggle-snap",
        "zoom-in-out",
        "shortcuts",
        "play-pause",
        "shuttle-j",
        "shuttle-k",
        "shuttle-l",
        "in-point",
        "out-point",
        "frame-step",
        "marker",
        "zoom-fit",
        "undo",
        "redo",
        "redo-alt",
        "delete",
        "ripple-delete",
        "split",
        "duplicate",
        "save",
        "import",
        "export",
      ]),
    );
    for (const def of implemented) {
      expect([2, 3, 4, 5, 6, 8, 9]).toContain(def.step);
      expect(shortcutAvailability(def)).toBe("Now");
    }
    // Ctrl+Y is the second redo binding.
    expect(matchShortcut({ key: "y", ctrlKey: true })?.id).toBe("redo-alt");
    // Save arrived in Step 5.
    const save = SHORTCUTS.find((def) => def.id === "save");
    expect(save?.implemented).toBe(true);
    expect(shortcutAvailability(save ?? SHORTCUTS[0])).toBe("Now");
  });

  it("matches Step 3 timeline keys (arrows both ways, Home/End, M, \\)", () => {
    expect(matchShortcut({ key: " " })?.id).toBe("play-pause");
    expect(matchShortcut({ key: "ArrowLeft" })?.id).toBe("frame-step");
    expect(matchShortcut({ key: "ArrowRight" })?.id).toBe("frame-step-next");
    expect(matchShortcut({ key: "ArrowLeft", shiftKey: true })?.id).toBe("second-step");
    expect(matchShortcut({ key: "ArrowRight", shiftKey: true })?.id).toBe("second-step-next");
    expect(matchShortcut({ key: "Home" })?.id).toBe("start-end");
    expect(matchShortcut({ key: "End" })?.id).toBe("go-to-end");
    expect(matchShortcut({ key: "m" })?.id).toBe("marker");
    expect(matchShortcut({ key: "\\" })?.id).toBe("zoom-fit");
  });

  it("matches Step 8 playback keys (J/K/L shuttle, I/O in/out)", () => {
    expect(matchShortcut({ key: "j" })?.id).toBe("shuttle-j");
    expect(matchShortcut({ key: "k" })?.id).toBe("shuttle-k");
    expect(matchShortcut({ key: "l" })?.id).toBe("shuttle-l");
    expect(matchShortcut({ key: "i" })?.id).toBe("in-point");
    expect(matchShortcut({ key: "o" })?.id).toBe("out-point");
    // Ctrl+I is still Import, not the in point.
    expect(matchShortcut({ key: "i", ctrlKey: true })?.id).toBe("import");
  });

  it("covers every shortcut from spec §3", () => {
    const ids = new Set(SHORTCUTS.map((def) => def.id));
    for (const id of [
      "play-pause",
      "shuttle-j",
      "shuttle-k",
      "shuttle-l",
      "frame-step",
      "second-step",
      "start-end",
      "in-point",
      "out-point",
      "tool-select",
      "tool-razor",
      "tool-hand",
      "tool-zoom",
      "delete",
      "ripple-delete",
      "split",
      "toggle-snap",
      "marker",
      "undo",
      "redo",
      "save",
      "import",
      "export",
      "zoom-in-out",
      "duplicate",
      "zoom-fit",
      "shortcuts",
    ]) {
      expect(ids.has(id)).toBe(true);
    }
  });
});
