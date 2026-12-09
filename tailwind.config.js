/**
 * Theme tokens (spec §3 dark tokens + Step 4 light theme).
 *
 * Every colour is a CSS variable holding space-separated RGB channels,
 * e.g. `--color-workspace: 11 12 16`. Tailwind reads them as
 * `rgb(var(--color-workspace) / <alpha-value>)`, so opacity modifiers
 * (`bg-accent/15`, `border-accent/50`, …) keep working in both themes.
 *
 * Dark theme = the exact spec §3 tokens. Light theme values were
 * chosen for 4.5:1 text contrast on white, verified by computation
 * (see README): accent #00708F is 5.65:1 on white and 4.73:1 on
 * raised #E9EBEE — #00D4FF would be 1.83:1 on white, so it is NOT
 * used for text in the light theme. Track colours are darkened the
 * same way (video #2563EB 5.17:1, audio #0F766E 5.47:1, text #B45309
 * 5.02:1, effect #7E22CE 6.98:1 on white).
 */

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        workspace: "rgb(var(--color-workspace) / <alpha-value>)",
        panel: "rgb(var(--color-panel) / <alpha-value>)",
        raised: "rgb(var(--color-raised) / <alpha-value>)",
        lane: "rgb(var(--color-lane) / <alpha-value>)",
        hairline: "rgb(var(--color-hairline) / <alpha-value>)",
        ink: {
          DEFAULT: "rgb(var(--color-ink) / <alpha-value>)",
          secondary: "rgb(var(--color-ink-secondary) / <alpha-value>)",
          disabled: "rgb(var(--color-ink-disabled) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--color-accent) / <alpha-value>)",
          dim: "rgb(var(--color-accent-dim) / <alpha-value>)",
        },
        /** Text on a filled accent surface (Export button). Dark text
         * on cyan in dark mode, white text on dark cyan in light mode. */
        onaccent: "rgb(var(--color-on-accent) / <alpha-value>)",
        danger: "rgb(var(--color-danger) / <alpha-value>)",
        success: "rgb(var(--color-success) / <alpha-value>)",
        warning: "rgb(var(--color-warning) / <alpha-value>)",
        track: {
          video: "rgb(var(--color-track-video) / <alpha-value>)",
          audio: "rgb(var(--color-track-audio) / <alpha-value>)",
          text: "rgb(var(--color-track-text) / <alpha-value>)",
          effect: "rgb(var(--color-track-effect) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      borderRadius: {
        panel: "4px",
        control: "6px",
      },
      spacing: {
        1: "4px",
        2: "8px",
        3: "12px",
        4: "16px",
      },
      transitionDuration: {
        ui: "150ms",
      },
    },
  },
  plugins: [],
};
