import { describe, expect, it } from "vitest";
import {
  exportFileName,
  sanitizeFileNamePart,
  timestampPart,
} from "./filename";

describe("exportFileName", () => {
  const date = new Date(2026, 11, 7, 17, 3, 18);

  it("builds <project>_<preset>_<timestamp>.<ext>", () => {
    expect(exportFileName("My Project", "youtube-1080p", "webm", date)).toBe(
      "My-Project_youtube-1080p_20261207-170318.webm",
    );
  });

  it("sanitizes unsafe characters", () => {
    expect(sanitizeFileNamePart("  My: Project! (v2)  ")).toBe("My-Project-v2");
    expect(sanitizeFileNamePart("")).toBe("k3ycut-export");
    expect(sanitizeFileNamePart("!!!")).toBe("k3ycut-export");
  });

  it("timestamp is zero-padded YYYYMMDD-HHmmss", () => {
    expect(timestampPart(new Date(2026, 0, 2, 3, 4, 5))).toBe(
      "20260102-030405",
    );
  });

  it("audio-only export gets a .wav extension", () => {
    expect(exportFileName("Untitled Project", "audio-only", "wav", date)).toBe(
      "Untitled-Project_audio-only_20261207-170318.wav",
    );
  });
});
