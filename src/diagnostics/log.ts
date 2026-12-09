/**
 * Local diagnostic log (Step 12, release).
 *
 * An in-memory ring buffer of timestamped entries — info, warnings,
 * and errors from the app (uncaught window errors, unhandled
 * promise rejections, and anything the app records explicitly).
 * Nothing leaves the machine: the log is downloadable as a `.log`
 * file from the error boundary and from Settings → Diagnostics, so
 * the user can attach it to a bug report. No project names, file
 * paths, or media metadata are recorded — entries carry a category
 * and a message only.
 *
 * The buffer holds the last 500 entries; older ones drop off the
 * front. `formatLogText` is pure (testable without a DOM); the
 * download helper is the only part that touches the DOM.
 */

export type DiagnosticLevel = "info" | "warn" | "error";

export interface DiagnosticEntry {
  /** Monotonic sequence number (stable even within one millisecond). */
  seq: number;
  /** ISO timestamp. */
  time: string;
  level: DiagnosticLevel;
  category: string;
  message: string;
}

/** Ring-buffer capacity. */
export const DIAGNOSTIC_LOG_MAX_ENTRIES = 500;

export const DIAGNOSTIC_LOG_VERSION = "k3ycut-diagnostics/1";

let sequence = 0;
const entries: DiagnosticEntry[] = [];

export function recordDiagnostic(
  level: DiagnosticLevel,
  category: string,
  message: string,
): DiagnosticEntry {
  const entry: DiagnosticEntry = {
    seq: sequence + 1,
    time: new Date().toISOString(),
    level,
    category,
    message,
  };
  sequence += 1;
  entries.push(entry);
  while (entries.length > DIAGNOSTIC_LOG_MAX_ENTRIES) entries.shift();
  return entry;
}

/** A copy of the buffered entries, oldest first. */
export function getDiagnosticEntries(): DiagnosticEntry[] {
  return [...entries];
}

/** Drop all buffered entries (the header is regenerated on download). */
export function clearDiagnosticLog(): void {
  entries.length = 0;
}

/** Test hook: reset the sequence counter as well as the buffer. */
export function resetDiagnosticLog(): void {
  entries.length = 0;
  sequence = 0;
}

export interface DiagnosticHeader {
  appVersion: string;
  userAgent: string;
  platform: string;
  settingsSummary: string;
}

/**
 * The full log file text: a header (app version, browser, settings
 * summary — no user data) followed by one line per entry.
 */
export function formatDiagnosticLog(header: DiagnosticHeader): string {
  const lines: string[] = [
    DIAGNOSTIC_LOG_VERSION,
    `app: K3yCut ${header.appVersion} (web build)`,
    `generated: ${new Date().toISOString()}`,
    `user-agent: ${header.userAgent}`,
    `platform: ${header.platform}`,
    `settings: ${header.settingsSummary}`,
    `entries: ${entries.length}`,
    "---",
  ];
  for (const entry of entries) {
    lines.push(
      `#${entry.seq} [${entry.time}] ${entry.level.toUpperCase()} ${entry.category}: ${entry.message}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * File name for a log download, e.g.
 * `k3ycut-diagnostics-2026-12-07T21-00-00.log`.
 */
export function diagnosticLogFileName(now: Date = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "T");
  return `k3ycut-diagnostics-${stamp}.log`;
}

/**
 * Download the current log as a file. Returns the file name, or
 * null when the browser cannot create a download (jsdom, or a
 * missing URL.createObjectURL) — the caller shows a toast then.
 */
export function downloadDiagnosticLog(header: DiagnosticHeader): string | null {
  if (
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    return null;
  }
  const fileName = diagnosticLogFileName();
  const blob = new Blob([formatDiagnosticLog(header)], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next tick so the download has started.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}

let hooksInstalled = false;

/**
 * Capture uncaught errors and unhandled rejections into the log.
 * Call once at startup (main.tsx). Safe to call twice.
 */
export function installDiagnosticHooks(): void {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;
  window.addEventListener("error", (event) => {
    recordDiagnostic(
      "error",
      "window",
      event.message || "Uncaught error",
    );
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason =
      event.reason instanceof Error
        ? event.reason.message
        : String(event.reason ?? "Unhandled promise rejection");
    recordDiagnostic("error", "promise", reason);
  });
}
