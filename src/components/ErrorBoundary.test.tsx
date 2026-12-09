/**
 * Error boundary tests (Step 12).
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ErrorBoundary from "./ErrorBoundary";
import {
  getDiagnosticEntries,
  resetDiagnosticLog,
} from "../diagnostics/log";

function Thrower({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("boom from the test child");
  return <p>child is fine</p>;
}

beforeEach(() => {
  resetDiagnosticLog();
  // Silence React's error logging for the intentional throws.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("error boundary", () => {
  it("renders children when nothing throws", () => {
    render(
      <ErrorBoundary appVersion="0.1.0">
        <p>child is fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("child is fine")).toBeInTheDocument();
  });

  it("renders the fallback and logs the error when a child throws", () => {
    render(
      <ErrorBoundary appVersion="0.1.0">
        <Thrower shouldThrow />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId("error-boundary")).toBeInTheDocument();
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText(/boom from the test child/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download diagnostic log" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload app" })).toBeInTheDocument();
    const entries = getDiagnosticEntries();
    expect(
      entries.some(
        (entry) =>
          entry.category === "react" && entry.message.includes("boom from the test child"),
      ),
    ).toBe(true);
  });

  it("Try again re-renders the tree once the child stops throwing", () => {
    const throwState = { shouldThrow: true };
    function FlakyChild() {
      if (throwState.shouldThrow) throw new Error("boom from the test child");
      return <p>child is fine</p>;
    }
    const onReset = vi.fn();
    render(
      <ErrorBoundary appVersion="0.1.0" onReset={onReset}>
        <FlakyChild />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId("error-boundary")).toBeInTheDocument();
    // The transient error is gone by the time the user retries.
    throwState.shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("error-boundary")).not.toBeInTheDocument();
    expect(screen.getByText("child is fine")).toBeInTheDocument();
  });
});
