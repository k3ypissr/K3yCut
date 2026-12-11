/**
 * Generate K3yCut's built-in .cube LUT library.
 *
 * Run: node scripts/generate-default-luts.mjs
 *
 * Every look below is an original, deterministic color transform
 * written for K3yCut. No LUT data is downloaded or copied from a
 * third-party pack. The output is intentionally 17³: detailed
 * enough for these smooth global grades, while ten files stay
 * small enough to lazy-load in the browser. The app's parser
 * accepts up to 33³ for user-imported files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 17;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "src", "creative", "luts");

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const clampRgb = ([r, g, b]) => [clamp01(r), clamp01(g), clamp01(b)];
const lerp = (a, b, t) => a + (b - a) * t;
const mixRgb = (a, b, t) => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function contrastChannel(value, amount, pivot = 0.5) {
  return clamp01(pivot + (value - pivot) * amount);
}

function contrast(rgb, amount, pivot = 0.5) {
  return rgb.map((value) => contrastChannel(value, amount, pivot));
}

function saturation(rgb, amount) {
  const y = luminance(rgb);
  return clampRgb(rgb.map((value) => y + (value - y) * amount));
}

function vibrance(rgb, amount) {
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const currentSaturation = max === 0 ? 0 : (max - min) / max;
  return saturation(rgb, 1 + amount * (1 - currentSaturation));
}

function liftGammaGain(rgb, lift, gamma, gain) {
  return clampRgb(
    rgb.map((value, channel) => {
      const lifted = value * (1 - lift[channel]) + lift[channel];
      return Math.pow(clamp01(lifted), gamma[channel]) * gain[channel];
    }),
  );
}

/**
 * Add separate shadow and highlight colors. The masks fade through
 * the midtones, which keeps skin and neutral grays comparatively
 * clean while still giving each look a distinct split tone.
 */
function splitTone(
  rgb,
  shadowColor,
  highlightColor,
  shadowAmount,
  highlightAmount,
) {
  const y = luminance(rgb);
  const shadowMask = Math.pow(1 - smoothstep(0.02, 0.62, y), 1.35);
  const highlightMask = Math.pow(smoothstep(0.38, 0.98, y), 1.25);
  return clampRgb(
    rgb.map(
      (value, channel) =>
        value +
        (shadowColor[channel] - 0.5) * shadowAmount * shadowMask +
        (highlightColor[channel] - 0.5) * highlightAmount * highlightMask,
    ),
  );
}

function fade(rgb, blackLift, whiteCeiling) {
  return clampRgb(
    rgb.map((value) => blackLift + value * (whiteCeiling - blackLift)),
  );
}

function channelMix(rgb, matrix) {
  return clampRgb(
    matrix.map(
      ([rWeight, gWeight, bWeight]) =>
        rgb[0] * rWeight + rgb[1] * gWeight + rgb[2] * bWeight,
    ),
  );
}

const LOOKS = [
  {
    file: "cinematic-teal-orange.cube",
    title: "Cinematic Teal & Orange",
    transform(rgb) {
      let out = contrast(rgb, 1.16, 0.48);
      out = vibrance(out, 0.16);
      out = splitTone(out, [0.02, 0.42, 0.5], [1, 0.62, 0.28], 0.16, 0.14);
      return liftGammaGain(
        out,
        [0, 0.008, 0.014],
        [1.02, 1, 0.99],
        [1.03, 1, 0.94],
      );
    },
  },
  {
    file: "vintage-film.cube",
    title: "Vintage Film",
    transform(rgb) {
      let out = fade(rgb, 0.055, 0.94);
      out = channelMix(out, [
        [1.02, 0.08, -0.02],
        [0.04, 0.94, 0.02],
        [-0.04, 0.05, 0.82],
      ]);
      out = saturation(out, 0.72);
      return splitTone(out, [0.34, 0.3, 0.2], [1, 0.86, 0.62], 0.07, 0.08);
    },
  },
  {
    file: "warm-sunset.cube",
    title: "Warm Sunset",
    transform(rgb) {
      let out = liftGammaGain(
        rgb,
        [0.018, 0.004, 0],
        [0.96, 1, 1.08],
        [1.1, 1.01, 0.82],
      );
      out = vibrance(out, 0.22);
      out = contrast(out, 1.08, 0.5);
      return splitTone(out, [0.42, 0.16, 0.34], [1, 0.55, 0.2], 0.08, 0.15);
    },
  },
  {
    file: "cool-blue.cube",
    title: "Cool Blue",
    transform(rgb) {
      let out = liftGammaGain(
        rgb,
        [0, 0.006, 0.02],
        [1.07, 1.01, 0.94],
        [0.86, 0.98, 1.12],
      );
      out = saturation(out, 0.9);
      out = contrast(out, 1.07, 0.5);
      return splitTone(out, [0.05, 0.24, 0.52], [0.62, 0.82, 1], 0.14, 0.1);
    },
  },
  {
    file: "black-and-white.cube",
    title: "Black & White",
    transform(rgb) {
      // A slightly warm-channel-weighted monochrome conversion,
      // rather than a plain desaturation, keeps faces luminous.
      let y = 0.34 * rgb[0] + 0.52 * rgb[1] + 0.14 * rgb[2];
      y = contrastChannel(y, 1.14, 0.49);
      y = fade([y, y, y], 0.012, 0.985)[0];
      return [y, y, y];
    },
  },
  {
    file: "matte-fade.cube",
    title: "Matte Fade",
    transform(rgb) {
      let out = fade(rgb, 0.085, 0.91);
      out = contrast(out, 0.88, 0.53);
      out = saturation(out, 0.78);
      return splitTone(out, [0.36, 0.4, 0.38], [0.98, 0.94, 0.86], 0.05, 0.05);
    },
  },
  {
    file: "vivid-pop.cube",
    title: "Vivid Pop",
    transform(rgb) {
      let out = contrast(rgb, 1.14, 0.5);
      out = vibrance(out, 0.42);
      out = saturation(out, 1.12);
      return liftGammaGain(
        out,
        [0, 0, 0],
        [0.98, 0.99, 0.98],
        [1.02, 1.01, 1.02],
      );
    },
  },
  {
    file: "soft-pastel.cube",
    title: "Soft Pastel",
    transform(rgb) {
      let out = fade(rgb, 0.07, 0.97);
      out = contrast(out, 0.86, 0.55);
      const y = luminance(out);
      out = mixRgb(out, [y, y, y], 0.2);
      out = saturation(out, 0.86);
      return splitTone(out, [0.72, 0.78, 0.92], [1, 0.88, 0.8], 0.07, 0.07);
    },
  },
  {
    file: "night-neon.cube",
    title: "Night Neon",
    transform(rgb) {
      let out = contrast(rgb, 1.22, 0.46);
      out = vibrance(out, 0.38);
      out = channelMix(out, [
        [0.94, -0.04, 0.14],
        [-0.03, 1.02, 0.08],
        [0.12, 0.02, 1.05],
      ]);
      return splitTone(out, [0.02, 0.38, 0.58], [1, 0.18, 0.78], 0.17, 0.13);
    },
  },
  {
    file: "golden-hour.cube",
    title: "Golden Hour",
    transform(rgb) {
      let out = liftGammaGain(
        rgb,
        [0.025, 0.012, 0],
        [0.94, 0.99, 1.07],
        [1.09, 1.02, 0.86],
      );
      out = vibrance(out, 0.18);
      out = contrast(out, 1.04, 0.52);
      return splitTone(out, [0.3, 0.22, 0.16], [1, 0.72, 0.3], 0.07, 0.16);
    },
  },
];

function formatValue(value) {
  return clamp01(value).toFixed(6);
}

function cubeText(look) {
  const lines = [
    `# K3yCut built-in LUT — generated by scripts/generate-default-luts.mjs`,
    `# Original deterministic color transform; no third-party LUT data.`,
    `TITLE "${look.title}"`,
    `LUT_3D_SIZE ${SIZE}`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0",
  ];

  // Adobe .cube order: red changes fastest, then green, then blue.
  for (let b = 0; b < SIZE; b += 1) {
    for (let g = 0; g < SIZE; g += 1) {
      for (let r = 0; r < SIZE; r += 1) {
        const input = [r / (SIZE - 1), g / (SIZE - 1), b / (SIZE - 1)];
        const output = clampRgb(look.transform(input));
        lines.push(output.map(formatValue).join(" "));
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

mkdirSync(OUT_DIR, { recursive: true });
let totalBytes = 0;
for (const look of LOOKS) {
  const text = cubeText(look);
  writeFileSync(join(OUT_DIR, look.file), text, "utf8");
  totalBytes += Buffer.byteLength(text);
  console.log(`${look.file}: ${Buffer.byteLength(text)} bytes`);
}
console.log(
  `Generated ${LOOKS.length} ${SIZE}³ LUTs (${totalBytes} bytes total).`,
);
