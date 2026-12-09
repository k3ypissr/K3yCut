import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import {
  downloadDiagnosticLog,
  recordDiagnostic,
} from "../diagnostics/log";
import type { DiagnosticHeader } from "../diagnostics/log";
import { loadSettings, settingsSummary } from "../settings/settings";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** App version for the diagnostic log header. */
  appVersion: string;
  /** Optional: called when the user picks "Try again". */
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Error boundary (Step 12, release).
 *
 * Any render error anywhere in the app lands here instead of a
 * blank screen: the error is recorded in the local diagnostic log
 * (with the React component stack), and the fallback offers three
 * honest actions — Try again (re-mount the tree), Download
 * diagnostic log (a `.log` file the user can attach to a bug
 * report), and Reload app. Event-handler errors are not caught by
 * React boundaries; those go through the window `error` hook
 * (src/diagnostics/log.ts) instead.
 */
export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordDiagnostic("error", "react", `${error.name}: ${error.message}`);
    if (typeof info.componentStack === "string" && info.componentStack !== "") {
      recordDiagnostic("error", "react-stack", info.componentStack.trim());
    }
  }

  private logHeader(): DiagnosticHeader {
    return {
      appVersion: this.props.appVersion,
      userAgent:
        typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
      platform: typeof navigator !== "undefined" ? navigator.platform : "unknown",
      // Read live: the settings may have changed since mount.
      settingsSummary: settingsSummary(loadSettings()),
    };
  }

  private handleTryAgain = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  private handleDownloadLog = (): void => {
    const fileName = downloadDiagnosticLog(this.logHeader());
    if (fileName === null) {
      // The download helper returns null only where the browser
      // cannot create one (jsdom / no createObjectURL).
      recordDiagnostic("warn", "diagnostics", "Diagnostic log download not available in this browser");
    }
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    return (
      <div
        data-testid="error-boundary"
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-4 bg-workspace px-6 text-center font-sans text-ink"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-panel bg-danger/15 text-danger">
          <TriangleAlert className="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-1 max-w-md text-sm text-ink-secondary">
            K3yCut hit an unexpected error and could not keep rendering.
            Your project is safe — the last autosave is still in this
            browser.
          </p>
          <p className="mt-2 max-w-md break-words font-mono text-xs text-ink-disabled">
            {error.name}: {error.message}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={this.handleTryAgain}
            className="rounded-control bg-accent px-4 py-2 text-sm font-semibold text-onaccent transition-colors duration-ui ease-out hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={this.handleDownloadLog}
            className="rounded-control border border-hairline bg-raised px-4 py-2 text-sm font-medium text-ink transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Download diagnostic log
          </button>
          <button
            type="button"
            onClick={this.handleReload}
            className="rounded-control border border-hairline bg-raised px-4 py-2 text-sm font-medium text-ink transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Reload app
          </button>
        </div>
        <p className="max-w-md text-[11px] leading-relaxed text-ink-disabled">
          The diagnostic log is stored only on this machine until you
          download it — nothing is uploaded.
        </p>
      </div>
    );
  }
}
