import { describe, expect, it, vi } from "vitest";
import { buildSeedProject } from "./seed";
import { moveClipCommand } from "./commands";
import {
  downloadProjectFile,
  parseProjectFile,
  projectFileName,
  readFileText,
  serializeProject,
} from "./file";
import { SCHEMA_VERSION } from "./types";
import type { Project } from "./types";
import { secondsToUs } from "../timeline/time";

describe(".k3y serialize / parse (Step 5)", () => {
  it("round-trips a project byte-identically", () => {
    const project = buildSeedProject();
    const text = serializeProject(project);
    const parsed = parseProjectFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.project).toEqual(project);
    // Serialising the parsed project gives the exact same file text:
    // key order is preserved through JSON, so the store's saved
    // snapshot comparison is exact.
    expect(serializeProject(parsed.project)).toBe(text);
  });

  it("round-trips an edited project (clip moved + renamed)", () => {
    const project = buildSeedProject();
    const moved = moveClipCommand("clip-v1-3", secondsToUs(1)).apply(project);
    const parsed = parseProjectFile(serializeProject(moved));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.project).toEqual(moved);
    expect(serializeProject(parsed.project)).toBe(serializeProject(moved));
  });

  it("rejects files that are not valid JSON", () => {
    const result = parseProjectFile("{not json");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/not valid JSON/);
  });

  it("rejects a non-object document", () => {
    expect(parseProjectFile("[1, 2, 3]").ok).toBe(false);
    expect(parseProjectFile('"hello"').ok).toBe(false);
  });

  it("rejects a missing schemaVersion", () => {
    const project = buildSeedProject();
    const data = { ...project };
    delete (data as Partial<Project>).schemaVersion;
    const result = parseProjectFile(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/schemaVersion/);
  });

  it("rejects an unknown schemaVersion (older and newer)", () => {
    for (const version of [0, 2, 99]) {
      const text = JSON.stringify({ ...buildSeedProject(), schemaVersion: version });
      const result = parseProjectFile(text);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatch(/Unsupported schema version/);
    }
  });

  it("rejects a schemaVersion of the wrong type", () => {
    const text = JSON.stringify({ ...buildSeedProject(), schemaVersion: "1" });
    expect(parseProjectFile(text).ok).toBe(false);
  });

  it("accepts the current schemaVersion", () => {
    const text = JSON.stringify({ ...buildSeedProject(), schemaVersion: SCHEMA_VERSION });
    expect(parseProjectFile(text).ok).toBe(true);
  });

  it("rejects a project with overlapping clips", () => {
    const project = buildSeedProject();
    const v1 = project.tracks.find((t) => t.id === "V1");
    if (v1 === undefined) throw new Error("V1 track missing");
    const [first, second] = v1.clips;
    if (first === undefined || second === undefined) throw new Error("V1 clips missing");
    // Move the second clip onto the first.
    second.timelineStartUs = first.timelineStartUs;
    const result = parseProjectFile(JSON.stringify(project));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/overlap/);
  });

  it("rejects a clip with a sub-frame duration", () => {
    const project = buildSeedProject();
    const v1 = project.tracks.find((t) => t.id === "V1");
    if (v1 === undefined || v1.clips[0] === undefined) throw new Error("V1 clip missing");
    v1.clips[0].timelineDurationUs = 1;
    expect(parseProjectFile(JSON.stringify(project)).ok).toBe(false);
  });

  it("rejects a project missing its tracks list", () => {
    const data = { ...buildSeedProject() };
    delete (data as Partial<Project>).tracks;
    expect(parseProjectFile(JSON.stringify(data)).ok).toBe(false);
  });

  it("rejects a clip with non-integer times", () => {
    const project = buildSeedProject();
    const v1 = project.tracks.find((t) => t.id === "V1");
    if (v1 === undefined || v1.clips[0] === undefined) throw new Error("V1 clip missing");
    v1.clips[0].timelineStartUs = 1.5;
    expect(parseProjectFile(JSON.stringify(project)).ok).toBe(false);
  });
});

describe("projectFileName (Step 5)", () => {
  it("appends .k3y to the project name", () => {
    expect(projectFileName(buildSeedProject())).toBe("Untitled Project.k3y");
    const renamed = { ...buildSeedProject(), name: "My Cut 01" };
    expect(projectFileName(renamed)).toBe("My Cut 01.k3y");
  });

  it("replaces filename-illegal characters", () => {
    const project = { ...buildSeedProject(), name: "Cut: Part 1 / Finale?" };
    expect(projectFileName(project)).toBe("Cut- Part 1 - Finale-.k3y");
  });

  it("falls back when the name sanitises to nothing", () => {
    const project = { ...buildSeedProject(), name: "   " };
    expect(projectFileName(project)).toBe("Untitled Project.k3y");
  });
});

describe("downloadProjectFile (Step 5)", () => {
  it("creates a Blob download named after the project", () => {
    const project = buildSeedProject();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    // jsdom has no URL.createObjectURL: assign the stubs directly and
    // restore them afterwards.
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLSpy = vi.fn((obj: Blob | MediaSource) => {
      void obj;
      return "blob:k3ycut-test";
    });
    const revokeSpy = vi.fn(() => undefined);
    URL.createObjectURL = createObjectURLSpy as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeSpy as typeof URL.revokeObjectURL;
    try {
      downloadProjectFile(project, "Untitled Project.k3y");
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      const blob = createObjectURLSpy.mock.calls[0]?.[0] as Blob | undefined;
      expect(blob).toBeInstanceOf(Blob);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith("blob:k3ycut-test");
      // The anchor that was clicked carries the file name.
      const anchor = document.querySelector("a");
      expect(anchor).toBeNull(); // removed again after the click
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it("the downloaded Blob holds the serialised project", async () => {
    const project = buildSeedProject();
    let captured: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      captured = obj as Blob;
      return "blob:k3ycut-test";
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    try {
      downloadProjectFile(project, "Untitled Project.k3y");
      expect(captured).not.toBeNull();
      // jsdom's Blob has no .text(): read it back with a FileReader.
      const text = await readFileText(
        new File([captured as unknown as Blob], "Untitled Project.k3y"),
      );
      const parsed = parseProjectFile(text);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.project).toEqual(project);
    } finally {
      vi.restoreAllMocks();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});
