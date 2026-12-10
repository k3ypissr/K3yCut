import {
  Download,
  Moon,
  Redo2,
  Scissors,
  Settings,
  Sun,
  Undo2,
} from "lucide-react";
import { WORKSPACES } from "../layout";
import type { WorkspaceId } from "../layout";
import type { Theme } from "../theme";

export type SimpleProMode = "simple" | "pro";

interface TitleBarProps {
  projectName: string;
  workspace: WorkspaceId;
  onWorkspaceChange: (workspace: WorkspaceId) => void;
  aspect: string;
  onAspectChange: (aspect: string) => void;
  mode: SimpleProMode;
  onModeChange: (mode: SimpleProMode) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
  onOpenSettings: () => void;
}

const ASPECTS = ["16:9", "9:16", "1:1", "4:5", "21:9"];

/**
 * Title bar row: wordmark + project name, Undo/Redo (Step 4 — live),
 * workspace tabs, aspect dropdown (Step 8 — re-frames the Program
 * monitor), Simple/Pro
 * toggle, light/dark theme toggle (Step 4), Settings button (Step 12 —
 * opens the settings panel), and the Export button
 * (Step 9 — opens the export side panel).
 */
export default function TitleBar({
  projectName,
  workspace,
  onWorkspaceChange,
  aspect,
  onAspectChange,
  mode,
  onModeChange,
  theme,
  onThemeChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onExport,
  onOpenSettings,
}: TitleBarProps) {
  return (
    // Fix round 7: on phone widths the bar wraps (logo + undo/redo,
    // workspace tabs, then the right controls on their own rows)
    // instead of overflowing — at 360px it was 694px wide and the
    // workspace tablist covered the Export button so it could not
    // be tapped. Desktop unchanged: wrapping only below sm.
    <div className="flex h-8 shrink-0 items-center gap-3 border-b border-hairline bg-panel px-3 max-sm:h-auto max-sm:flex-wrap max-sm:gap-y-1 max-sm:py-1">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control bg-accent/15 text-accent">
          <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold tracking-tight">K3yCut</span>
        <span className="hidden truncate text-xs text-ink-secondary sm:inline">
          {projectName}
        </span>
      </div>

      <div
        className="flex shrink-0 items-center gap-0.5"
        role="group"
        aria-label="Undo and redo"
      >
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
        >
          <Undo2 className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
        >
          <Redo2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        className="mx-auto flex shrink-0 items-center rounded-control border border-hairline bg-raised p-0.5"
        role="tablist"
        aria-label="Workspaces"
      >
        {WORKSPACES.map((item) => {
          const active = workspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${item.label} workspace`}
              title={item.description}
              onClick={() => onWorkspaceChange(item.id)}
              className={`rounded-[4px] px-2.5 py-0.5 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                active
                  ? "bg-accent/15 text-accent"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <label className="sr-only" htmlFor="aspect-select">
          Aspect ratio
        </label>
        <select
          id="aspect-select"
          value={aspect}
          onChange={(event) => onAspectChange(event.target.value)}
          title="Aspect ratio — re-frames the Program monitor (Step 8); the letterbox fill is Blur or Colour in the monitor"
          className="h-6 rounded-control border border-hairline bg-raised px-1.5 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {ASPECTS.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>

        <div
          className="flex items-center rounded-control border border-hairline bg-raised p-0.5"
          role="group"
          aria-label="Simple or Pro mode"
        >
          {(["simple", "pro"] as const).map((value) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                aria-label={`${value === "simple" ? "Simple" : "Pro"} mode`}
                title={
                  value === "simple"
                    ? "Simple mode — hides advanced inspector sections and audio meters"
                    : "Pro mode — shows all inspector sections and audio meters"
                }
                onClick={() => onModeChange(value)}
                className={`rounded-[4px] px-2 py-0.5 text-xs font-medium capitalize transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  active
                    ? "bg-accent/15 text-accent"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                {value}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onThemeChange(theme === "dark" ? "light" : "dark")}
          title={
            theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
          }
          aria-label={
            theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
          }
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onExport}
          title="Export (Ctrl+E)"
          className="inline-flex h-6 items-center gap-1.5 rounded-control bg-accent px-2.5 text-xs font-semibold text-onaccent transition-colors duration-ui ease-out hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Export
        </button>
      </div>
    </div>
  );
}
