/**
 * Persisted editor layout (Step 2).
 *
 * Panel sizes, collapsed states, active workspace, Simple/Pro mode, and
 * the active Project tab are stored in localStorage under one versioned
 * key so a reload restores the exact layout. Sizes are percentages of
 * their PanelGroup. Corrupt or partial stored data falls back to
 * defaults field-by-field — never a crash, never a blank screen.
 */

import type { ProjectTab } from "./components/ProjectPanel";

export type WorkspaceId = "edit" | "color" | "audio" | "captions" | "effects";

export interface WorkspaceDef {
  id: WorkspaceId;
  label: string;
  /** Tooltip / purpose line shown on the workspace tab. */
  description: string;
  /** Project panel tab this workspace opens. */
  projectTab: ProjectTab;
}

/**
 * Workspaces (Step 2, made functional in the workspaces fix): each
 * one opens its own Project tab, expands its own Inspector
 * section(s), and (for Audio / Captions) highlights its timeline
 * track. Switching workspace is a real layout change, not a label.
 */
export const WORKSPACES: WorkspaceDef[] = [
  {
    id: "edit",
    label: "Edit",
    description: "Edit — timeline, clips and the full editor",
    projectTab: "Media",
  },
  {
    id: "color",
    label: "Color",
    description: "Color — grading, adjustments and LUTs",
    projectTab: "Filters/LUTs",
  },
  {
    id: "audio",
    label: "Audio",
    description: "Audio — levels, volume and pan",
    projectTab: "Audio",
  },
  {
    id: "captions",
    label: "Captions",
    description: "Captions — auto-captions and text clips",
    projectTab: "Text",
  },
  {
    id: "effects",
    label: "Effects",
    description: "Effects — keyframes, transitions and effects",
    projectTab: "Effects",
  },
];

export function workspaceDef(id: WorkspaceId): WorkspaceDef {
  return WORKSPACES.find((w) => w.id === id) ?? WORKSPACES[0]!;
}

/** Inspector sections expanded when a workspace is active. */
export const WORKSPACE_INSPECTOR_SECTIONS: Record<WorkspaceId, string[]> = {
  edit: ["Video", "Audio"],
  color: ["Color"],
  audio: ["Audio"],
  captions: ["Text"],
  effects: ["Animation"],
};

/** Timeline track highlighted by a workspace (null = no highlight). */
export const WORKSPACE_HIGHLIGHT_TRACK: Record<WorkspaceId, string | null> = {
  edit: null,
  color: null,
  audio: "A1",
  captions: "T1",
  effects: null,
};

export type MaximizedPanel = "project" | "monitor" | "inspector" | "timeline" | null;

export interface LayoutState {
  /** Top-row panel widths (percent of the top PanelGroup). */
  projectSize: number;
  monitorSize: number;
  inspectorSize: number;
  /** Vertical split: main area vs timeline (percent). */
  mainSize: number;
  timelineSize: number;
  projectCollapsed: boolean;
  inspectorCollapsed: boolean;
  workspace: WorkspaceId;
  /** True = Simple mode (advanced inspector sections + meters hidden). */
  simpleMode: boolean;
  projectTab: string;
}

export const LAYOUT_STORAGE_KEY = "k3ycut:layout:v1";

export const DEFAULT_LAYOUT: LayoutState = {
  projectSize: 22,
  monitorSize: 48,
  inspectorSize: 30,
  mainSize: 68,
  timelineSize: 32,
  projectCollapsed: false,
  inspectorCollapsed: false,
  workspace: "edit",
  simpleMode: false,
  projectTab: "Media",
};

function isWorkspace(value: unknown): value is WorkspaceId {
  return (
    typeof value === "string" &&
    WORKSPACES.some((workspace) => workspace.id === value)
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function loadLayout(): LayoutState {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_LAYOUT };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { ...DEFAULT_LAYOUT };
    const record = parsed as Record<string, unknown>;
    return {
      projectSize: isFiniteNumber(record.projectSize) ? record.projectSize : DEFAULT_LAYOUT.projectSize,
      monitorSize: isFiniteNumber(record.monitorSize) ? record.monitorSize : DEFAULT_LAYOUT.monitorSize,
      inspectorSize: isFiniteNumber(record.inspectorSize) ? record.inspectorSize : DEFAULT_LAYOUT.inspectorSize,
      mainSize: isFiniteNumber(record.mainSize) ? record.mainSize : DEFAULT_LAYOUT.mainSize,
      timelineSize: isFiniteNumber(record.timelineSize) ? record.timelineSize : DEFAULT_LAYOUT.timelineSize,
      projectCollapsed: record.projectCollapsed === true,
      inspectorCollapsed: record.inspectorCollapsed === true,
      workspace: isWorkspace(record.workspace) ? record.workspace : DEFAULT_LAYOUT.workspace,
      simpleMode: record.simpleMode === true,
      projectTab: isNonEmptyString(record.projectTab) ? record.projectTab : DEFAULT_LAYOUT.projectTab,
    };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(state: LayoutState): void {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or unavailable (private mode): layout just won't persist.
  }
}

export function clearLayout(): void {
  try {
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}
