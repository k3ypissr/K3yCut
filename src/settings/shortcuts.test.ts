/**
 * Rebindable keymap tests (Step 12).
 */
import { describe, expect, it } from "vitest";
import {
  SHORTCUTS,
  bindingFromEvent,
  bindingToKeys,
  bindingsEqual,
  defaultBinding,
  findBindingConflict,
  matchShortcut,
  resolveShortcutDefs,
} from "../keymap";

describe("rebindable keymap", () => {
  it("resolves a rebind: the new key matches, the old one stops matching", () => {
    const defs = resolveShortcutDefs({
      "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
    });
    expect(matchShortcut({ key: "p" }, defs)?.id).toBe("play-pause");
    expect(matchShortcut({ key: " " }, defs)).toBeNull();
    // Defaults are untouched.
    expect(matchShortcut({ key: " " })?.id).toBe("play-pause");
  });

  it("shows the rebound keys in the resolved definition", () => {
    const defs = resolveShortcutDefs({
      undo: { key: "u", ctrl: true, shift: true, alt: false },
    });
    const undo = defs.find((def) => def.id === "undo");
    expect(undo?.keys).toEqual(["Ctrl", "Shift", "U"]);
  });

  it("ignores overrides for unknown shortcut ids", () => {
    const defs = resolveShortcutDefs({
      "not-a-shortcut": { key: "q", ctrl: false, shift: false, alt: false },
    });
    expect(defs).toEqual(SHORTCUTS);
  });

  it("detects a conflict when the candidate is already bound", () => {
    const conflict = findBindingConflict(
      SHORTCUTS,
      { key: " ", ctrl: false, shift: false, alt: false },
      "marker",
    );
    expect(conflict?.id).toBe("play-pause");
  });

  it("does not flag the shortcut being rebound, or a different modifier combo", () => {
    expect(
      findBindingConflict(
        SHORTCUTS,
        { key: " ", ctrl: false, shift: false, alt: false },
        "play-pause",
      ),
    ).toBeNull();
    expect(
      findBindingConflict(
        SHORTCUTS,
        { key: "z", ctrl: true, shift: false, alt: true },
        "undo",
      ),
    ).toBeNull();
  });

  it("finds conflicts against rebound definitions, not just defaults", () => {
    const defs = resolveShortcutDefs({
      "play-pause": { key: "p", ctrl: false, shift: false, alt: false },
    });
    expect(
      findBindingConflict(
        defs,
        { key: "p", ctrl: false, shift: false, alt: false },
        "marker",
      )?.id,
    ).toBe("play-pause");
  });

  it("builds bindings from key events, ignoring bare modifiers", () => {
    expect(bindingFromEvent({ key: "Control" })).toBeNull();
    expect(bindingFromEvent({ key: "Shift" })).toBeNull();
    expect(
      bindingFromEvent({ key: "Z", ctrlKey: true, shiftKey: true }),
    ).toEqual({ key: "z", ctrl: true, shift: true, alt: false });
    expect(bindingFromEvent({ key: "?", shiftKey: true })).toEqual({
      key: "?",
      ctrl: false,
      shift: true,
      alt: false,
    });
  });

  it("formats bindings for display, with friendly special keys", () => {
    expect(bindingToKeys({ key: " ", ctrl: false, shift: false, alt: false })).toEqual([
      "Space",
    ]);
    expect(
      bindingToKeys({ key: "arrowleft", ctrl: false, shift: true, alt: false }),
    ).toEqual(["Shift", "←"]);
    expect(bindingsEqual(defaultBinding(SHORTCUTS[0]), { key: " ", ctrl: false, shift: false, alt: false })).toBe(true);
  });

  it("the '?' shortcut matches again (Step 12 fix: it needs Shift)", () => {
    expect(matchShortcut({ key: "?", shiftKey: true })?.id).toBe("shortcuts-alt");
  });
});
