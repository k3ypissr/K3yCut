/**
 * Diagnostic log tests (Step 12).
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  DIAGNOSTIC_LOG_MAX_ENTRIES,
  clearDiagnosticLog,
  diagnosticLogFileName,
  formatDiagnosticLog,
  getDiagnosticEntries,
  recordDiagnostic,
  resetDiagnosticLog,
} from "./log";

const HEADER = {
  appVersion: "0.1.0",
  userAgent: "TestAgent/1.0",
  platform: "TestOS",
  settingsSummary: "mode=pro theme=dark cache=1024MB hw=auto autosave=60s rebinds=0",
};

beforeEach(() => {
  resetDiagnosticLog();
});

describe("diagnostic log", () => {
  it("records entries in order with sequence numbers and timestamps", () => {
    recordDiagnostic("info", "app", "started");
    recordDiagnostic("error", "window", "boom");
    const entries = getDiagnosticEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0]?.seq).toBe(1);
    expect(entries[1]?.seq).toBe(2);
    expect(entries[1]?.level).toBe("error");
    expect(entries[1]?.category).toBe("window");
    expect(entries[1]?.message).toBe("boom");
    expect(entries[0]?.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("caps the buffer at 500 entries, dropping the oldest", () => {
    for (let i = 0; i < DIAGNOSTIC_LOG_MAX_ENTRIES + 50; i += 1) {
      recordDiagnostic("info", "test", `entry ${i}`);
    }
    const entries = getDiagnosticEntries();
    expect(entries).toHaveLength(DIAGNOSTIC_LOG_MAX_ENTRIES);
    expect(entries[0]?.message).toBe("entry 50");
    expect(entries[entries.length - 1]?.message).toBe(
      `entry ${DIAGNOSTIC_LOG_MAX_ENTRIES + 49}`,
    );
  });

  it("clear empties the buffer", () => {
    recordDiagnostic("warn", "test", "something");
    clearDiagnosticLog();
    expect(getDiagnosticEntries()).toHaveLength(0);
  });

  it("formats a log with header and entries, no user data", () => {
    recordDiagnostic("error", "window", "Uncaught error");
    const text = formatDiagnosticLog(HEADER);
    expect(text).toContain("k3ycut-diagnostics/1");
    expect(text).toContain("app: K3yCut 0.1.0 (web build)");
    expect(text).toContain("user-agent: TestAgent/1.0");
    expect(text).toContain("settings: mode=pro theme=dark");
    expect(text).toContain("ERROR window: Uncaught error");
    expect(text).toContain("entries: 1");
  });

  it("names downloads k3ycut-diagnostics-<iso>.log", () => {
    const name = diagnosticLogFileName(new Date("2026-12-07T21:30:00.000Z"));
    expect(name).toBe("k3ycut-diagnostics-2026-12-07T21-30-00-000Z.log");
  });
});
