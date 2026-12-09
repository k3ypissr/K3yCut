/**
 * Light / dark theme (Step 4).
 *
 * Persisted in localStorage under `k3ycut:theme` (separate from the
 * layout key `k3ycut:layout:v1`). Default is LIGHT: on the very first
 * visit — no stored choice — the app opens in the light theme
 * regardless of the OS `prefers-color-scheme` setting. After that
 * the stored choice wins and the OS setting is ignored. Applied via
 * `data-theme` on `<html>`; `main.tsx` applies it before React
 * renders, and `index.html` carries the same logic inline so there
 * is no dark flash on load in the light default.
 */

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "k3ycut:theme";

export function loadTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Storage unavailable (private mode, tests) — fall through.
  }
  // No stored choice: light is the default, whatever the OS says.
  return "light";
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage unavailable — the attribute still applies for this visit.
  }
}

export function toggleTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}
