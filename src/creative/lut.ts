/**
 * .cube 3D LUT parsing + application (Step 10, web-only).
 *
 * Parses the Adobe `.cube` format (TITLE, LUT_3D_SIZE, optional
 * DOMAIN_MIN/MAX, then size³ `r g b` lines in 0..1 — files that
 * store 0..255 are detected and rescaled). The parsed LUT is a
 * Float32Array in row-major order (r fastest, then g, then b).
 *
 * Application is trilinear interpolation over the LUT cube, run on
 * ImageData by the compositor (`src/playback/compositor.ts`) — the
 * same path for preview and export. LUT_3D_SIZE is capped at 33:
 * larger cubes are rejected with a reason instead of being silently
 * downsampled.
 */

export interface ParsedLut {
  title: string | null;
  size: number;
  /** size³ × 3 floats, row-major (r fastest). */
  data: Float32Array;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
}

export const MAX_LUT_SIZE = 33;

export class LutParseError extends Error {}

/**
 * Parse `.cube` text. Throws LutParseError with a human-readable
 * reason on the first problem found.
 */
export function parseCube(text: string): ParsedLut {
  if (text.length > 2_000_000) {
    throw new LutParseError("LUT file is larger than 2 MB — refusing to parse");
  }
  let title: string | null = null;
  let size: number | null = null;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];
  let lineNo = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    lineNo += 1;
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("TITLE")) {
      const match = /TITLE\s+"([^"]*)"/.exec(line);
      title = match !== null ? match[1] : line.slice(5).trim().replace(/^"|"$/g, "");
      continue;
    }
    if (line.startsWith("LUT_3D_SIZE")) {
      const parts = line.split(/\s+/);
      const parsed = Number(parts[1]);
      if (!Number.isInteger(parsed) || parsed < 2) {
        throw new LutParseError(`Line ${lineNo}: LUT_3D_SIZE must be an integer >= 2`);
      }
      if (parsed > MAX_LUT_SIZE) {
        throw new LutParseError(
          `LUT_3D_SIZE ${parsed} is larger than the supported maximum ${MAX_LUT_SIZE}`,
        );
      }
      size = parsed;
      continue;
    }
    if (line.startsWith("LUT_1D_SIZE") || line.startsWith("LUT_1D_INPUT_RANGE")) {
      throw new LutParseError(`Line ${lineNo}: 1D LUTs are not supported (3D LUTs only)`);
    }
    if (line.startsWith("DOMAIN_MIN")) {
      domainMin = parseDomain(line, lineNo, "DOMAIN_MIN");
      continue;
    }
    if (line.startsWith("DOMAIN_MAX")) {
      domainMax = parseDomain(line, lineNo, "DOMAIN_MAX");
      continue;
    }
    // Data line: three floats.
    const parts = line.split(/\s+/);
    if (parts.length !== 3) {
      throw new LutParseError(`Line ${lineNo}: expected three numbers, got "${line}"`);
    }
    for (const part of parts) {
      const value = Number(part);
      if (!Number.isFinite(value)) {
        throw new LutParseError(`Line ${lineNo}: "${part}" is not a number`);
      }
      values.push(value);
    }
  }
  if (size === null) {
    throw new LutParseError("Missing LUT_3D_SIZE — not a .cube 3D LUT");
  }
  const expected = size * size * size * 3;
  if (values.length !== expected) {
    throw new LutParseError(
      `Expected ${size * size * size} LUT entries (${expected} numbers), got ${values.length / 3} entries`,
    );
  }
  // Some exporters write 0..255 instead of 0..1 — rescale when any
  // value is above 1.
  let max = 0;
  for (const value of values) max = Math.max(max, value);
  const data = new Float32Array(values.length);
  if (max > 1) {
    for (let i = 0; i < values.length; i += 1) {
      data[i] = (values[i] ?? 0) / 255;
    }
  } else {
    data.set(values);
  }
  return { title, size, data, domainMin, domainMax };
}

function parseDomain(
  line: string,
  lineNo: number,
  keyword: string,
): [number, number, number] {
  const parts = line.split(/\s+/).slice(1);
  if (parts.length !== 3) {
    throw new LutParseError(`Line ${lineNo}: ${keyword} needs three numbers`);
  }
  const values = parts.map((p) => Number(p));
  if (values.some((v) => !Number.isFinite(v))) {
    throw new LutParseError(`Line ${lineNo}: ${keyword} has a non-numeric value`);
  }
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0];
}

/** Trilinear sample of a LUT at an RGB point in 0..1. */
export function sampleLut(
  lut: ParsedLut,
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const { size, data, domainMin, domainMax } = lut;
  const scale = (value: number, min: number, max: number): number => {
    const span = max - min;
    if (span <= 0) return 0;
    return Math.min(1, Math.max(0, (value - min) / span)) * (size - 1);
  };
  const x = scale(r, domainMin[0], domainMax[0]);
  const y = scale(g, domainMin[1], domainMax[1]);
  const z = scale(b, domainMin[2], domainMax[2]);
  const x0 = Math.min(size - 2, Math.floor(x));
  const y0 = Math.min(size - 2, Math.floor(y));
  const z0 = Math.min(size - 2, Math.floor(z));
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const index = (ix: number, iy: number, iz: number): number =>
    (iz * size * size + iy * size + ix) * 3;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    // Trilinear: lerp along x, then y, then z.
    const c000 = data[index(x0, y0, z0) + c] ?? 0;
    const c100 = data[index(x0 + 1, y0, z0) + c] ?? 0;
    const c010 = data[index(x0, y0 + 1, z0) + c] ?? 0;
    const c110 = data[index(x0 + 1, y0 + 1, z0) + c] ?? 0;
    const c001 = data[index(x0, y0, z0 + 1) + c] ?? 0;
    const c101 = data[index(x0 + 1, y0, z0 + 1) + c] ?? 0;
    const c011 = data[index(x0, y0 + 1, z0 + 1) + c] ?? 0;
    const c111 = data[index(x0 + 1, y0 + 1, z0 + 1) + c] ?? 0;
    const x00 = c000 + (c100 - c000) * fx;
    const x10 = c010 + (c110 - c010) * fx;
    const x01 = c001 + (c101 - c001) * fx;
    const x11 = c011 + (c111 - c011) * fx;
    const y0v = x00 + (x10 - x00) * fy;
    const y1v = x01 + (x11 - x01) * fy;
    out[c] = y0v + (y1v - y0v) * fz;
  }
  return out;
}

/**
 * Apply a LUT in place to ImageData pixel bytes (RGBA, alpha
 * untouched). Values are clamped to 0..255.
 */
export function applyLutToImageData(data: Uint8ClampedArray, lut: ParsedLut): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = (data[i] ?? 0) / 255;
    const g = (data[i + 1] ?? 0) / 255;
    const b = (data[i + 2] ?? 0) / 255;
    const [nr, ng, nb] = sampleLut(lut, r, g, b);
    data[i] = Math.min(255, Math.max(0, Math.round(nr * 255)));
    data[i + 1] = Math.min(255, Math.max(0, Math.round(ng * 255)));
    data[i + 2] = Math.min(255, Math.max(0, Math.round(nb * 255)));
  }
}
