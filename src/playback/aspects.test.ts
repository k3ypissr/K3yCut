import { describe, expect, it } from "vitest";
import { ASPECTS, aspectById, canvasSizeForAspect, coverRect, fitRect } from "./aspects";

describe("aspectById", () => {
  it("finds each of the five switcher aspects", () => {
    expect(ASPECTS.map((a) => a.id)).toEqual(["16:9", "9:16", "1:1", "4:5", "21:9"]);
    expect(aspectById("9:16")).toEqual({ id: "9:16", width: 9, height: 16 });
  });

  it("falls back to 16:9 for an unknown id", () => {
    expect(aspectById("3:2").id).toBe("16:9");
  });
});

describe("fitRect / coverRect", () => {
  const projectAspect = { id: "project", width: 16, height: 9 };

  it("16:9 frame fills a 16:9 canvas exactly", () => {
    expect(fitRect(960, 540, projectAspect)).toEqual({ x: 0, y: 0, width: 960, height: 540 });
    expect(coverRect(960, 540, projectAspect)).toEqual({ x: 0, y: 0, width: 960, height: 540 });
  });

  it("16:9 frame letterboxes inside a 9:16 canvas", () => {
    const fit = fitRect(540, 960, projectAspect);
    expect(fit.width).toBe(540);
    expect(fit.height).toBeCloseTo(303.75);
    expect(fit.y).toBeCloseTo((960 - 303.75) / 2);
    // The blur fill covers the whole canvas (taller than the frame).
    const cover = coverRect(540, 960, projectAspect);
    expect(cover.height).toBe(960);
    expect(cover.width).toBeCloseTo(1706.67);
  });

  it("16:9 frame pillarboxes inside a 1:1 canvas", () => {
    const fit = fitRect(540, 540, projectAspect);
    expect(fit).toEqual({ x: 0, y: 118.125, width: 540, height: 303.75 });
  });
});

describe("canvasSizeForAspect", () => {
  it("sizes the canvas long edge to the quality", () => {
    expect(canvasSizeForAspect(aspectById("16:9"), 960)).toEqual({ width: 960, height: 540 });
    expect(canvasSizeForAspect(aspectById("9:16"), 960)).toEqual({ width: 540, height: 960 });
    expect(canvasSizeForAspect(aspectById("1:1"), 960)).toEqual({ width: 960, height: 960 });
    expect(canvasSizeForAspect(aspectById("21:9"), 960)).toEqual({ width: 960, height: 411 });
  });
});
