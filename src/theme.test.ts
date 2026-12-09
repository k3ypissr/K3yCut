/**
 * Light-by-default theme (workspaces fix): with no stored choice the
 * app opens light regardless of the OS setting; a stored choice
 * (dark or light) always wins.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY, loadTheme, toggleTheme } from "./theme";

describe("theme default (light first visit)", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("returns light with no stored choice, even when the OS prefers dark", () => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    vi.spyOn(window, "matchMedia").mockImplementation(
      () =>
        ({
          matches: true,
          media: "(prefers-color-scheme: dark)",
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    expect(loadTheme()).toBe("light");
  });

  it("a stored dark choice wins over the default", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(loadTheme()).toBe("dark");
  });

  it("a stored light choice wins over the default", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    expect(loadTheme()).toBe("light");
  });

  it("toggle flips dark <-> light", () => {
    expect(toggleTheme("light")).toBe("dark");
    expect(toggleTheme("dark")).toBe("light");
  });
});
