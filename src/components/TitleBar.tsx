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
    // Fix round 8: one line on mobile — the row is a single-line
    // horizontal scroller below sm (overflow-x-auto, scrollbar hidden
    // by the app-wide rule in index.css), with theme / Settings /
    // Export pinned to the right end in an absolute group so they
    // never scroll away or get overlapped (the round-7 bug). Desktop
    // unchanged: the scroller is display:contents at sm+, so its
    // children are direct flex items of this row exactly as before,
    // and the pinned group is a normal flex child.
    <div className="relative flex h-8 shrink-0 items-center gap-3 border-b border-hairline bg-panel px-3">
      <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto sm:contents">
        <div className="flex min-w-0 shrink-0 items-center gap-2 sm:shrink">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control bg-accent/15 text-accent">
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="shrink-0 text-sm font-semibold tracking-tight">K3yCut</span>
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
          className="flex shrink-0 items-center rounded-control border border-hairline bg-raised p-0.5 sm:mx-auto"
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
                className={`shrink-0 whitespace-nowrap rounded-[4px] px-2.5 py-0.5 text-xs font-medium transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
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
          {/* No <label> here on purpose (fix round 8): sr-only labels
              are position:absolute, so this one took the relative
              title bar as its containing block and its static
              position deep in the scrolled row inflated the page's
              scrollWidth by 21px at 360px. aria-label names it. */}
          <select
            id="aspect-select"
            aria-label="Aspect ratio"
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
          {/* Spacer so the last scrolled item can slide fully clear of
            the pinned right group below sm (176px ≈ theme + Settings
            + Export). Hidden on desktop. */}
          <div
            className="hidden w-44 shrink-0 max-sm:block"
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 max-sm:absolute max-sm:right-0 max-sm:top-0 max-sm:h-full max-sm:border-l max-sm:border-hairline max-sm:bg-panel max-sm:px-2">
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
