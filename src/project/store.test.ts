import { beforeEach, describe, expect, it } from "vitest";
import { moveClipCommand, setClipPropertyCommand } from "./commands";
import { buildSeedProject } from "./seed";
import { MAX_HISTORY_STEPS, useProjectStore } from "./store";
import { findClipLocation } from "./types";
import { secondsToUs } from "../timeline/time";

function resetStore() {
  useProjectStore.getState().resetProject(buildSeedProject());
}

describe("project store — undo/redo (Step 4)", () => {
  beforeEach(() => {
    resetStore();
  });

  it("starts clean: not dirty, nothing to undo or redo", () => {
    const state = useProjectStore.getState();
    expect(state.dirty).toBe(false);
    expect(state.canUndo()).toBe(false);
    expect(state.canRedo()).toBe(false);
    expect(state.selectedClipId).toBeNull();
  });

  it("dispatch applies the command, marks dirty, undo restores, redo reapplies", () => {
    const store = useProjectStore.getState();
    const before = store.project;
    store.dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));

    let state = useProjectStore.getState();
    expect(state.dirty).toBe(true);
    expect(state.canUndo()).toBe(true);
    expect(state.canRedo()).toBe(false);
    const moved = findClipLocation(state.project, "clip-v1-3");
    expect(moved?.clip.timelineStartUs).toBe(secondsToUs(33.4));

    state.undo();
    state = useProjectStore.getState();
    expect(state.project).toEqual(before);
    expect(state.dirty).toBe(false); // Undid every edit: back to the saved state.
    expect(state.canUndo()).toBe(false);
    expect(state.canRedo()).toBe(true);

    state.redo();
    state = useProjectStore.getState();
    expect(state.dirty).toBe(true);
    expect(findClipLocation(state.project, "clip-v1-3")?.clip.timelineStartUs).toBe(
      secondsToUs(33.4),
    );
    expect(state.canRedo()).toBe(false);
  });

  it("a new edit after undo clears the redo stack", () => {
    const store = useProjectStore.getState();
    store.dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    store.dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().canRedo()).toBe(true);

    useProjectStore
      .getState()
      .dispatch(setClipPropertyCommand("clip-v1-1", { opacity: 50 }));
    const state = useProjectStore.getState();
    expect(state.canRedo()).toBe(false);
    // Undo now reverts the property edit, not the undone move.
    state.undo();
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.opacity,
    ).toBe(100);
  });

  it("history is capped at 200 steps", () => {
    const store = useProjectStore.getState();
    for (let i = 0; i < 250; i += 1) {
      // Alternate opacity so every dispatch actually changes the project.
      store.dispatch(
        setClipPropertyCommand("clip-v1-1", { opacity: i % 2 === 0 ? 50 : 51 }),
      );
    }
    const state = useProjectStore.getState();
    expect(state.past.length).toBe(MAX_HISTORY_STEPS);
    expect(MAX_HISTORY_STEPS).toBe(200);
    // Undo still works after the cap: 200 undos return to the oldest kept state.
    for (let i = 0; i < 200; i += 1) useProjectStore.getState().undo();
    expect(useProjectStore.getState().canUndo()).toBe(false);
  });

  it("coalesced Inspector edits merge into one undo step", () => {
    const store = useProjectStore.getState();
    const key = "transform:clip-v1-1:x";
    store.dispatch(setClipPropertyCommand("clip-v1-1", { transform: { x: 10 } }), {
      coalesceKey: key,
    });
    store.dispatch(setClipPropertyCommand("clip-v1-1", { transform: { x: 20 } }), {
      coalesceKey: key,
    });
    store.dispatch(setClipPropertyCommand("clip-v1-1", { transform: { x: 30 } }), {
      coalesceKey: key,
    });
    let state = useProjectStore.getState();
    expect(state.past.length).toBe(1);
    expect(
      findClipLocation(state.project, "clip-v1-1")?.clip.transform.x,
    ).toBe(30);

    state.undo();
    state = useProjectStore.getState();
    expect(state.past.length).toBe(0);
    // One undo restores the value from before the whole drag.
    expect(
      findClipLocation(state.project, "clip-v1-1")?.clip.transform.x,
    ).toBe(0);
    // And redo reapplies the final value of the run.
    state.redo();
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip
        .transform.x,
    ).toBe(30);
  });

  it("no-op commands create no history entry and do not mark dirty", () => {
    const store = useProjectStore.getState();
    // Splitting at the clip's own start is a no-op.
    store.dispatch(
      // Deliberately invalid split point: covered by the command tests.
      moveClipCommand("clip-v1-1", 0),
    );
    const state = useProjectStore.getState();
    expect(state.past.length).toBe(0);
    expect(state.dirty).toBe(false);
  });

  it("selection is not undoable and does not mark dirty", () => {
    const store = useProjectStore.getState();
    store.selectClip("clip-v1-1");
    expect(useProjectStore.getState().selectedClipId).toBe("clip-v1-1");
    expect(useProjectStore.getState().dirty).toBe(false);
    store.selectClip(null);
    expect(useProjectStore.getState().selectedClipId).toBeNull();
  });
});

describe("project store — save / open (Step 5)", () => {
  beforeEach(() => {
    resetStore();
  });

  it("markSaved clears dirty; a later edit marks dirty again", () => {
    const store = useProjectStore.getState();
    store.dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    expect(useProjectStore.getState().dirty).toBe(true);

    useProjectStore.getState().markSaved();
    expect(useProjectStore.getState().dirty).toBe(false);

    useProjectStore.getState().dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    expect(useProjectStore.getState().dirty).toBe(true);
  });

  it("undoing back to the saved state clears dirty; undoing past it marks dirty", () => {
    const store = useProjectStore.getState();
    store.dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    useProjectStore.getState().markSaved(); // saved state = moved clip
    expect(useProjectStore.getState().dirty).toBe(false);

    // Undo to the seed: the project no longer matches the saved file.
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().dirty).toBe(true);
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-3")?.clip
        .timelineStartUs,
    ).toBe(secondsToUs(32.4));

    // Redo returns to the saved state: clean again.
    useProjectStore.getState().redo();
    expect(useProjectStore.getState().dirty).toBe(false);
  });

  it("loadProject with markSaved opens a project clean, with undoable history", () => {
    const opened = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    useProjectStore.getState().loadProject(opened, { markSaved: true });

    const state = useProjectStore.getState();
    expect(state.project).toEqual(opened);
    expect(state.dirty).toBe(false);
    expect(state.canUndo()).toBe(true); // opening is an undoable command
    expect(state.selectedClipId).toBeNull();

    // Undoing the open brings back the seed project (and marks dirty,
    // because the seed is not the opened file).
    state.undo();
    expect(useProjectStore.getState().project).toEqual(buildSeedProject());
    expect(useProjectStore.getState().dirty).toBe(true);
  });

  it("loadProject without markSaved (crash recovery) stays dirty", () => {
    const recovered = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    useProjectStore.getState().loadProject(recovered);

    const state = useProjectStore.getState();
    expect(state.project).toEqual(recovered);
    expect(state.dirty).toBe(true); // not saved to a file yet
  });

  it("loadProject with an identical project creates no history entry", () => {
    const store = useProjectStore.getState();
    store.loadProject(buildSeedProject(), { markSaved: true });
    expect(useProjectStore.getState().past.length).toBe(0);
    expect(useProjectStore.getState().dirty).toBe(false);
  });
});
