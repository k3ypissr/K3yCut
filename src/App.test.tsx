import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { LAYOUT_STORAGE_KEY } from "./layout";
import {
  addAssetsCommand,
  buildSeedProject,
  findClipLocation,
  moveClipCommand,
  serializeProject,
  updateAssetCommand,
  useProjectStore,
} from "./project";
import { clearImportedFiles, registerImportedFile } from "./media/registry";
import type { Asset } from "./project";
import { recordSaved, writeAutosave } from "./project/autosave";
import { secondsToUs } from "./timeline/time";

describe("Editor shell (Step 2)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    // The project store is a module singleton — reset it per test so
    // edits from one test never leak into the next.
    useProjectStore.getState().resetProject(buildSeedProject());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the menu bar, title bar, three panels, timeline, and status bar", async () => {
    render(<App />);

    for (const label of ["File", "Edit", "Clip", "Sequence", "Effects", "Captions", "View", "Help"]) {
      expect(screen.getByRole("menuitem", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByText("K3yCut")).toBeInTheDocument();
    // Step 4: dirty starts false, so no `*` until the first edit.
    expect(screen.getByText("Untitled Project")).toBeInTheDocument();
    expect(screen.queryByText("Untitled Project*")).not.toBeInTheDocument();
    for (const workspace of ["Edit", "Color", "Audio", "Captions", "Effects"]) {
      expect(screen.getByRole("tab", { name: `${workspace} workspace` })).toBeInTheDocument();
    }
    // Panel header labels were removed (fix round 2) — the headers
    // are slim button-only strips now. The panels are identified by
    // their controls instead, which still work.
    expect(screen.queryByText("Project")).not.toBeInTheDocument();
    expect(screen.queryByText("Program")).not.toBeInTheDocument();
    expect(screen.queryByText("Inspector")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Collapse Project panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximise Inspector panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximise Program panel")).toBeInTheDocument();
    // The "TIMELINE" header bar was removed (workspaces fix) — the
    // timeline is identified by its toolbar + canvas instead.
    expect(screen.getByLabelText("Timeline canvas — ruler, tracks, clips, playhead. Drag the ruler or the playhead to scrub; drag clips to move them; drag clip edges to trim; with the Razor tool, hover shows the exact cut frame and click cuts there.")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximize timeline")).toBeInTheDocument();
    expect(screen.queryByText("Move / trim / split / delete are undoable (Ctrl+Z)")).not.toBeInTheDocument();
    expect(screen.getByText("1920×1080 · 30 fps")).toBeInTheDocument();
    expect(screen.getByText("Web · browser")).toBeInTheDocument();
    expect(screen.getByText("Idle")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("v0.1.0")).toBeInTheDocument();
    });
  });

  it("fix round 2: Project tab row scrolls into view on tab change, and the timeline has a thin visible scrollbar", () => {
    render(<App />);

    // The tab strip shows no visible scrollbar (global rule) but the
    // active tab is scrolled into view when it changes — jsdom has
    // no scrollIntoView, so define one for this test and remove it
    // afterwards.
    const scrollIntoView = vi.fn();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const original = proto.scrollIntoView;
    proto.scrollIntoView = scrollIntoView;
    try {
      fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
      expect(screen.getByRole("tab", { name: "Effects tab" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      if (original === undefined) {
        delete proto.scrollIntoView;
      } else {
        proto.scrollIntoView = original;
      }
    }

    // The timeline's thin scrollbar is a custom pointer-driven thumb
    // (the only visible scrollbar in the app), role=slider, driven
    // by the same scrollUs as the canvas. The tab row's no-scrollbar
    // proof is the Playwright check (jsdom has no layout for it).
    const bar = screen.getByTestId("timeline-scrollbar");
    expect(bar).toBeInTheDocument();
    const thumb = screen.getByTestId("timeline-scrollbar-thumb");
    expect(thumb).toBeInTheDocument();
    expect(thumb).toHaveAttribute("role", "slider");
    expect(screen.getByTestId("project-tab-row")).toBeInTheDocument();
  });

  it("Step 4: an edit marks the project dirty (*) and undo clears it; Undo/Redo enable", () => {
    render(<App />);

    const undoButton = screen.getByLabelText("Undo");
    const redoButton = screen.getByLabelText("Redo");
    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();

    act(() => {
      useProjectStore
        .getState()
        .dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    });
    expect(screen.getByText("Untitled Project*")).toBeInTheDocument();
    expect(undoButton).not.toBeDisabled();

    fireEvent.click(undoButton);
    expect(screen.getByText("Untitled Project")).toBeInTheDocument();
    expect(screen.queryByText("Untitled Project*")).not.toBeInTheDocument();
    expect(redoButton).not.toBeDisabled();
  });

  it("Step 4: theme toggle switches to dark and persists; Program monitor has no meter strip", () => {
    render(<App />);

    // Light is the first-visit default now (workspaces fix) — no
    // stored choice means light, regardless of the OS setting.
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.click(screen.getByLabelText("Switch to dark theme"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("k3ycut:theme")).toBe("dark");
    fireEvent.click(screen.getByLabelText("Switch to light theme"));
    expect(document.documentElement.dataset.theme).toBe("light");

    // The Program meter strip was removed in Step 4 (the timeline's
    // right-edge meters are a different element and stay).
    expect(screen.queryByLabelText("Audio meters (mock levels)")).not.toBeInTheDocument();
    expect(screen.queryByText(/−12 dB \(mock\)/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Timeline audio meters (mock)")).toBeInTheDocument();
  });

  it("renders 6 mock media items in the Media tab", () => {
    render(<App />);

    for (const name of [
      "clip-01.mp4",
      "clip-02.mp4",
      "b-roll-city.mp4",
      "interview-a.mp4",
      "drone-sunset.mp4",
      "title-card.png",
    ]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }

    // Fix round 4: the long helper paragraph under the media list is
    // gone — its import/cache facts live in the dropzone's tooltip.
    expect(screen.queryByText(/6 sample items below/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Imported files are cached in this browser/)).not.toBeInTheDocument();
    expect(screen.getByTestId("media-dropzone").getAttribute("title")).toMatch(/Ctrl\+I/);
  });

  it("shows honest empty states on the non-media Project tabs", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("tab", { name: "Audio tab" }));
    expect(screen.getByText(/Audio files import with the rest of your media/)).toBeInTheDocument();
    expect(screen.getByText(/press Ctrl\+I/)).toBeInTheDocument();

    // Fix round 3: the Effects tab shows 12 default presets even
    // with nothing selected (disabled until a clip is picked).
    // Fix round 4: the intro paragraph is gone — the tiles explain
    // themselves via tooltips, so the tab is never a blank wall and
    // no description bar eats vertical space.
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    expect(screen.queryByText(/Pick a clip on the timeline, then tap an effect to apply it/)).not.toBeInTheDocument();
    expect(screen.getByText("Vivid")).toBeInTheDocument();
    expect(screen.getByText("Black & White")).toBeInTheDocument();
    expect(screen.getByText("Vignette")).toBeInTheDocument();
    expect(screen.getByTestId("effect-preset-bw")).toBeDisabled();

    // Step 10: the Text tab offers to add a title clip.
    fireEvent.click(screen.getByRole("tab", { name: "Text tab" }));
    expect(screen.getByRole("button", { name: /Add title clip/ })).toBeInTheDocument();

    // Step 10: the Transitions tab lists the registry, Glitch honestly disabled.
    // Fix round 4: the "A transition blends…" description bar is gone —
    // the explanation lives in the Transitions tab button's tooltip.
    fireEvent.click(screen.getByRole("tab", { name: "Transitions tab" }));
    expect(screen.queryByText(/A transition blends the end of one clip/)).not.toBeInTheDocument();
    expect(screen.getByText("Dissolve")).toBeInTheDocument();
    expect(screen.getByText(/per-slice displacement/)).toBeInTheDocument();

    // Stickers still arrive in Step 13.
    fireEvent.click(screen.getByRole("tab", { name: "Stickers tab" }));
    expect(screen.getByText(/No stickers yet/)).toBeInTheDocument();
    expect(screen.getByText(/stickers arrive in Step 13/)).toBeInTheDocument();
  });

  it("collapses the Project panel to an icon rail and expands it again", () => {
    render(<App />);

    fireEvent.click(screen.getByLabelText("Collapse Project panel"));
    expect(screen.getByLabelText("Expand Project panel")).toBeInTheDocument();
    expect(screen.queryByText("clip-01.mp4")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Expand Project panel"));
    expect(screen.getByText("clip-01.mp4")).toBeInTheDocument();
  });

  it("maximises the Inspector panel and restores it", () => {
    render(<App />);

    fireEvent.click(screen.getByLabelText("Maximise Inspector panel"));
    expect(screen.getByLabelText("Restore Inspector panel")).toBeInTheDocument();
    // The other top panels are hidden while one is maximised.
    expect(screen.queryByText("clip-01.mp4")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Restore Inspector panel"));
    expect(screen.getByText("clip-01.mp4")).toBeInTheDocument();
  });

  it("Simple mode hides the Color and Animation sections; Pro shows them", () => {
    render(<App />);

    // Pro by default: sections exist (collapsed, but their headers render).
    expect(screen.getByRole("button", { name: "Color" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Animation" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Simple mode" }));
    expect(screen.queryByRole("button", { name: "Color" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Animation" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pro mode" }));
    expect(screen.getByRole("button", { name: "Color" })).toBeInTheDocument();
  });

  it("workspace switch persists to localStorage", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("tab", { name: "Color workspace" }));
    const stored = JSON.parse(
      window.localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "{}",
    ) as { workspace?: string };
    expect(stored.workspace).toBe("color");
  });

  it("fix round 4: clip animation presets apply keyframes and toggle off", () => {
    render(<App />);

    // Select "Interview A" (clip-v1-1) via the store — the timeline
    // is canvas, so unit tests select through the store.
    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    expect(screen.getByTestId("animation-preset-zoom-in")).toBeInTheDocument();
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("animation-preset-fly-zoom")).toBeInTheDocument();
    expect(screen.getByTestId("animation-preset-shake")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("animation-preset-zoom-in"));
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "true");
    const clip = findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip;
    expect(clip?.keyframes).toEqual([
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", timeUs: 1_000_000, value: 100, curve: "EaseOut" },
    ]);

    // Toggle off removes the preset's keyframes; undo brings them back.
    fireEvent.click(screen.getByTestId("animation-preset-zoom-in"));
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "false");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([]);
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "true");
  });

  it("fix round 5: trending presets apply keyframes and toggle off", () => {
    render(<App />);

    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    expect(screen.getByTestId("trending-preset-beat-zoom")).toBeInTheDocument();
    expect(screen.getByTestId("trending-preset-ken-burns")).toBeInTheDocument();
    expect(screen.getByTestId("trending-preset-speed-ramp")).toBeInTheDocument();

    // Beat Zoom pulses scale over the whole 15.6 s clip.
    fireEvent.click(screen.getByTestId("trending-preset-beat-zoom"));
    expect(screen.getByTestId("trending-preset-beat-zoom")).toHaveAttribute("aria-pressed", "true");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([
      { property: "transform.scale", timeUs: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 3_900_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 7_800_000, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 11_700_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 15_600_000, value: 100, curve: "Linear" },
    ]);
    fireEvent.click(screen.getByTestId("trending-preset-beat-zoom"));
    expect(screen.getByTestId("trending-preset-beat-zoom")).toHaveAttribute("aria-pressed", "false");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([]);

    // Speed Ramp writes a speed curve (50% → 200%); toggling it
    // off restores 100%, and undo brings the ramp back.
    fireEvent.click(screen.getByTestId("trending-preset-speed-ramp"));
    expect(screen.getByTestId("trending-preset-speed-ramp")).toHaveAttribute("aria-pressed", "true");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.speedCurve,
    ).toEqual([
      { timeUs: 0, rate: 50 },
      { timeUs: 15_600_000, rate: 200 },
    ]);
    fireEvent.click(screen.getByTestId("trending-preset-speed-ramp"));
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.speedCurve,
    ).toEqual([{ timeUs: 0, rate: 100 }]);
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(screen.getByTestId("trending-preset-speed-ramp")).toHaveAttribute("aria-pressed", "true");
  });

  it("fix round 5: changing the Motion duration re-times the applied animation", () => {
    render(<App />);

    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    fireEvent.click(screen.getByTestId("animation-preset-zoom-in"));
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "true");

    // 1 s -> 2 s: the tile stays active and the keyframes move.
    fireEvent.change(screen.getByLabelText("Animation duration"), { target: { value: "2" } });
    expect(screen.getByTestId("animation-preset-zoom-in")).toHaveAttribute("aria-pressed", "true");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", timeUs: 2_000_000, value: 100, curve: "EaseOut" },
    ]);

    // The Inspector shows the applied preset with its new speed.
    // (Fix round 6: selecting a clip with an applied animation
    // auto-expands the Animation section, so no header click is
    // needed — and clicking it here would collapse it again.)
    expect(screen.getByText("Applied: Zoom In")).toBeInTheDocument();
    expect(screen.getByLabelText("Applied animation duration")).toHaveValue("2");
    // Undo returns the 1 s keyframes (and the Motion select still says 2 s).
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([
      { property: "transform.scale", timeUs: 0, value: 60, curve: "EaseOut" },
      { property: "transform.scale", timeUs: 1_000_000, value: 100, curve: "EaseOut" },
    ]);
  });

  it("fix round 6: speed multiplier re-times a whole-clip animation", () => {
    render(<App />);

    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    fireEvent.click(screen.getByTestId("trending-preset-beat-zoom"));
    expect(screen.getByTestId("trending-preset-beat-zoom")).toHaveAttribute("aria-pressed", "true");

    // The Motion duration does nothing for whole-clip motions: it
    // is disabled while Beat Zoom is applied, with a tooltip
    // pointing at the Inspector speed control.
    const motion = screen.getByLabelText("Animation duration");
    expect(motion).toBeDisabled();
    expect(motion).toHaveAttribute(
      "title",
      "Whole-clip motions don't use a duration — change their speed with the Speed multiplier in the Inspector's Animation section.",
    );

    // Selecting the clip auto-expanded the Inspector Animation
    // section, so the Applied row and its multiplier are visible.
    expect(screen.getByText("Applied: Beat Zoom")).toBeInTheDocument();
    const speed = screen.getByLabelText("Whole-clip animation speed") as HTMLSelectElement;
    expect(speed.value).toBe("1");

    // 1× -> 2×: the tile stays active and the keyframes re-tile
    // (one pulse every 1.95 s over the 15.6 s clip).
    fireEvent.change(speed, { target: { value: "2" } });
    expect(screen.getByTestId("trending-preset-beat-zoom")).toHaveAttribute("aria-pressed", "true");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([
      { property: "transform.scale", timeUs: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 1_950_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 3_900_000, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 5_850_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 7_800_000, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 9_750_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 11_700_000, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 13_650_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 15_600_000, value: 100, curve: "Linear" },
    ]);

    // Undo returns the 1× keyframes.
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([
      { property: "transform.scale", timeUs: 0, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 3_900_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 7_800_000, value: 100, curve: "Linear" },
      { property: "transform.scale", timeUs: 11_700_000, value: 125, curve: "Linear" },
      { property: "transform.scale", timeUs: 15_600_000, value: 100, curve: "Linear" },
    ]);

    // Clicking the tile while it is active at 2× removes the
    // animation (it does not re-apply 1× over it).
    fireEvent.change(speed, { target: { value: "2" } });
    fireEvent.click(screen.getByTestId("trending-preset-beat-zoom"));
    expect(screen.getByTestId("trending-preset-beat-zoom")).toHaveAttribute("aria-pressed", "false");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.keyframes,
    ).toEqual([]);
    // And the Motion dropdown is enabled again with nothing applied.
    expect(screen.getByLabelText("Animation duration")).not.toBeDisabled();
  });

  it("fix round 5: effect strength slider scales the applied preset", () => {
    render(<App />);

    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Effects tab" }));
    fireEvent.click(screen.getByTestId("effect-preset-soft-focus"));
    expect(screen.getByTestId("effect-preset-soft-focus")).toHaveAttribute("aria-pressed", "true");

    // The Strength slider lives in the Inspector Color section.
    fireEvent.click(screen.getByRole("button", { name: "Color" }));
    const slider = screen.getByLabelText("Effect strength") as HTMLInputElement;
    expect(slider.value).toBe("100");
    fireEvent.change(slider, { target: { value: "50" } });
    const effect = findClipLocation(
      useProjectStore.getState().project,
      "clip-v1-1",
    )?.clip.effects.find((e) => e.shaderId === "adjust");
    expect(effect?.params).toEqual({
      exposure: 0,
      contrast: 0,
      saturation: 0,
      sepia: 0,
      hueRotate: 0,
      blurPx: 2,
      presetId: "soft-focus",
      strength: 50,
    });
    // The tile stays active at 50% strength, and undo restores 100%.
    expect(screen.getByTestId("effect-preset-soft-focus")).toHaveAttribute("aria-pressed", "true");
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.effects.find(
        (e) => e.shaderId === "adjust",
      )?.params.strength,
    ).toBe(100);
  });

  it("fix round 9: built-in LUTs apply, tune, toggle off, and undo", async () => {
    render(<App />);

    act(() => {
      useProjectStore.getState().selectClip("clip-v1-1");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Filters/LUTs tab" }));
    expect(screen.getByText("Built-in LUTs")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^default-lut-/)).toHaveLength(10);
    expect(screen.getByText("Cinematic Teal & Orange")).toBeInTheDocument();
    expect(screen.getByText("Night Neon")).toBeInTheDocument();

    const cinematic = screen.getByTestId("default-lut-cinematic-teal-orange");
    expect(cinematic).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(cinematic);
    await waitFor(() => {
      expect(cinematic).toHaveAttribute("aria-pressed", "true");
    });

    const applied = findClipLocation(
      useProjectStore.getState().project,
      "clip-v1-1",
    )?.clip.effects.find((effect) => effect.shaderId === "lut");
    expect(applied?.params).toMatchObject({
      lutName: "Cinematic Teal & Orange",
      lutSize: 17,
      builtInLutId: "cinematic-teal-orange",
    });
    expect(String(applied?.params.cubeText)).toContain("LUT_3D_SIZE 17");

    // The existing Inspector LUT strength slider works on the
    // built-in exactly as it does on an imported cube.
    fireEvent.click(screen.getByRole("button", { name: "Color" }));
    const strength = screen.getByLabelText("LUT strength") as HTMLInputElement;
    expect(strength.value).toBe("100");
    fireEvent.change(strength, { target: { value: "50" } });
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.effects.find(
        (effect) => effect.shaderId === "lut",
      )?.params.intensity,
    ).toBe(50);

    // Clicking the active look removes it; undo restores it with
    // the tuned strength intact.
    fireEvent.click(cinematic);
    expect(cinematic).toHaveAttribute("aria-pressed", "false");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.effects.some(
        (effect) => effect.shaderId === "lut",
      ),
    ).toBe(false);
    act(() => {
      useProjectStore.getState().undo();
    });
    expect(cinematic).toHaveAttribute("aria-pressed", "true");
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip.effects.find(
        (effect) => effect.shaderId === "lut",
      )?.params.intensity,
    ).toBe(50);
  });

  it("fix round 4: no workspace explainer notes in the Inspector", () => {
    render(<App />);

    // The Effects and Captions workspace notes are deleted — the
    // sections themselves stay, the bars go.
    fireEvent.click(screen.getByRole("tab", { name: "Effects workspace" }));
    expect(screen.queryByText(/Effects workspace — the Animation section/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Animation" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Captions workspace" }));
    expect(screen.queryByText(/Captions workspace — auto-captions live/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Select a caption clip on T1 to edit its text below/)).not.toBeInTheDocument();
  });

  it("pressing B selects the Razor tool and V selects Select", () => {
    render(<App />);

    const razor = screen.getByLabelText("Razor tool (B)");
    expect(razor).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(window, { key: "b" });
    expect(razor).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "v" });
    expect(screen.getByLabelText("Select tool (V)")).toHaveAttribute("aria-pressed", "true");
  });

  it("Ctrl+/ opens the Shortcuts dialog and lists steps", () => {
    render(<App />);

    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    expect(screen.getByText("Play / pause")).toBeInTheDocument();
    // Step 9 shortcuts are implemented now ("Now") — nothing in the
    // keymap is left waiting for a later step.
    expect(screen.queryByText("Step 9")).not.toBeInTheDocument();
    expect(screen.getAllByText("Now").length).toBeGreaterThan(0);
  });

  it("Export button opens the export side panel", () => {
    render(<App />);

    expect(screen.queryByTestId("export-panel")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByTestId("export-panel")).toBeInTheDocument();
    expect(screen.getByText("YouTube 1080p")).toBeInTheDocument();
    // GIF is shown disabled with its honest reason, never faked.
    expect(screen.getByText(/GIF export needs a dedicated encoder/i)).toBeInTheDocument();
  });

  it("Ctrl+E opens the export side panel", () => {
    render(<App />);

    fireEvent.keyDown(window, { key: "e", ctrlKey: true });
    expect(screen.getByTestId("export-panel")).toBeInTheDocument();
  });

  it("Space toggles real play; J shuttles reverse, K stops", () => {
    render(<App />);

    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText(/Playing/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: " " });
    expect(screen.queryByText(/Playing/)).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getByText(/Playing −1×/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "k" });
    expect(screen.queryByText(/Playing/)).not.toBeInTheDocument();
  });

  it("timeline is a canvas — no DOM node per clip", () => {
    const { container } = render(<App />);

    expect(container.querySelector("canvas[data-testid='timeline-canvas']")).not.toBeNull();
    // Clip names are drawn on the canvas, not in the DOM.
    expect(screen.queryByText("Interview A")).not.toBeInTheDocument();
    expect(screen.queryByText("Voiceover")).not.toBeInTheDocument();
  });

  it("arrow keys step the playhead one frame; Home returns to 00:00:00:00", () => {
    render(<App />);

    // The timeline header timecode and the monitor timecode both
    // show the shared playhead (Step 8), so each frame appears twice.
    expect(screen.queryAllByText("00:00:00:01")).toHaveLength(0);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.queryAllByText("00:00:00:01")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.queryAllByText("00:00:00:02")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "Home" });
    expect(screen.queryAllByText("00:00:00:01")).toHaveLength(0);
  });

  it("500-clips debug button toggles the dataset and shows the FPS counter", () => {
    render(<App />);

    const button = screen.getByLabelText("Toggle 500-clip debug dataset");
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("timeline-fps")).toHaveTextContent("500 clips");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "false");
  });

  it("S toggles snapping and +/- changes the timeline zoom label", () => {
    render(<App />);

    const snap = screen.getByLabelText("Toggle snapping (S)");
    expect(snap).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(window, { key: "s" });
    expect(snap).toHaveAttribute("aria-pressed", "false");

    expect(screen.getByTestId("timeline-zoom-label")).toHaveTextContent("100%");
    fireEvent.keyDown(window, { key: "+" });
    expect(screen.getByTestId("timeline-zoom-label")).toHaveTextContent("125%");
  });

  it("Reset layout restores the defaults (stored layout equals defaults)", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("tab", { name: "Audio workspace" }));
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reset layout" }));
    const stored = JSON.parse(
      window.localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "{}",
    ) as { workspace?: string; projectTab?: string };
    expect(stored.workspace).toBe("edit");
    expect(screen.getByRole("tab", { name: "Edit workspace" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Layout reset to defaults");
  });
});

describe("Save / open / crash recovery (Step 5)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useProjectStore.getState().resetProject(buildSeedProject());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Stub the browser download so Save can run in jsdom (jsdom has no
   * URL.createObjectURL, so the stubs are assigned, not spied on). */
  function stubDownload() {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (() => "blob:k3ycut-test") as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    return () => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    };
  }

  function editProject() {
    act(() => {
      useProjectStore
        .getState()
        .dispatch(moveClipCommand("clip-v1-1", secondsToUs(2)));
    });
    expect(screen.getByText("Untitled Project*")).toBeInTheDocument();
  }

  function openFileMenu() {
    fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
  }

  it("File menu Save downloads a .k3y and clears the dirty *", () => {
    stubDownload();
    render(<App />);
    editProject();

    openFileMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Save" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved Untitled Project.k3y");
    expect(screen.getByText("Untitled Project")).toBeInTheDocument();
    expect(screen.queryByText("Untitled Project*")).not.toBeInTheDocument();
    expect(useProjectStore.getState().dirty).toBe(false);
  });

  it("Ctrl+S saves and Save As… uses the project name", () => {
    stubDownload();
    render(<App />);
    editProject();

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Saved Untitled Project.k3y");
    expect(useProjectStore.getState().dirty).toBe(false);

    // Another edit (a different clip — clip-v1-1 is already at its
    // clamped max after the first edit), then Save As… downloads again.
    act(() => {
      useProjectStore
        .getState()
        .dispatch(moveClipCommand("clip-v1-3", secondsToUs(1)));
    });
    expect(screen.getByText("Untitled Project*")).toBeInTheDocument();
    openFileMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Save As…" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved Untitled Project.k3y");
    expect(useProjectStore.getState().dirty).toBe(false);
  });

  it("Open loads a .k3y file and replaces the project (clean)", async () => {
    render(<App />);
    const edited = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    const file = new File([serializeProject(edited)], "my-cut.k3y", {
      type: "application/json",
    });
    const input = screen.getByTestId("open-project-input");
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Opened my-cut.k3y");
    });
    expect(useProjectStore.getState().project).toEqual(edited);
    expect(useProjectStore.getState().dirty).toBe(false);
  });

  it("Open rejects a bad .k3y file and keeps the current project", async () => {
    render(<App />);
    const before = useProjectStore.getState().project;
    const file = new File(['{"schemaVersion": 99}'], "bad.k3y", {
      type: "application/json",
    });
    const input = screen.getByTestId("open-project-input");
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/Could not open bad\.k3y/);
    });
    expect(useProjectStore.getState().project).toEqual(before);
  });

  it("recovery prompt appears for a newer autosave; Recover loads it dirty", () => {
    const edited = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    writeAutosave(edited, window.localStorage, Date.now());
    render(<App />);

    expect(
      screen.getByRole("dialog", { name: "Recover autosave" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recover autosave" }));

    expect(screen.queryByRole("dialog", { name: "Recover autosave" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Autosave recovered/);
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip
        .timelineStartUs,
    ).toBe(secondsToUs(2.4)); // +2s clamps at the next clip (18s − 15.6s)
    // Recovered, not saved: the dirty * is on.
    expect(screen.getByText("Untitled Project*")).toBeInTheDocument();
  });

  it("recovery prompt Discard deletes the autosave and keeps the seed project", () => {
    const edited = moveClipCommand("clip-v1-1", secondsToUs(2)).apply(buildSeedProject());
    writeAutosave(edited, window.localStorage, Date.now());
    render(<App />);

    expect(
      screen.getByRole("dialog", { name: "Recover autosave" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard autosave" }));

    expect(screen.queryByRole("dialog", { name: "Recover autosave" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem("k3ycut:autosave:v1")).toBeNull();
    expect(
      findClipLocation(useProjectStore.getState().project, "clip-v1-1")?.clip
        .timelineStartUs,
    ).toBe(secondsToUs(1.2));
  });

  it("no recovery prompt when the autosave predates the last save", () => {
    writeAutosave(buildSeedProject(), window.localStorage, 1000);
    recordSaved(window.localStorage, 2000);
    render(<App />);
    expect(screen.queryByRole("dialog", { name: "Recover autosave" })).not.toBeInTheDocument();
  });
});

describe("Media import (Step 6)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearImportedFiles();
    useProjectStore.getState().resetProject(buildSeedProject());
  });

  afterEach(() => {
    clearImportedFiles();
    vi.restoreAllMocks();
  });

  function importedAsset(): Asset {
    return {
      id: "asset-imported-1",
      sourcePath: "real-clip.mp4",
      sha256: null,
      mediaType: "video",
      durationUs: 5_040_000,
      width: 1280,
      height: 720,
      proxyPath: null,
      waveformCacheKey: null,
      codec: "H.264",
      fps: null,
      audioChannels: null,
      sampleRate: null,
      fileSizeBytes: null,
      offline: false,
      isSample: false,
    };
  }

  it("File menu Import Media… is enabled and Ctrl+I shows no Step 6 toast", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
    expect(screen.getByRole("menuitem", { name: "Import Media…" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Import Media…" }));

    // Ctrl+I opens the picker instead of the old "available in Step 6" toast.
    fireEvent.keyDown(window, { key: "i", ctrlKey: true });
    expect(screen.queryByText(/available in Step 6/)).not.toBeInTheDocument();
  });

  it("seed items are labelled Sample; an import shows Offline + Relink until its file is held", () => {
    render(<App />);

    expect(screen.getAllByText("Sample")).toHaveLength(6);
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();

    act(() => {
      useProjectStore.getState().dispatch(addAssetsCommand([importedAsset()]));
    });
    expect(screen.getByText("real-clip.mp4")).toBeInTheDocument();
    // Duration badge 00:05 and resolution 1280×720 on the grid thumb.
    expect(screen.getByText("1280×720")).toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByLabelText("Relink real-clip.mp4")).toBeInTheDocument();

    // Once the file is held (as Relink does), the relink command
    // re-renders the panel and the Offline badge clears. (The patch
    // must actually change metadata — a patch identical to the stored
    // values is a no-op command, by design.)
    registerImportedFile(
      "asset-imported-1",
      new File(["x"], "real-clip.mp4", { type: "video/mp4" }),
    );
    act(() => {
      useProjectStore
        .getState()
        .dispatch(updateAssetCommand("asset-imported-1", { offline: false, fileSizeBytes: 12345 }));
    });
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Relink real-clip.mp4")).not.toBeInTheDocument();
  });

  it("list view shows the imported asset's metadata line", () => {
    render(<App />);
    act(() => {
      useProjectStore.getState().dispatch(addAssetsCommand([importedAsset()]));
    });

    fireEvent.click(screen.getByLabelText("List view"));
    expect(screen.getByText("1280×720 · H.264")).toBeInTheDocument();
    // Both the imported clip and the 5 s title-card sample show 00:05.
    expect(screen.getAllByText("00:05")).toHaveLength(2);
  });

  it("undoing an import removes the item; relink clears Offline via command", () => {
    render(<App />);
    act(() => {
      useProjectStore.getState().dispatch(addAssetsCommand([importedAsset()]));
    });
    expect(screen.getByText("real-clip.mp4")).toBeInTheDocument();

    act(() => {
      useProjectStore.getState().undo();
    });
    expect(screen.queryByText("real-clip.mp4")).not.toBeInTheDocument();

    act(() => {
      useProjectStore.getState().redo();
    });
    expect(screen.getByText("Offline")).toBeInTheDocument();
    act(() => {
      useProjectStore
        .getState()
        .dispatch(updateAssetCommand("asset-imported-1", { offline: false, sourcePath: "relocated.mp4" }));
    });
    // offline:false alone does not clear the badge while no file is
    // held — availability is derived from the registry, honestly.
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByText("relocated.mp4")).toBeInTheDocument();
  });
});
