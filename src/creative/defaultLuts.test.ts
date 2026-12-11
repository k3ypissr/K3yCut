/**
 * Built-in LUT library tests (fix round 9).
 *
 * Every generated cube must parse with the app's own parser, be a
 * real non-identity transform, and differ from the other looks.
 * The save/open check proves a built-in stored the same way as an
 * imported LUT (full cube text in the effect params) survives a
 * `.k3y` serialize/parse round-trip byte-for-byte.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_LUTS, DEFAULT_LUT_SIZE, defaultLutById } from "./defaultLuts";
import { parseCube, sampleLut } from "./lut";
import { buildSeedProject, findClipLocation } from "../project";
import { parseProjectFile, serializeProject } from "../project/file";

const SAMPLE_POINTS: Array<[number, number, number]> = [
  [0, 0, 0],
  [0.25, 0.35, 0.45],
  [0.72, 0.48, 0.3],
  [0.2, 0.65, 0.85],
  [1, 1, 1],
];

describe("built-in LUT library", () => {
  it("ships ten uniquely named looks with descriptions", () => {
    expect(DEFAULT_LUTS).toHaveLength(10);
    expect(new Set(DEFAULT_LUTS.map((lut) => lut.id)).size).toBe(10);
    expect(new Set(DEFAULT_LUTS.map((lut) => lut.name)).size).toBe(10);
    for (const lut of DEFAULT_LUTS) {
      expect(lut.description.length).toBeGreaterThan(10);
      expect(lut.size).toBe(DEFAULT_LUT_SIZE);
      expect(defaultLutById(lut.id)).toBe(lut);
    }
    expect(defaultLutById("not-a-lut")).toBeNull();
  });

  it("every generated cube parses and is a distinct non-identity transform", async () => {
    const signatures = new Set<string>();
    for (const lut of DEFAULT_LUTS) {
      const cubeText = await lut.loadCubeText();
      const parsed = parseCube(cubeText);
      expect(parsed.title).toBe(lut.name);
      expect(parsed.size).toBe(DEFAULT_LUT_SIZE);
      expect(parsed.data).toHaveLength(DEFAULT_LUT_SIZE ** 3 * 3);

      const samples = SAMPLE_POINTS.map(([r, g, b]) =>
        sampleLut(parsed, r, g, b),
      );
      const identityDistance = samples.reduce(
        (sum, sample, index) =>
          sum +
          Math.abs(sample[0] - (SAMPLE_POINTS[index]?.[0] ?? 0)) +
          Math.abs(sample[1] - (SAMPLE_POINTS[index]?.[1] ?? 0)) +
          Math.abs(sample[2] - (SAMPLE_POINTS[index]?.[2] ?? 0)),
        0,
      );
      expect(identityDistance).toBeGreaterThan(0.05);
      signatures.add(
        samples
          .flat()
          .map((value) => value.toFixed(4))
          .join(","),
      );
    }
    expect(signatures.size).toBe(DEFAULT_LUTS.length);
  });

  it("Black & White maps color to equal RGB channels", async () => {
    const lut = defaultLutById("black-and-white");
    expect(lut).not.toBeNull();
    const parsed = parseCube(await lut!.loadCubeText());
    const [r, g, b] = sampleLut(parsed, 0.8, 0.35, 0.15);
    expect(r).toBeCloseTo(g, 6);
    expect(g).toBeCloseTo(b, 6);
  });

  it("a built-in LUT survives a .k3y save/open round-trip", async () => {
    const lut = DEFAULT_LUTS[0]!;
    const cubeText = await lut.loadCubeText();
    const project = buildSeedProject();
    const location = findClipLocation(project, "clip-v1-1");
    expect(location).not.toBeNull();
    location!.clip.effects.push({
      id: "fx-lut-built-in-test",
      shaderId: "lut",
      params: {
        lutName: lut.name,
        lutSize: lut.size,
        cubeText,
        builtInLutId: lut.id,
        intensity: 65,
      },
    });

    const saved = serializeProject(project);
    const reopened = parseProjectFile(saved);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(serializeProject(reopened.project)).toBe(saved);
    const effect = findClipLocation(
      reopened.project,
      "clip-v1-1",
    )?.clip.effects.find((candidate) => candidate.shaderId === "lut");
    expect(effect?.params).toMatchObject({
      lutName: lut.name,
      lutSize: lut.size,
      builtInLutId: lut.id,
      intensity: 65,
    });
    expect(effect?.params.cubeText).toBe(cubeText);
    expect(parseCube(String(effect?.params.cubeText)).title).toBe(lut.name);
  });
});
