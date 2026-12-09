/**
 * Public surface of the project model (Step 4).
 *
 * UI code imports from here (or from the individual modules). The
 * timeline model (`src/timeline/model.ts`) keeps its own pure
 * move/trim helpers for the 500-clip debug dataset, which deliberately
 * does NOT go through the store.
 */

export * from "./types";
export * from "./validate";
export * from "./commands";
export * from "./seed";
export * from "./store";
export * from "./adapter";
export * from "./file";
export * from "./autosave";
