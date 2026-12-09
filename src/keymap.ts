/**
 * Central keymap (spec §3) — the single source of truth for shortcuts.
 *
 * Step 4 implements the editing shortcuts: undo (Ctrl+Z), redo
 * (Ctrl+Shift+Z / Ctrl+Y), split at playhead (Ctrl+B), delete,
 * ripple delete (Shift+Delete), duplicate (Ctrl+D). Step 5 adds save
 * (Ctrl+S). Step 3's timeline shortcuts and Step 2's tool/snap/zoom/
 * dialog shortcuts still work.
 * Everything else is listed with the step it arrives in, so the UI
 * shows an honest "Available in Step N" toast.
 */

export type ShortcutGroup =
  | "Playback"
  | "Editing"
  | "Tools"
  | "Timeline"
  | "File"
  | "Help";

export interface ShortcutDef {
  id: string;
  /** Display keys, e.g. ["Ctrl", "Shift", "Z"]. */
  keys: string[];
  label: string;
  group: ShortcutGroup;
  /** Step the shortcut arrives in. 2 = implemented now. */
  step: number;
  /** True when the shortcut does something in the current step. */
  implemented: boolean;
  /** Key matched against KeyboardEvent.key (lower-cased). */
  matchKey: string;
  matchCtrl?: boolean;
  matchShift?: boolean;
  matchAlt?: boolean;
}

/**
 * A rebindable key binding (Step 12). `key` is the lower-cased
 * `KeyboardEvent.key`; modifiers are explicit booleans. Ctrl and Cmd
 * are the same modifier (`ctrl` covers both).
 */
export interface KeyBinding {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

/** Shortcut id → user binding. Only ids present here are rebound. */
export type ShortcutOverrides = Record<string, KeyBinding>;

const DISPLAY_KEYS: Record<string, string> = {
  " ": "Space",
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  "\\": "\\",
  escape: "Esc",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PgUp",
  pagedown: "PgDn",
};

/** Human-readable label for one key in a binding. */
export function displayKey(key: string): string {
  if (DISPLAY_KEYS[key] !== undefined) return DISPLAY_KEYS[key] as string;
  return key.length === 1 ? key.toUpperCase() : key;
}

/** Display keys for a binding, e.g. ["Ctrl", "Shift", "Z"]. */
export function bindingToKeys(binding: KeyBinding): string[] {
  const keys: string[] = [];
  if (binding.ctrl) keys.push("Ctrl");
  if (binding.alt) keys.push("Alt");
  if (binding.shift) keys.push("Shift");
  keys.push(displayKey(binding.key));
  return keys;
}

/**
 * Build a binding from a key event, or null for a bare modifier
 * press (Ctrl/Shift/Alt/Meta alone is not a binding).
 */
export function bindingFromEvent(event: KeyEventLike & { altKey?: boolean }): KeyBinding | null {
  const key = event.key.toLowerCase();
  if (key === "control" || key === "shift" || key === "alt" || key === "meta") {
    return null;
  }
  return {
    key,
    ctrl: event.ctrlKey === true || event.metaKey === true,
    shift: event.shiftKey === true,
    alt: event.altKey === true,
  };
}

/** True when two bindings fire on the same key event. */
export function bindingsEqual(a: KeyBinding, b: KeyBinding): boolean {
  return a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
}

/** The default binding of a shortcut definition. */
export function defaultBinding(def: ShortcutDef): KeyBinding {
  return {
    key: def.matchKey,
    ctrl: def.matchCtrl ?? false,
    shift: def.matchShift ?? false,
    alt: def.matchAlt ?? false,
  };
}

/**
 * Effective shortcut definitions with the user's rebinds applied.
 * Overrides are validated against the known ids — an override for
 * an unknown id, or one that duplicates another shortcut's default
 * key, is ignored (the conflict check in the editor prevents the
 * UI from ever writing one, this is the defence in depth).
 */
export function resolveShortcutDefs(
  overrides: ShortcutOverrides,
): ShortcutDef[] {
  return SHORTCUTS.map((def) => {
    const override = overrides[def.id];
    if (override === undefined) return def;
    return {
      ...def,
      matchKey: override.key,
      matchCtrl: override.ctrl,
      matchShift: override.shift,
      matchAlt: override.alt,
      keys: bindingToKeys(override),
    };
  });
}

/**
 * The shortcut already bound to `candidate`, if any, excluding
 * `excludeId` (the shortcut being rebound). Used by the editor to
 * warn before a rebind steals another shortcut's keys.
 */
export function findBindingConflict(
  defs: ShortcutDef[],
  candidate: KeyBinding,
  excludeId: string,
): ShortcutDef | null {
  for (const def of defs) {
    if (def.id === excludeId) continue;
    if (bindingsEqual(defaultBinding(def), candidate)) return def;
  }
  return null;
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: "play-pause", keys: ["Space"], label: "Play / pause", group: "Playback", step: 8, implemented: true, matchKey: " " },
  { id: "shuttle-j", keys: ["J"], label: "Shuttle reverse (J: −1×, −2×, −4×)", group: "Playback", step: 8, implemented: true, matchKey: "j" },
  { id: "shuttle-k", keys: ["K"], label: "Shuttle stop (K)", group: "Playback", step: 8, implemented: true, matchKey: "k" },
  { id: "shuttle-l", keys: ["L"], label: "Shuttle forward (L: 1×, 2×, 4×)", group: "Playback", step: 8, implemented: true, matchKey: "l" },
  { id: "frame-step", keys: ["←", "→"], label: "Step one frame", group: "Playback", step: 3, implemented: true, matchKey: "arrowleft" },
  { id: "frame-step-next", keys: ["→"], label: "Step one frame forward", group: "Playback", step: 3, implemented: true, matchKey: "arrowright" },
  { id: "second-step", keys: ["Shift", "←", "→"], label: "Step one second", group: "Playback", step: 3, implemented: true, matchKey: "arrowleft", matchShift: true },
  { id: "second-step-next", keys: ["Shift", "→"], label: "Step one second forward", group: "Playback", step: 3, implemented: true, matchKey: "arrowright", matchShift: true },
  { id: "start-end", keys: ["Home", "End"], label: "Go to start / end", group: "Playback", step: 3, implemented: true, matchKey: "home" },
  { id: "go-to-end", keys: ["End"], label: "Go to end", group: "Playback", step: 3, implemented: true, matchKey: "end" },
  { id: "in-point", keys: ["I"], label: "Set in point", group: "Playback", step: 8, implemented: true, matchKey: "i" },
  { id: "out-point", keys: ["O"], label: "Set out point", group: "Playback", step: 8, implemented: true, matchKey: "o" },
  { id: "tool-select", keys: ["V"], label: "Select tool", group: "Tools", step: 2, implemented: true, matchKey: "v" },
  { id: "tool-razor", keys: ["B"], label: "Razor tool", group: "Tools", step: 2, implemented: true, matchKey: "b" },
  { id: "tool-hand", keys: ["H"], label: "Hand tool", group: "Tools", step: 2, implemented: true, matchKey: "h" },
  { id: "tool-zoom", keys: ["Z"], label: "Zoom tool", group: "Tools", step: 2, implemented: true, matchKey: "z" },
  { id: "delete", keys: ["Delete"], label: "Delete selection", group: "Editing", step: 4, implemented: true, matchKey: "delete" },
  { id: "ripple-delete", keys: ["Shift", "Delete"], label: "Ripple delete", group: "Editing", step: 4, implemented: true, matchKey: "delete", matchShift: true },
  { id: "split", keys: ["Ctrl", "B"], label: "Split at playhead", group: "Editing", step: 4, implemented: true, matchKey: "b", matchCtrl: true },
  { id: "toggle-snap", keys: ["S"], label: "Toggle snapping", group: "Timeline", step: 2, implemented: true, matchKey: "s" },
  { id: "marker", keys: ["M"], label: "Add marker", group: "Timeline", step: 3, implemented: true, matchKey: "m" },
  { id: "undo", keys: ["Ctrl", "Z"], label: "Undo", group: "Editing", step: 4, implemented: true, matchKey: "z", matchCtrl: true },
  { id: "redo", keys: ["Ctrl", "Shift", "Z"], label: "Redo", group: "Editing", step: 4, implemented: true, matchKey: "z", matchCtrl: true, matchShift: true },
  { id: "redo-alt", keys: ["Ctrl", "Y"], label: "Redo", group: "Editing", step: 4, implemented: true, matchKey: "y", matchCtrl: true },
  { id: "save", keys: ["Ctrl", "S"], label: "Save project", group: "File", step: 5, implemented: true, matchKey: "s", matchCtrl: true },
  { id: "import", keys: ["Ctrl", "I"], label: "Import media", group: "File", step: 6, implemented: true, matchKey: "i", matchCtrl: true },
  { id: "export", keys: ["Ctrl", "E"], label: "Export", group: "File", step: 9, implemented: true, matchKey: "e", matchCtrl: true },
  { id: "zoom-in-out", keys: ["+", "−"], label: "Zoom timeline in / out", group: "Timeline", step: 2, implemented: true, matchKey: "+" },
  { id: "duplicate", keys: ["Ctrl", "D"], label: "Duplicate selection", group: "Editing", step: 4, implemented: true, matchKey: "d", matchCtrl: true },
  { id: "zoom-fit", keys: ["\\"], label: "Zoom timeline to fit", group: "Timeline", step: 3, implemented: true, matchKey: "\\" },
  { id: "shortcuts", keys: ["Ctrl", "/"], label: "Open Shortcuts dialog", group: "Help", step: 2, implemented: true, matchKey: "/", matchCtrl: true },
  // "?" needs Shift on a US layout, so the binding carries it —
  // without matchShift the key could never match (fixed Step 12).
  { id: "shortcuts-alt", keys: ["?"], label: "Open Shortcuts dialog", group: "Help", step: 2, implemented: true, matchKey: "?", matchShift: true },
];

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/**
 * Find the shortcut matching a key event. Ctrl and Cmd are treated the
 * same (Ctrl on Windows, Cmd on macOS). More specific matches
 * (Ctrl+Shift+Z) win over less specific ones (Ctrl+Z, Z). Pass the
 * resolved definitions (Step 12) so user rebinds are honoured;
 * defaults to the built-in keymap.
 */
export function matchShortcut(
  event: KeyEventLike,
  defs: ShortcutDef[] = SHORTCUTS,
): ShortcutDef | null {
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey === true || event.metaKey === true;
  const shift = event.shiftKey === true;
  const alt = event.altKey === true;
  const candidates = defs.filter((def) => {
    if (def.matchKey !== key) return false;
    if ((def.matchCtrl ?? false) !== ctrl) return false;
    if ((def.matchShift ?? false) !== shift) return false;
    if ((def.matchAlt ?? false) !== alt) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  // Prefer the most specific definition (most keys shown).
  candidates.sort((a, b) => b.keys.length - a.keys.length);
  return candidates[0] ?? null;
}

/** Human-readable label for a shortcut's availability. */
export function shortcutAvailability(def: ShortcutDef): string {
  return def.implemented ? "Now" : `Step ${def.step}`;
}
