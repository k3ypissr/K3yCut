import { describe, expect, it } from "vitest";
import {
  blendModeToComposite,
  drawCompositedFrame,
  drawGizmos,
  fittedLayerSize,
  gizmoHandles,
  hitTestGizmo,
  layerScreenRect,
} from "./compositor";
import type { LayerSource } from "./compositor";
import { evaluateFrame } from "./plan";
import { buildSeedProject } from "../project/seed";
import { DEFAULT_TRANSFORM } from "../project/types";
import type { FrameLayer } from "./plan";

/** A recording stand-in for CanvasRenderingContext2D (jsdom has no canvas). */
interface RecordingCtx {
  calls: string[];
  canvas: { width: number; height: number };
  filter: string;
  globalAlpha: number;
  globalCompositeOperation: string;
  fillStyle: string | CanvasGradient;
  strokeStyle: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineWidth: number;
}

function makeGradient(): CanvasGradient {
  return { addColorStop: () => undefined } as unknown as CanvasGradient;
}

function makeRecordingContext(width: number, height: number): {
  ctx: RecordingCtx & CanvasRenderingContext2D;
  calls: string[];
} {
  const calls: string[] = [];
  const canvas = { width, height };
  let composite = "source-over";
  const ctx = {
    calls,
    canvas,
    filter: "none",
    globalAlpha: 1,
    fillStyle: "#000",
    strokeStyle: "#000",
    font: "",
    textAlign: "",
    textBaseline: "",
    lineWidth: 1,
    save: () => calls.push("save"),
    restore: () => calls.push("restore"),
    translate: (x: number, y: number) => calls.push(`translate(${x},${y})`),
    rotate: (a: number) => calls.push(`rotate(${a})`),
    scale: (x: number, y: number) => calls.push(`scale(${x},${y})`),
    clearRect: () => calls.push("clearRect"),
    fillRect: (x: number, y: number, w: number, h: number) =>
      calls.push(`fillRect(${x},${y},${w},${h})`),
    strokeRect: (x: number, y: number, w: number, h: number) =>
      calls.push(`strokeRect(${x},${y},${w},${h})`),
    drawImage: (...args: unknown[]) => calls.push(`drawImage(${args.length})`),
    fillText: (text: string) => calls.push(`fillText(${text})`),
    createLinearGradient: () => makeGradient(),
    createRadialGradient: () => {
      calls.push("createRadialGradient()");
      return makeGradient();
    },
    arc: (x: number, y: number, r: number) => calls.push(`arc(${x},${y},${r})`),
    beginPath: () => calls.push("beginPath"),
    moveTo: () => calls.push("moveTo"),
    lineTo: () => calls.push("lineTo"),
    closePath: () => calls.push("closePath"),
    fill: () => calls.push("fill"),
    stroke: () => calls.push("stroke"),
    clip: () => calls.push("clip"),
    rect: (x: number, y: number, w: number, h: number) =>
      calls.push(`rect(${x},${y},${w},${h})`),
    roundRect: (x: number, y: number, w: number, h: number) =>
      calls.push(`roundRect(${x},${y},${w},${h})`),
    strokeText: (text: string) => calls.push(`strokeText(${text})`),
    measureText: (text: string) => ({ width: text.length * 10 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(Math.max(0, w * h * 4)),
      width: w,
      height: h,
    }),
    putImageData: () => calls.push("putImageData"),
  } as unknown as RecordingCtx & CanvasRenderingContext2D;
  // Record composite-operation and alpha assignments so blend /
  // transition tests can see them.
  let alpha = 1;
  Object.defineProperty(ctx, "globalAlpha", {
    get: () => alpha,
    set: (value: number) => {
      alpha = value;
      calls.push(`globalAlpha(${value})`);
    },
  });
  Object.defineProperty(ctx, "globalCompositeOperation", {
    get: () => composite,
    set: (value: string) => {
      composite = value;
      calls.push(`composite(${value})`);
    },
  });
  return { ctx, calls };
}

function makeCanvasFactory(offscreenCalls: string[][]) {
  return (width: number, height: number) => {
    const { ctx, calls } = makeRecordingContext(width, height);
    offscreenCalls.push(calls);
    return {
      width,
      height,
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
  };
}

function mockLayer(overrides: Partial<FrameLayer> = {}): FrameLayer {
  return {
    trackId: "V1",
    trackKind: "Video",
    zIndex: 1,
    clipId: "clip-1",
    clipName: "Interview A",
    assetId: "media-interview-a",
    asset: null,
    sourceTimeUs: 800_000,
    transform: { ...DEFAULT_TRANSFORM },
    opacity: 100,
    blendMode: "Normal",
    seed: 33,
    effects: [],
    localTimeUs: 800_000,
    clipDurationUs: 10_000_000,
    ...overrides,
  };
}

describe("blendModeToComposite", () => {
  it("maps all six model blend modes", () => {
    expect(blendModeToComposite("Normal")).toBe("source-over");
    expect(blendModeToComposite("Multiply")).toBe("multiply");
    expect(blendModeToComposite("Screen")).toBe("screen");
    expect(blendModeToComposite("Overlay")).toBe("overlay");
    expect(blendModeToComposite("Darken")).toBe("darken");
    expect(blendModeToComposite("Lighten")).toBe("lighten");
  });
});

describe("fittedLayerSize", () => {
  it("fits 4K into a 1080p canvas", () => {
    expect(fittedLayerSize(3840, 2160, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
  });

  it("pillarboxes a 9:16 source inside 16:9", () => {
    const size = fittedLayerSize(1080, 1920, 1920, 1080);
    expect(size.width).toBeCloseTo(607.5);
    expect(size.height).toBe(1080);
  });
});

describe("layerScreenRect", () => {
  const frameRect = { x: 0, y: 0, width: 960, height: 540 };

  it("default transform fills the frame", () => {
    const rect = layerScreenRect(mockLayer(), 1920, 1080, 1920, 1080, frameRect);
    expect(rect.x).toBeCloseTo(0);
    expect(rect.y).toBeCloseTo(0);
    expect(rect.width).toBeCloseTo(960);
    expect(rect.height).toBeCloseTo(540);
  });

  it("50% scale halves the rect around the centre", () => {
    const layer = mockLayer({ transform: { ...DEFAULT_TRANSFORM, scale: 50 } });
    const rect = layerScreenRect(layer, 1920, 1080, 1920, 1080, frameRect);
    expect(rect.x).toBeCloseTo(240);
    expect(rect.y).toBeCloseTo(135);
    expect(rect.width).toBeCloseTo(480);
    expect(rect.height).toBeCloseTo(270);
  });

  it("a +100 px x offset shifts the rect by the fitted amount", () => {
    const layer = mockLayer({ transform: { ...DEFAULT_TRANSFORM, x: 100 } });
    const rect = layerScreenRect(layer, 1920, 1080, 1920, 1080, frameRect);
    expect(rect.x).toBeCloseTo(50); // 100 project px * (960/1920)
    expect(rect.width).toBeCloseTo(960);
  });
});

describe("gizmo hit testing", () => {
  const rect = { x: 100, y: 50, width: 400, height: 200 };

  it("corners are scale handles", () => {
    expect(hitTestGizmo({ x: 100, y: 50 }, rect)).toEqual({ kind: "scale", corner: "nw" });
    expect(hitTestGizmo({ x: 500, y: 250 }, rect)).toEqual({ kind: "scale", corner: "se" });
  });

  it("inside is a move", () => {
    expect(hitTestGizmo({ x: 300, y: 150 }, rect)).toEqual({ kind: "move" });
  });

  it("outside is nothing", () => {
    expect(hitTestGizmo({ x: 10, y: 10 }, rect)).toBeNull();
    expect(hitTestGizmo({ x: 600, y: 150 }, rect)).toBeNull();
  });

  it("handles sit on the rect corners", () => {
    expect(gizmoHandles(rect).ne).toEqual({ x: 500, y: 50 });
    expect(gizmoHandles(rect).sw).toEqual({ x: 100, y: 250 });
  });
});

describe("drawCompositedFrame", () => {
  const baseOptions = {
    fillMode: "blur" as const,
    projectWidth: 1920,
    projectHeight: 1080,
    projectFps: 30,
    qualityPx: 960,
  };

  it("draws the empty state when no layer is visible", () => {
    const { ctx, calls } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    const plan = evaluateFrame(buildSeedProject(), 50_000_000);
    const info = drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    expect(info.frameRect).toEqual({ x: 0, y: 0, width: 960, height: 540 });
    expect(info.topLayer).toBeNull();
    expect(calls.some((c) => c.includes("No clip at playhead"))).toBe(true);
  });

  it("draws a mock frame for a sample layer and composites it", () => {
    const { ctx, calls } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    const plan = evaluateFrame(buildSeedProject(), 2_000_000);
    expect(plan.layers).toHaveLength(1);
    const info = drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    expect(info.topLayer?.clipId).toBe("clip-v1-1");
    expect(info.topLayerRect).not.toBeNull();
    // The offscreen canvas got the mock frame (name + "Sample frame").
    const offCalls = offscreenCalls[0] ?? [];
    expect(offCalls.some((c) => c.includes("Interview A"))).toBe(true);
    // The main canvas drew the offscreen frame (blur fill + fit = 2 draws).
    expect(calls.filter((c) => c.startsWith("drawImage")).length).toBe(2);
  });

  it("applies the blend mode only above the bottom layer", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    const bottom = mockLayer({ clipId: "bottom", blendMode: "Multiply" });
    const top = mockLayer({ clipId: "top", blendMode: "Multiply", zIndex: 2 });
    const plan = {
      timeUs: 0,
      layers: [bottom, top],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    // Bottom layer: source-over even though its blend is Multiply;
    // top layer: the clip's own blend mode.
    const offCalls = offscreenCalls[0] ?? [];
    const composites = offCalls.filter((c) => c.startsWith("composite("));
    expect(composites).toEqual(["composite(source-over)", "composite(multiply)"]);
  });

  it("draws a waiting placeholder for a not-ready real source", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    const plan = {
      timeUs: 0,
      layers: [mockLayer()],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    const waiting: LayerSource = { kind: "waiting", label: "clip-02.mp4" };
    drawCompositedFrame(ctx, plan, () => waiting, {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    const offCalls = offscreenCalls[0] ?? [];
    expect(offCalls.some((c) => c.includes("clip-02.mp4"))).toBe(true);
  });

  it("9:16 output letterboxes the 16:9 frame", () => {
    const { ctx } = makeRecordingContext(540, 960);
    const offscreenCalls: string[][] = [];
    const plan = evaluateFrame(buildSeedProject(), 2_000_000);
    const info = drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    expect(info.frameRect.width).toBe(540);
    expect(info.frameRect.height).toBeCloseTo(303.75);
    expect(info.frameRect.y).toBeCloseTo((960 - 303.75) / 2);
  });
});

describe("drawGizmos", () => {
  it("strokes the outline and four handles", () => {
    const fresh = makeRecordingContext(960, 540);
    drawGizmos(fresh.ctx, { x: 100, y: 50, width: 400, height: 200 });
    expect(fresh.calls.filter((c) => c.startsWith("strokeRect"))).toHaveLength(1);
    expect(fresh.calls.filter((c) => c.startsWith("rect("))).toHaveLength(4);
  });
});

describe("drawCompositedFrame (Step 10)", () => {
  const baseOptions = {
    fillMode: "color" as const,
    projectWidth: 1920,
    projectHeight: 1080,
    projectFps: 30,
    qualityPx: 960,
  };

  /** Factory that also keeps the created contexts, so tests can read filter / globalAlpha. */
  function capturingFactory(): {
    factory: (width: number, height: number) => HTMLCanvasElement;
    contexts: Array<RecordingCtx & CanvasRenderingContext2D>;
    calls: string[][];
  } {
    const contexts: Array<RecordingCtx & CanvasRenderingContext2D> = [];
    const calls: string[][] = [];
    const factory = (width: number, height: number) => {
      const made = makeRecordingContext(width, height);
      contexts.push(made.ctx);
      calls.push(made.calls);
      return {
        width,
        height,
        getContext: () => made.ctx,
      } as unknown as HTMLCanvasElement;
    };
    return { factory, contexts, calls };
  }

  function textLayer(overrides: Partial<FrameLayer> = {}): FrameLayer {
    return mockLayer({
      trackId: "T1",
      trackKind: "Text",
      zIndex: 3,
      assetId: null,
      text: {
        text: "Hello",
        fontFamily: "Inter, sans-serif",
        fontSize: 96,
        color: "#FFFFFF",
        strokeColor: null,
        strokeWidth: 0,
        shadowColor: null,
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        backgroundColor: null,
        backgroundPadding: 24,
        align: "center",
        animationPresetId: "none",
      },
      ...overrides,
    });
  }

  it("draws a text layer from the model (no file needed)", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [textLayer()],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "text" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    const offCalls = calls[0] ?? [];
    expect(offCalls.some((c) => c === "fillText(Hello)")).toBe(true);
  });

  it("typewriter preset reveals a prefix of the text", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [
        textLayer({
          localTimeUs: 250_000,
          text: {
            text: "Hello",
            fontFamily: "Inter, sans-serif",
            fontSize: 96,
            color: "#FFFFFF",
            strokeColor: null,
            strokeWidth: 0,
            shadowColor: null,
            shadowBlur: 0,
            shadowOffsetX: 0,
            shadowOffsetY: 0,
            backgroundColor: null,
            backgroundPadding: 24,
            align: "center",
            animationPresetId: "typewriter",
          },
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "text" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    const offCalls = calls[0] ?? [];
    expect(offCalls.some((c) => c === "fillText(Hel)")).toBe(true);
    expect(offCalls.some((c) => c === "fillText(Hello)")).toBe(false);
  });

  it("dissolve scales the incoming layer's alpha by progress", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          transition: { typeId: "dissolve", progress: 0.5, role: "incoming" },
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    // Opacity 100% (globalAlpha 1) then the dissolve halves it.
    const offCalls = calls[0] ?? [];
    expect(offCalls).toContain("globalAlpha(0.5)");
  });

  it("wipe clips the incoming layer", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          transition: { typeId: "wipe", progress: 0.5, role: "incoming" },
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    expect((calls[0] ?? []).some((c) => c === "clip")).toBe(true);
  });

  it("applies the adjustment filter string to the layer", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, contexts } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          effects: [
            {
              id: "fx-1",
              shaderId: "adjust",
              params: { exposure: 10, contrast: 0, saturation: 0 },
            },
          ],
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    expect(contexts[0]?.filter).toBe("brightness(1.100)");
  });

  it("runs a .cube LUT over the layer's pixels", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const cubeText = `LUT_3D_SIZE 2
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`;
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          effects: [
            {
              id: "fx-lut",
              shaderId: "lut",
              params: { lutName: "Identity", lutSize: 2, cubeText },
            },
          ],
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    // The LUT path renders the frame into a temp canvas and writes
    // the mapped pixels back — visible here as putImageData.
    const allOffCalls = calls.flat();
    expect(allOffCalls.some((c) => c === "putImageData")).toBe(true);
  });

  it("LUT intensity 0 skips the LUT pass entirely (fix round 5)", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const cubeText = `LUT_3D_SIZE 2
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`;
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          effects: [
            {
              id: "fx-lut",
              shaderId: "lut",
              params: { lutName: "Identity", lutSize: 2, cubeText, intensity: 0 },
            },
          ],
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    // No LUT pass at all: no putImageData on any offscreen canvas.
    const allOffCalls = calls.flat();
    expect(allOffCalls.some((c) => c === "putImageData")).toBe(false);
  });

  it("LUT intensity 50 blends the LUT pass at half alpha (fix round 5)", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const cubeText = `LUT_3D_SIZE 2
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`;
    const plan = {
      timeUs: 0,
      layers: [
        mockLayer({
          effects: [
            {
              id: "fx-lut",
              shaderId: "lut",
              params: { lutName: "Identity", lutSize: 2, cubeText, intensity: 50 },
            },
          ],
        }),
      ],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    const allOffCalls = calls.flat();
    // The LUT is applied on a temp canvas (putImageData) and drawn
    // over the plain frame at 50% alpha.
    expect(allOffCalls.some((c) => c === "putImageData")).toBe(true);
    expect(allOffCalls.some((c) => c === "globalAlpha(0.5)")).toBe(true);
  });

  it("draws the white flash overlay for an active Flash transition", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [mockLayer()],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0.85,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    // The flash is a full-frame white fill on the offscreen canvas.
    expect((calls[0] ?? []).some((c) => c === "fillRect(0,0,960,540)")).toBe(true);
  });

  it("draws the black dip overlay for an active Fade to Black transition (fix round 3)", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const { factory, calls } = capturingFactory();
    const plan = {
      timeUs: 0,
      layers: [mockLayer()],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
      dipAlpha: 1,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: factory,
    });
    // The dip is a full-frame black fill on the offscreen canvas.
    expect((calls[0] ?? []).some((c) => c === "fillRect(0,0,960,540)")).toBe(true);
  });

  it("draws a vignette gradient over a layer with the vignette effect (fix round 3)", () => {
    const { ctx } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    const layer = mockLayer({
      effects: [{ id: "fx-v", shaderId: "vignette", params: { strength: 60 } }],
    });
    const plan = {
      timeUs: 0,
      layers: [layer],
      durationUs: 10_000_000,
      hasVideo: true,
      flashAlpha: 0,
    };
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    // Without the effect there is no vignette pass: draw the same
    // frame with a plain layer and count its gradients.
    const { ctx: ctx2 } = makeRecordingContext(960, 540);
    const offscreenCalls2: string[][] = [];
    drawCompositedFrame(
      ctx2,
      { ...plan, layers: [mockLayer()] },
      () => ({ kind: "mock" }),
      { ...baseOptions, createCanvas: makeCanvasFactory(offscreenCalls2) },
    );
    // The mock frame itself paints radial gradients, so the
    // vignette pass is one *extra* radial gradient, after the frame.
    const countGradients = (calls: string[][]): number =>
      calls.flat().filter((c) => c === "createRadialGradient()").length;
    expect(countGradients(offscreenCalls)).toBe(countGradients(offscreenCalls2) + 1);
  });

  it("renders the new transition types without throwing (fix round 3)", () => {
    for (const shaderId of ["push", "cross-zoom", "iris", "fade-black"]) {
      const project = buildSeedProject();
      project.transitions = [
        {
          id: "tr-1",
          leftClipId: "clip-v1-1",
          rightClipId: "clip-v1-2",
          durationUs: 2_000_000,
          shaderId,
          params: {},
        },
      ];
      const plan = evaluateFrame(project, 16_800_000);
      expect(plan.layers.length).toBeGreaterThanOrEqual(2);
      const { ctx } = makeRecordingContext(960, 540);
      const offscreenCalls: string[][] = [];
      expect(() =>
        drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
          ...baseOptions,
          createCanvas: makeCanvasFactory(offscreenCalls),
        }),
      ).not.toThrow();
    }
    // Iris clips the incoming layer to a growing circle.
    const project = buildSeedProject();
    project.transitions = [
      {
        id: "tr-1",
        leftClipId: "clip-v1-1",
        rightClipId: "clip-v1-2",
        durationUs: 2_000_000,
        shaderId: "iris",
        params: {},
      },
    ];
    const plan = evaluateFrame(project, 16_800_000);
    const { ctx } = makeRecordingContext(960, 540);
    const offscreenCalls: string[][] = [];
    drawCompositedFrame(ctx, plan, () => ({ kind: "mock" }), {
      ...baseOptions,
      createCanvas: makeCanvasFactory(offscreenCalls),
    });
    const allOffCalls = offscreenCalls.flat();
    expect(allOffCalls.some((c) => c.startsWith("arc(0,0,"))).toBe(true);
    expect(allOffCalls.some((c) => c === "clip")).toBe(true);
  });
});
