import type { ReactNode } from "react";
import { ChevronsLeft, ChevronsRight, Maximize2, Minimize2 } from "lucide-react";

export type PanelId = "project" | "monitor" | "inspector" | "timeline";

interface PanelHeaderProps {
  panel: PanelId;
  title: string;
  /** True when this panel is collapsed to the icon rail. */
  collapsed?: boolean;
  /** True when this panel is maximised. */
  maximized?: boolean;
  onToggleCollapse?: () => void;
  onToggleMaximize: () => void;
  children?: ReactNode;
}

/**
 * Panel header: a slim button-only strip (no title text — the labels
 * were removed at the user's request; they took too much space).
 * `title` is kept only for the buttons' accessible names. The
 * collapse / maximise buttons and any extra children stay;
 * double-clicking the header toggles maximise (spec §3).
 */
export default function PanelHeader({
  panel,
  title,
  collapsed = false,
  maximized = false,
  onToggleCollapse,
  onToggleMaximize,
  children,
}: PanelHeaderProps) {
  const CollapseIcon = panel === "inspector" ? ChevronsRight : ChevronsLeft;
  return (
    <div
      className="flex h-8 shrink-0 select-none items-center gap-1 border-b border-hairline bg-raised px-2"
      onDoubleClick={onToggleMaximize}
      title="Double-click to maximise / restore"
    >
      <span className="flex-1" />
      {children}
      {onToggleCollapse !== undefined && (
        <button
          type="button"
          aria-label={collapsed ? `Expand ${title} panel` : `Collapse ${title} panel`}
          title={collapsed ? `Expand ${title} panel` : `Collapse ${title} panel`}
          onClick={onToggleCollapse}
          className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <CollapseIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        aria-label={maximized ? `Restore ${title} panel` : `Maximise ${title} panel`}
        title={maximized ? `Restore ${title} panel` : `Maximise ${title} panel (double-click header)`}
        onClick={onToggleMaximize}
        className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {maximized ? (
          <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
