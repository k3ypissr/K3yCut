/**
 * Project store (Step 4) — Zustand + command-pattern undo/redo.
 *
 * The UI never mutates project state directly: it dispatches Commands
 * (see `commands.ts`), and the store applies them, pushing the inverse
 * onto the undo stack. History is capped at 200 steps (spec §4 / §5
 * Step 4). Undo (Ctrl+Z) pops the last command and applies its inverse;
 * redo (Ctrl+Shift+Z / Ctrl+Y) reapplies it. Dispatching a new command
 * after an undo clears the redo stack.
 *
 * Dirty flag (Step 5): `dirty` is exact, not "history is non-empty".
 * The store keeps `savedSnapshot` — the serialised project as of the
 * last Save / Open / New — and `dirty` is true exactly when the live
 * project serialises differently from it. That stays honest across
 * save points: editing after a save marks dirty; undoing back to the
 * saved state clears it again; undoing *past* the save point marks
 * dirty again, because the project no longer matches the saved file.
 * `markSaved()` (called after a successful Save / Save As) moves the
 * snapshot to the current project. `loadProject()` replaces the whole
 * project through the undoable `ReplaceProject` command (spec §8:
 * every new mutation is undoable) and, for Open/New, makes the loaded
 * project the new saved baseline; for crash recovery it leaves the
 * snapshot alone, so the recovered project is dirty until saved.
 *
 * Coalescing: Inspector scrub fields dispatch many small
 * SetClipProperty commands per drag. Passing the same `coalesceKey`
 * merges consecutive dispatches into one history entry whose inverse
 * restores the value from before the run started — one drag, one undo
 * step.
 *
 * Selection (`selectedClipId`) lives here too because both the
 * timeline and the Inspector need it. Selection is NOT undoable and
 * does not touch the history or the dirty flag.
 */

import { create } from "zustand";
import type { Command } from "./commands";
import { replaceProjectCommand } from "./commands";
import { serializeProject } from "./file";
import { buildSeedProject } from "./seed";
import type { Project } from "./types";

export const MAX_HISTORY_STEPS = 200;

interface HistoryEntry {
  command: Command;
  coalesceKey?: string;
}

export interface ProjectStore {
  project: Project;
  /** Undo stack (oldest first). */
  past: HistoryEntry[];
  /** Redo stack (most recently undone first). */
  future: HistoryEntry[];
  selectedClipId: string | null;
  /** Serialised project as of the last save/open (Step 5). */
  savedSnapshot: string;
  /** True when the live project differs from the saved snapshot. */
  dirty: boolean;
  dispatch: (command: Command, options?: { coalesceKey?: string }) => void;
  undo: () => void;
  redo: () => void;
  selectClip: (clipId: string | null) => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  /** Move the saved snapshot to the current project (after a save). */
  markSaved: () => void;
  /**
   * Replace the whole project through the undoable ReplaceProject
   * command (Step 5: Open / New / crash recovery). When `markSaved`
   * is true the loaded project becomes the new saved baseline
   * (dirty=false); otherwise the snapshot is left alone, so a
   * recovered project stays dirty until it is saved.
   */
  loadProject: (project: Project, options?: { markSaved?: boolean }) => void;
  /** Test / future Step 5 helper: replace the whole project, clearing history. */
  resetProject: (project: Project) => void;
}

export const useProjectStore = create<ProjectStore>()((set, get) => ({
  project: buildSeedProject(),
  past: [],
  future: [],
  selectedClipId: null,
  savedSnapshot: serializeProject(buildSeedProject()),
  dirty: false,

  dispatch: (command, options) => {
    const { project, past, savedSnapshot } = get();
    const nextProject = command.apply(project);
    if (nextProject === project) return; // No-op command: no history entry.
    const dirty = serializeProject(nextProject) !== savedSnapshot;
    const coalesceKey = options?.coalesceKey;
    const last = past[past.length - 1];
    if (coalesceKey !== undefined && last !== undefined && last.coalesceKey === coalesceKey) {
      // Merge into the previous entry: the merged command applies the
      // newest edit but inverts to the state before the whole run.
      const firstInverse = last.command.invert();
      const merged: Command = {
        kind: command.kind,
        label: command.label,
        apply: command.apply,
        invert: () => firstInverse,
      };
      const nextPast = [...past.slice(0, -1), { command: merged, coalesceKey }];
      set({ project: nextProject, past: nextPast, future: [], dirty });
      return;
    }
    const nextPast = [...past, { command, coalesceKey }].slice(-MAX_HISTORY_STEPS);
    set({ project: nextProject, past: nextPast, future: [], dirty });
  },

  undo: () => {
    const { project, past, future, savedSnapshot } = get();
    const last = past[past.length - 1];
    if (last === undefined) return;
    const nextProject = last.command.invert().apply(project);
    const nextPast = past.slice(0, -1);
    set({
      project: nextProject,
      past: nextPast,
      future: [{ command: last.command, coalesceKey: last.coalesceKey }, ...future],
      dirty: serializeProject(nextProject) !== savedSnapshot,
    });
  },

  redo: () => {
    const { project, past, future, savedSnapshot } = get();
    const next = future[0];
    if (next === undefined) return;
    const nextProject = next.command.apply(project);
    set({
      project: nextProject,
      past: [...past, next].slice(-MAX_HISTORY_STEPS),
      future: future.slice(1),
      dirty: serializeProject(nextProject) !== savedSnapshot,
    });
  },

  selectClip: (clipId) => {
    if (get().selectedClipId !== clipId) set({ selectedClipId: clipId });
  },

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,

  markSaved: () => {
    const { project } = get();
    set({ savedSnapshot: serializeProject(project), dirty: false });
  },

  loadProject: (project, options) => {
    const { project: current } = get();
    // Opening the project that is already loaded changes nothing:
    // no history entry, just (re)confirm the saved baseline.
    if (serializeProject(project) === serializeProject(current)) {
      if (options?.markSaved === true) {
        set({ savedSnapshot: serializeProject(project), dirty: false });
      }
      return;
    }
    get().dispatch(replaceProjectCommand(project));
    if (options?.markSaved === true) {
      // Open/New: the loaded project is the new saved baseline.
      get().markSaved();
    }
    // Otherwise (recovery): dispatch already marked dirty against the
    // untouched snapshot, so the recovered project stays dirty.
  },

  resetProject: (project) => {
    set({
      project,
      past: [],
      future: [],
      selectedClipId: null,
      savedSnapshot: serializeProject(project),
      dirty: false,
    });
  },
}));

/** Selector: the project name with a dirty `*`, as shown in the title bar. */
export function displayProjectName(project: Project, dirty: boolean): string {
  return dirty ? `${project.name}*` : project.name;
}
