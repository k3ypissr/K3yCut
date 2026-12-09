/**
 * .cube LUT parsing + sampling tests (Step 10).
 */

import { describe, expect, it } from "vitest";
import { LutParseError, applyLutToImageData, parseCube, sampleLut } from "./lut";

/** Identity 2×2×2 LUT: output == input at every grid point. */
const IDENTITY_2 = `TITLE "Identity 2"
LUT_3D_SIZE 2
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`;

/** 2×2×2 LUT that inverts red only. */
const INVERT_RED_2 = `LUT_3D_SIZE 2
1.0 0.0 0.0
0.0 0.0 0.0
1.0 1.0 0.0
0.0 1.0 0.0
1.0 0.0 1.0
0.0 0.0 1.0
1.0 1.0 1.0
0.0 1.0 1.0
`;

describe("parseCube", () => {
  it("parses an identity LUT with title and size", () => {
    const lut = parseCube(IDENTITY_2);
    expect(lut.title).toBe("Identity 2");
    expect(lut.size).toBe(2);
    expect(lut.data.length).toBe(24);
    expect(sampleLut(lut, 0, 0, 0)).toEqual([0, 0, 0]);
    expect(sampleLut(lut, 1, 1, 1)).toEqual([1, 1, 1]);
  });

  it("interpolates linearly between grid points", () => {
    const lut = parseCube(IDENTITY_2);
    const [r, g, b] = sampleLut(lut, 0.5, 0.25, 0.75);
    expect(r).toBeCloseTo(0.5, 6);
    expect(g).toBeCloseTo(0.25, 6);
    expect(b).toBeCloseTo(0.75, 6);
  });

  it("applies a red-inverting LUT", () => {
    const lut = parseCube(INVERT_RED_2);
    expect(sampleLut(lut, 0, 0, 0)[0]).toBeCloseTo(1, 6);
    expect(sampleLut(lut, 1, 0, 0)[0]).toBeCloseTo(0, 6);
    expect(sampleLut(lut, 0.5, 0, 0)[0]).toBeCloseTo(0.5, 6);
    // Green and blue pass through unchanged.
    expect(sampleLut(lut, 0, 1, 1)[1]).toBeCloseTo(1, 6);
    expect(sampleLut(lut, 0, 1, 1)[2]).toBeCloseTo(1, 6);
  });

  it("rescales 0..255 files to 0..1", () => {
    const lut = parseCube(`LUT_3D_SIZE 2
0 0 0
255 0 0
0 255 0
255 255 0
0 0 255
255 0 255
0 255 255
255 255 255
`);
    expect(sampleLut(lut, 1, 0, 0)).toEqual([1, 0, 0]);
    expect(sampleLut(lut, 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.5, 6);
  });

  it("honours DOMAIN_MIN / DOMAIN_MAX", () => {
    const lut = parseCube(`LUT_3D_SIZE 2
DOMAIN_MIN 0.0 0.0 0.0
DOMAIN_MAX 0.5 0.5 0.5
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`);
    // Input 0.5 maps to the top of the domain -> grid point (1,*,*).
    expect(sampleLut(lut, 0.5, 0, 0)[0]).toBeCloseTo(1, 6);
    expect(sampleLut(lut, 1, 0, 0)[0]).toBeCloseTo(1, 6);
  });

  it("rejects missing size, wrong entry counts, 1D LUTs, and oversize LUTs", () => {
    expect(() => parseCube("0.0 0.0 0.0\n")).toThrow(LutParseError);
    expect(() => parseCube("LUT_3D_SIZE 2\n0.0 0.0 0.0\n")).toThrow(/Expected 8 LUT entries/);
    expect(() =>
      parseCube("LUT_1D_SIZE 4\n0.0 0.0 0.0\n0.3 0.3 0.3\n0.6 0.6 0.6\n1.0 1.0 1.0\n"),
    ).toThrow(/1D LUTs are not supported/);
    expect(() => parseCube("LUT_3D_SIZE 65\n")).toThrow(/larger than the supported maximum/);
    expect(() => parseCube("LUT_3D_SIZE 2\n0.0 0.0 nope\n0.0 0.0 0.0\n0.0 0.0 0.0\n0.0 0.0 0.0\n0.0 0.0 0.0\n0.0 0.0 0.0\n0.0 0.0 0.0\n0.0 0.0 0.0\n")).toThrow(LutParseError);
  });
});

describe("applyLutToImageData", () => {
  it("rewrites pixels through the LUT and leaves alpha alone", () => {
    const lut = parseCube(INVERT_RED_2);
    // Two pixels: red (255,0,0,200) and grey (128,128,128,255).
    const data = new Uint8ClampedArray([255, 0, 0, 200, 128, 128, 128, 255]);
    applyLutToImageData(data, lut);
    expect(data[0]).toBe(0); // red inverted
    expect(data[1]).toBe(0);
    expect(data[2]).toBe(0);
    expect(data[3]).toBe(200); // alpha untouched
    expect(data[4]).toBe(127); // 128 inverted -> ~127
    expect(data[5]).toBe(128);
    expect(data[6]).toBe(128);
    expect(data[7]).toBe(255);
  });
});
