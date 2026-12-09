import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import MenuBar from "./components/MenuBar";
import type { MenuDef } from "./components/MenuBar";
import TitleBar from "./components/TitleBar";
import ProjectPanel from "./components/ProjectPanel";
import type { ProjectTab } from "./components/ProjectPanel";
import ProgramMonitor from "./components/ProgramMonitor";
import Inspector from "./components/Inspector";
import Timeline from "./components/Timeline";
import type { TimelineControls, ToolId } from "./components/Timeline";
import StatusBar from "./components/StatusBar";
import ShortcutsDialog from "./components/ShortcutsDialog";
import RecoveryDialog from "./components/RecoveryDialog";
import SettingsPanel from "./components/SettingsPanel";
import { matchShortcut, resolveShortcutDefs } from "./keymap";
import {
  loadSettings,
  saveSettings,
  settingsSummary,
} from "./settings/settings";
import type { Settings } from "./settings/settings";
import {
  clearMediaCache,
  enforceCacheLimit,
  getCacheUsage,
} from "./media/cacheLimits";
import type { CacheUsage } from "./media/cacheLimits";
import {
  downloadDiagnosticLog,
  getDiagnosticEntries,
} from "./diagnostics/log";
import {
  DEFAULT_LAYOUT,
  WORKSPACE_HIGHLIGHT_TRACK,
  clearLayout,
  loadLayout,
  saveLayout,
  workspaceDef,
} from "./layout";
import type { LayoutState, MaximizedPanel, WorkspaceId } from "./layout";
import { platform } from "./platform";
import type { AppInfo } from "./platform";
import { applyTheme } from "./theme";
import type { Theme } from "./theme";
import { displayProjectName, useProjectStore } from "./project";
import { addAssetsCommand, updateAssetCommand } from "./project";
import { importMediaFiles, relinkMediaFile } from "./media/import";
import {
  deleteCachedAsset,
  getLastIndexResult,
  getMediaCacheVersion,
  getPeaks,
  getThumbnails,
  hasProxy,
  indexAsset,
  restoreMediaCache,
} from "./media/indexer";
import { isMediaCachePersistent } from "./media/cache";
import {
  cancelMediaJob,
  getMediaJobs,
  useMediaJobs,
} from "./media/jobs";
import { revokeImportedFile } from "./media/registry";
import { buildEmptyProject } from "./project/seed";
import { getPlaybackEngine } from "./playback/engine";
import { usePlaybackStore } from "./playback/store";
import { useCreativeUiStore } from "./creative/ui";
import { evaluateFrame } from "./playback/plan";
import { drawCompositedFrame } from "./playback/compositor";
import ExportPanel from "./export/ExportPanel";
import { getLastExportResult } from "./export/exporter";
import CaptionsPanel from "./ai/CaptionsPanel";
import { useAiModelStore } from "./ai/models";
import { useBeatStore } from "./ai/beatStore";
import { bgMaskStats } from "./ai/background";
import { getLastBeatRun, getLastCaptionRun } from "./ai/lastRun";
import { isSpeechRecognitionAvailable } from "./ai/speech";
import { probeExportCapabilities } from "./export/presets";
import {
  clearAutosave,
  readAutosave,
  readLastSavedAt,
  recordSaved,
  shouldOfferRecovery,
  writeAutosave,
} from "./project/autosave";
import type { AutosaveRecord } from "./project/autosave";
import {
  downloadProjectFile,
  parseProjectFile,
  projectFileName,
  readFileText,
} from "./project/file";

interface Toast {
  id: number;
  message: string;
}

/**
 * Test-only thrower for the error boundary (Step 12): the
 * Playwright check arms it through `window.__k3ycutTriggerTestError`
 * and the boundary in main.tsx catches the render error. It never
 * renders in normal use.
 */
function ThrowTestError(): never {
  throw new Error("K3yCut test error — triggered by __k3ycutTriggerTestError");
}

const TOOL_FROM_KEY: Record<string, ToolId> = {
  v: "select",
  b: "razor",
  h: "hand",
  z: "zoom",
};

const HORIZONTAL_HANDLE_CLASS =
  "w-1 shrink-0 bg-hairline transition-colors duration-ui ease-out hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";
const VERTICAL_HANDLE_CLASS =
  "h-1 shrink-0 bg-hairline transition-colors duration-ui ease-out hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";

/**
 * Step 5 — save/open now works: File → Save / Save As / Open (Ctrl+S),
 * `.k3y` JSON downloads in the browser, a 60-second autosave snapshot
 * in localStorage plus one on unload, and a crash-recovery prompt on
 * load when an autosave is newer than the last save. The dirty `*`
 * is exact: it compares the live project against the last saved
 * snapshot, so it clears on save and reappears on any later edit
 * (including undoing past the save point).
 *
 * Menu bar, title bar with workspaces, Project panel, Program monitor,
 * Inspector, tools rail, static mock timeline, status bar. Panels are
 * resizable (react-resizable-panels), collapsible to an icon rail,
 * maximisable by double-clicking a header, and the layout persists in
 * localStorage. Simple/Pro toggle, central keymap, Shortcuts dialog.
 *
 * Step 6 — media import works: File → Import Media… (Ctrl+I), the
 * Import button in the Project panel, or drag-and-drop onto the panel.
 * Files are probed with HTML media elements (duration, resolution,
 * codec guess, audio channels/sample rate for small audio files) and
 * added to the store as Assets through one undoable command. Imported
 * files are held in memory only (see src/media/registry.ts) — a saved
 * .k3y keeps the metadata, not the bytes, so reopened imports show
 * Offline until relinked. Playback arrived in Step 8; no export
 * yet (Step 9).
 *
 * Step 8 — real playback: the Program monitor is a live canvas
 * compositor driven by the engine (`src/playback/engine.ts`) with
 * the Web Audio clock as master; Space / J/K/L / arrows / Home/End /
 * I/O / loop all work, the aspect switcher re-frames the monitor
 * (blur or colour fill), and the selected clip's on-canvas gizmo
 * moves/scales it through undoable commands.
 *
 * Step 9 — export: the title-bar Export button (Ctrl+E, File →
 * Export…) opens the export side panel (`src/export/`): presets
 * (YouTube 1080p / 4K / 9:16 / audio-only WAV; GIF disabled — no
 * encoder yet), codec/FPS/quality/audio options, range + cover-frame
 * picker, pre-flight checks, and a deterministic render loop that
 * pipes composited frames + the offline audio mix to MediaRecorder
 * (WebM, or MP4 where the browser offers it) with percent/FPS/ETA,
 * cancel, and read-back verification.
 *
 * Step 12 — release: Settings (Simple/Pro, theme, cache budget,
 * hardware-acceleration preference, autosave interval, rebindable
 * shortcuts) all persist in localStorage and take effect; the app
 * is wrapped in an error boundary with a downloadable local
 * diagnostic log; the media cache enforces its size budget by
 * evicting the oldest assets; menus are arrow-key navigable and
 * every text colour passes WCAG 4.5:1 (see
 * src/settings/contrast.test.ts).
 */
export default function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  // Step 12: settings are the single source of truth for mode and
  // theme — the layout's simpleMode and the legacy `k3ycut:theme`
  // key mirror them (see updateSettings below).
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const [theme, setTheme] = useState<Theme>(settings.theme);
  const [layout, setLayout] = useState<LayoutState>(() => {
    const loaded = loadLayout();
    return { ...loaded, simpleMode: settings.mode === "simple" };
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cacheUsage, setCacheUsage] = useState<CacheUsage | null>(null);
  const [logEntryCount, setLogEntryCount] = useState(0);
  // Step 12: armed only by the Playwright error-boundary check.
  const [testError, setTestError] = useState(false);
  const [layoutKey, setLayoutKey] = useState(0);
  const [maximizedPanel, setMaximizedPanel] = useState<MaximizedPanel>(null);
  const [tool, setTool] = useState<ToolId>("select");
  const [snap, setSnap] = useState(true);
  const [ripple, setRipple] = useState(false);
  const [magnet, setMagnet] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  // Step 8: the output aspect lives in the playback store — the
  // TitleBar dropdown and the Program monitor read the same value.
  const aspect = usePlaybackStore((s) => s.aspect);
  const droppedFrames = usePlaybackStore((s) => s.stats.droppedFrames);
  const framesPresented = usePlaybackStore((s) => s.stats.framesPresented);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // Step 11: the Captions & AI side panel.
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [timelineFps, setTimelineFps] = useState<number | null>(null);
  const [recovery, setRecovery] = useState<AutosaveRecord | null>(null);
  const [savedFileName, setSavedFileName] = useState<string | null>(null);
  const [relinkTargetId, setRelinkTargetId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const timelineControlsRef = useRef<TimelineControls | null>(null);

  const projectPanelRef = useRef<ImperativePanelHandle>(null);
  const inspectorPanelRef = useRef<ImperativePanelHandle>(null);
  const collapsedRef = useRef({ project: layout.projectCollapsed, inspector: layout.inspectorCollapsed });
  // AUDIT FIX — whole-project loads (New / Open / recovery) replace
  // every asset at once; that is not an asset deletion, so the
  // cleanup subscription below must NOT drop their IndexedDB blobs
  // (or the in-memory files) for that one transition — otherwise
  // Save → New → Open leaves every imported clip Offline. Set
  // before loadProject; consumed by the subscription.
  const suppressAssetCleanupRef = useRef(false);

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  // Theme: applied + persisted by applyTheme (localStorage k3ycut:theme).
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // Project name with a dirty `*` (Step 5: dirty means the live
  // project differs from the last saved `.k3y` snapshot).
  const projectName = useProjectStore((state) =>
    displayProjectName(state.project, state.dirty),
  );
  // Step 7: the running background job (if any) for the status bar.
  const mediaJobs = useMediaJobs();
  const activeMediaJob = mediaJobs.find((job) => job.status === "running");
  const canUndo = useProjectStore((state) => state.past.length > 0);
  const canRedo = useProjectStore((state) => state.future.length > 0);
  const undo = useCallback(() => useProjectStore.getState().undo(), []);
  const redo = useCallback(() => useProjectStore.getState().redo(), []);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // --- Step 12: settings ----------------------------------------------

  const refreshCacheUsage = useCallback(() => {
    void getCacheUsage()
      .then(setCacheUsage)
      .catch(() => {
        // Usage is best-effort display; the setting still works.
      });
  }, []);

  /**
   * The one funnel for every settings change (panel, title-bar
   * theme/mode toggles): persist, then apply each field where it
   * lives — theme state (which applyTheme persists to the legacy
   * `k3ycut:theme` key for the pre-paint script), layout Simple/Pro,
   * and the cache budget, which re-runs enforcement immediately.
   * Autosave and shortcuts are read from `settings` by their own
   * effects, so they pick the change up on the next render.
   */
  const updateSettings = useCallback(
    (next: Settings) => {
      const previous = settings;
      setSettingsState(next);
      try {
        saveSettings(next);
      } catch {
        showToast("Could not save settings — this browser's storage is unavailable");
        return;
      }
      if (next.theme !== theme) setTheme(next.theme);
      setLayout((prev) => {
        const simpleMode = next.mode === "simple";
        return prev.simpleMode === simpleMode ? prev : { ...prev, simpleMode };
      });
      if (next.cacheSizeMB !== previous.cacheSizeMB) {
        void enforceCacheLimit(next.cacheSizeMB * 1024 * 1024).then((report) => {
          if (report.evictedAssetIds.length > 0) {
            showToast(
              `Media cache trimmed to ${next.cacheSizeMB} MB — evicted ${report.evictedAssetIds.length} cached asset(s) (their media reads as Offline until relinked)`,
            );
          }
          refreshCacheUsage();
        });
      }
    },
    [settings, theme, showToast, refreshCacheUsage],
  );

  // When the panel opens, refresh the usage + log counts it shows.
  useEffect(() => {
    if (!settingsOpen) return;
    refreshCacheUsage();
    setLogEntryCount(getDiagnosticEntries().length);
  }, [settingsOpen, refreshCacheUsage]);

  // Enforce the cache budget once at startup (a previous session
  // may have left the cache over a budget the user has since
  // lowered), then report usage for the panel.
  useEffect(() => {
    void enforceCacheLimit(loadSettings().cacheSizeMB * 1024 * 1024).then(() => {
      refreshCacheUsage();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearCache = useCallback(() => {
    void clearMediaCache().then(({ clearedAssets }) => {
      showToast(
        clearedAssets === 0
          ? "Media cache is already empty"
          : // AUDIT FIX — the old toast promised cleared media "reads
            // as Offline until relinked", but a file already held in
            // memory stays available for the rest of this session;
            // only after the next reload does it read as Offline.
            `Cleared the media cache (${clearedAssets} asset(s)) — open media stays available until reload, then reads as Offline until relinked`,
      );
      refreshCacheUsage();
    });
  }, [showToast, refreshCacheUsage]);

  const downloadLog = useCallback(() => {
    const fileName = downloadDiagnosticLog({
      appVersion: appInfo?.version ?? "0.1.0",
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      settingsSummary: settingsSummary(settings),
    });
    if (fileName === null) {
      showToast("Could not download the diagnostic log in this browser");
    } else {
      showToast(`Downloaded ${fileName}`);
    }
    setLogEntryCount(getDiagnosticEntries().length);
  }, [appInfo, settings, showToast]);

  // Playwright verification handles (Step 12): live settings +
  // cache usage, and the error-boundary trigger.
  useEffect(() => {
    (window as unknown as { __k3ycutSettingsDebug?: () => unknown }).__k3ycutSettingsDebug =
      async () => ({
        settings: loadSettings(),
        cacheUsage: await getCacheUsage(),
        logEntries: getDiagnosticEntries().length,
      });
    (window as unknown as { __k3ycutTriggerTestError?: () => void }).__k3ycutTriggerTestError =
      () => setTestError(true);
  }, []);

  // Effective keymap with the user's rebinds applied (Step 12).
  const effectiveShortcuts = useMemo(
    () => resolveShortcutDefs(settings.shortcutOverrides),
    [settings.shortcutOverrides],
  );

  // --- Step 5: save / open / autosave / crash recovery -----------------

  // Crash recovery: on load, offer an autosave that is newer than the
  // last explicit save/open. Runs once per mount (StrictMode-safe:
  // reading localStorage and setting state is idempotent).
  useEffect(() => {
    const autosave = readAutosave();
    if (autosave !== null && shouldOfferRecovery(autosave, readLastSavedAt())) {
      setRecovery(autosave);
    }
  }, []);

  // Autosave: snapshot the project on the settings interval and on
  // unload, but only while it is dirty — a clean project never
  // overwrites a snapshot a crash still needs. Interval 0 = off:
  // no timer and no unload snapshot.
  useEffect(() => {
    const snapshot = () => {
      const state = useProjectStore.getState();
      if (!state.dirty) return;
      try {
        writeAutosave(state.project);
      } catch {
        // localStorage full or unavailable: the next tick retries.
      }
    };
    if (settings.autosaveIntervalSec <= 0) return;
    const timer = window.setInterval(
      snapshot,
      settings.autosaveIntervalSec * 1000,
    );
    window.addEventListener("beforeunload", snapshot);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("beforeunload", snapshot);
    };
  }, [settings.autosaveIntervalSec]);

  const saveProject = useCallback(
    (saveAs: boolean) => {
      const { project } = useProjectStore.getState();
      const fileName =
        saveAs || savedFileName === null
          ? projectFileName(project)
          : savedFileName;
      try {
        downloadProjectFile(project, fileName);
      } catch {
        showToast("Could not download the .k3y file — check your browser's download settings");
        return;
      }
      setSavedFileName(fileName);
      useProjectStore.getState().markSaved();
      recordSaved();
      clearAutosave();
      showToast(`Saved ${fileName}`);
    },
    [savedFileName, showToast],
  );

  // Audit fix: loading a different project must reset the transport —
  // otherwise the playhead can sit past the end of the new (shorter)
  // project and pressing Play stops instantly at the end.
  const resetTransport = useCallback(() => {
    const playback = usePlaybackStore.getState();
    playback.setPlaying(false);
    playback.clearInOut();
    playback.seekTo(0);
  }, []);

  const newProject = useCallback(() => {
    const { dirty } = useProjectStore.getState();
    if (
      dirty &&
      !window.confirm("Start a new project? Any unsaved changes will be lost.")
    ) {
      return;
    }
    // Whole-project load, not an asset deletion — keep the cached
    // blobs + in-memory files (see suppressAssetCleanupRef).
    suppressAssetCleanupRef.current = true;
    useProjectStore.getState().loadProject(buildEmptyProject(), { markSaved: true });
    setSavedFileName(null);
    recordSaved();
    clearAutosave();
    resetTransport();
    showToast("New project");
  }, [showToast, resetTransport]);

  const onOpenFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Reset the input so the same file can be picked again.
      event.target.value = "";
      if (file === undefined) return;
      let text: string;
      try {
        text = await readFileText(file);
      } catch {
        showToast(`Could not read ${file.name}`);
        return;
      }
      const parsed = parseProjectFile(text);
      if (!parsed.ok) {
        showToast(`Could not open ${file.name}: ${parsed.error}`);
        return;
      }
      // Whole-project load, not an asset deletion — keep the cached
      // blobs + in-memory files (see suppressAssetCleanupRef).
      suppressAssetCleanupRef.current = true;
      useProjectStore.getState().loadProject(parsed.project, { markSaved: true });
      setSavedFileName(file.name);
      recordSaved();
      clearAutosave();
      resetTransport();
      // Step 7: the opened project may reference cached imports —
      // restore them from IndexedDB so they read as online.
      void restoreMediaCache();
      showToast(`Opened ${file.name}`);
    },
    [showToast, resetTransport],
  );

  const recoverAutosave = useCallback(() => {
    if (recovery === null) return;
    // Recovery is not a save: the snapshot stays the baseline, so the
    // recovered project is dirty until the user saves it.
    // Whole-project load, not an asset deletion — keep the cached
    // blobs + in-memory files (see suppressAssetCleanupRef).
    suppressAssetCleanupRef.current = true;
    useProjectStore.getState().loadProject(recovery.project);
    clearAutosave();
    setRecovery(null);
    resetTransport();
    void restoreMediaCache();
    showToast("Autosave recovered — save it with Ctrl+S to keep it");
  }, [recovery, showToast, resetTransport]);

  const discardAutosave = useCallback(() => {
    clearAutosave();
    setRecovery(null);
    showToast("Autosave discarded");
  }, [showToast]);

  // --- Step 7: restore cached media + clean up removed assets --------

  // On load, restore imported files and generated thumbnails/peaks
  // from the IndexedDB cache (imports persist across reloads now).
  useEffect(() => {
    void restoreMediaCache();
  }, []);

  // When assets leave the project (e.g. an import is undone), drop
  // their held file and every cached record for them, so undone
  // imports do not leave orphaned blobs in IndexedDB.
  // AUDIT FIX — a whole-project load (New / Open / recovery) also
  // removes every asset id at once, but that is not a deletion: the
  // user may undo back to the previous project, and an Opened
  // project must restore its media from the cache. When
  // suppressAssetCleanupRef is set, the blobs and the in-memory
  // files are kept for that one transition.
  useEffect(() => {
    let previousIds = new Set(
      useProjectStore.getState().project.assets.map((a) => a.id),
    );
    const unsubscribe = useProjectStore.subscribe((state) => {
      const currentIds = new Set(state.project.assets.map((a) => a.id));
      if (suppressAssetCleanupRef.current) {
        suppressAssetCleanupRef.current = false;
      } else {
        for (const id of previousIds) {
          if (!currentIds.has(id)) {
            revokeImportedFile(id);
            void deleteCachedAsset(id);
          }
        }
      }
      previousIds = currentIds;
    });
    return unsubscribe;
  }, []);

  // Playwright verification handle for the media cache (Step 7):
  // persistence, per-asset thumbnail/peak/proxy state, and jobs.
  useEffect(() => {
    (window as unknown as { __k3ycutMediaDebug?: () => unknown }).__k3ycutMediaDebug =
      async () => {
        const project = useProjectStore.getState().project;
        const persistent = await isMediaCachePersistent();
        const assets: Record<string, { thumbnails: number; peaks: boolean; proxy: boolean; waveformUsedWorker: boolean | null }> = {};
        for (const asset of project.assets) {
          assets[asset.id] = {
            thumbnails: getThumbnails(asset.id)?.length ?? 0,
            peaks: getPeaks(asset.id) !== undefined,
            proxy: hasProxy(asset.id),
            waveformUsedWorker: getLastIndexResult(asset.id)?.waveformUsedWorker ?? null,
          };
        }
        return {
          persistent,
          cacheVersion: getMediaCacheVersion(),
          assets,
          jobs: getMediaJobs(),
        };
      };
  }, []);

  const openImportPicker = useCallback(() => {
    importInputRef.current?.click();
  }, []);

  /**
   * Probe + register picked/dropped files, then add the ones that
   * probed cleanly in one undoable command. Unsupported/unreadable
   * files are reported, never fatal. Step 7: each imported file is
   * then indexed in the background (thumbnails / waveform / proxy)
   * — indexing never blocks the import toast.
   */
  const handleImportFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const { imported, skipped, filesByAssetId, cacheError } = await importMediaFiles(files);
      if (imported.length > 0) {
        useProjectStore.getState().dispatch(addAssetsCommand(imported));
        for (const asset of imported) {
          const file = filesByAssetId.get(asset.id);
          if (file !== undefined) {
            // Step 12: enforce the cache budget once indexing
            // finishes (the new blobs may have pushed it over).
            void indexAsset(asset, file).then(() => {
              void enforceCacheLimit(
                loadSettings().cacheSizeMB * 1024 * 1024,
              ).then(() => {
                refreshCacheUsage();
              });
            });
          }
        }
      }
      const parts: string[] = [];
      if (imported.length > 0) {
        parts.push(
          imported.length === 1
            ? `Imported ${imported[0]?.sourcePath ?? "media"}`
            : `Imported ${imported.length} media files`,
        );
      }
      if (cacheError !== undefined) {
        parts.push(`Could not cache the file in this browser (${cacheError}) — the import works for this session only`);
      }
      for (const skippedFile of skipped) {
        parts.push(`Skipped ${skippedFile.name}: ${skippedFile.reason}`);
      }
      if (parts.length > 0) showToast(parts.join(" — "));
    },
    [showToast, refreshCacheUsage],
  );

  const onImportInputChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const files = [...(event.target.files ?? [])];
      // Reset the input so the same file can be picked again.
      event.target.value = "";
      await handleImportFiles(files);
    },
    [handleImportFiles],
  );

  const requestRelink = useCallback((assetId: string) => {
    setRelinkTargetId(assetId);
    relinkInputRef.current?.click();
  }, []);

  const onRelinkInputChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Reset the input so the same file can be picked again.
      event.target.value = "";
      const assetId = relinkTargetId;
      setRelinkTargetId(null);
      if (file === undefined || assetId === null) return;
      const asset = useProjectStore
        .getState()
        .project.assets.find((a) => a.id === assetId);
      if (asset === undefined) {
        showToast("That asset is no longer in the project");
        return;
      }
      try {
        const { patch } = await relinkMediaFile(asset, file);
        useProjectStore.getState().dispatch(updateAssetCommand(assetId, patch));
        // Step 7: re-index the relinked file (fresh thumbnails/peaks),
        // then enforce the cache budget (Step 12) as after an import.
        const updated = useProjectStore
          .getState()
          .project.assets.find((a) => a.id === assetId);
        if (updated !== undefined) {
          void indexAsset(updated, file).then(() => {
            void enforceCacheLimit(
              loadSettings().cacheSizeMB * 1024 * 1024,
            ).then(() => {
              refreshCacheUsage();
            });
          });
        }
        showToast(`Relinked ${file.name}`);
      } catch (error) {
        showToast(
          `Could not relink ${file.name}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      }
    },
    [relinkTargetId, showToast, refreshCacheUsage],
  );

  useEffect(() => {
    let cancelled = false;
    platform
      .getAppInfo()
      .then((info) => {
        if (!cancelled) setAppInfo(info);
      })
      .catch(() => {
        // Version display falls back to "0.1.0" below.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Playwright verification handle (same pattern as the canvas's
  // window.__k3ycutLastDrawnClips): lets the Step 4 checks read the
  // live project (clip positions, dirty flag) without DOM scraping.
  useEffect(() => {
    (window as unknown as { __k3ycutGetProject?: () => unknown }).__k3ycutGetProject =
      () => useProjectStore.getState().project;
    (window as unknown as { __k3ycutGetHistory?: () => unknown }).__k3ycutGetHistory =
      () => ({
        past: useProjectStore.getState().past.length,
        future: useProjectStore.getState().future.length,
        dirty: useProjectStore.getState().dirty,
      });
  }, []);

  // Playwright verification handle for playback (Step 8): the
  // live playhead / transport / run stats, plus the engine's own
  // counters and the selected clip's gizmo rect in canvas pixels.
  useEffect(() => {
    (window as unknown as { __k3ycutPlaybackDebug?: () => unknown }).__k3ycutPlaybackDebug =
      () => {
        const playback = usePlaybackStore.getState();
        const engine = getPlaybackEngine();
        return {
          playheadUs: playback.playheadUs,
          playing: playback.playing,
          rate: playback.rate,
          inUs: playback.inUs,
          outUs: playback.outUs,
          loop: playback.loop,
          aspect: playback.aspect,
          fillMode: playback.fillMode,
          stats: playback.stats,
          engine: engine?.getRunStats() ?? null,
          audio: engine?.getAudioDiagnostics() ?? null,
          gizmo: engine?.getLastGizmo() ?? null,
          frameRect: engine?.getLastFrameRect() ?? null,
        };
      };
  }, []);

  // Playwright verification handle for export (Step 9): the panel
  // state, the probed recording formats, and the last export result.
  useEffect(() => {
    (window as unknown as { __k3ycutExportDebug?: () => unknown }).__k3ycutExportDebug =
      () => ({
        open: exportOpen,
        capabilities: probeExportCapabilities(),
        lastResult: getLastExportResult(),
      });
  }, [exportOpen]);

  // Playwright verification handle for Step 11: model states, the
  // last caption/beat runs (which engine produced them), beat
  // markers, background-removal stats, and Web Speech availability.
  useEffect(() => {
    (window as unknown as { __k3ycutAiDebug?: () => unknown }).__k3ycutAiDebug =
      () => ({
        models: useAiModelStore.getState().models,
        lastCaptionRun: getLastCaptionRun(),
        lastBeatRun: getLastBeatRun(),
        beats: useBeatStore.getState(),
        bg: bgMaskStats(),
        speechRecognition: isSpeechRecognitionAvailable(),
        captionsOpen,
      });
  }, [captionsOpen]);
  // through the exact evaluateFrame + drawCompositedFrame path the
  // preview and the export share, and return its pixels. Sample
  // clips render as generated frames, text layers from the model.
  // The downsampled pixel array lets a script compare two frames
  // (e.g. preview vs. an exported frame) without a PNG decoder.
  useEffect(() => {
    (
      window as unknown as {
        __k3ycutRenderFrame?: (
          timeUs: number,
          width?: number,
          height?: number,
        ) => unknown;
      }
    ).__k3ycutRenderFrame = (timeUs: number, width = 480, height = 270) => {
      const project = useProjectStore.getState().project;
      const plan = evaluateFrame(project, timeUs);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(2, Math.round(width));
      canvas.height = Math.max(2, Math.round(height));
      const ctx = canvas.getContext("2d");
      if (ctx === null) return null;
      drawCompositedFrame(ctx, plan, (layer) => {
        if (layer.text !== undefined) return { kind: "text" };
        if (layer.asset === null || layer.asset.isSample === true) {
          return { kind: "mock" };
        }
        return { kind: "waiting", label: layer.asset.sourcePath };
      }, {
        fillMode: "color",
        projectWidth: project.canvas.width,
        projectHeight: project.canvas.height,
        projectFps: project.canvas.fps,
        qualityPx: Math.max(canvas.width, canvas.height),
      });
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const src = imageData.data;
      const outW = 96;
      const outH = 54;
      const pixels: number[] = [];
      const blockW = canvas.width / outW;
      const blockH = canvas.height / outH;
      let brightnessSum = 0;
      for (let oy = 0; oy < outH; oy += 1) {
        for (let ox = 0; ox < outW; ox += 1) {
          let r = 0;
          let g = 0;
          let b = 0;
          let n = 0;
          const y0 = Math.floor(oy * blockH);
          const y1 = Math.max(y0 + 1, Math.floor((oy + 1) * blockH));
          const x0 = Math.floor(ox * blockW);
          const x1 = Math.max(x0 + 1, Math.floor((ox + 1) * blockW));
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const i = (y * canvas.width + x) * 4;
              r += src[i] ?? 0;
              g += src[i + 1] ?? 0;
              b += src[i + 2] ?? 0;
              n += 1;
            }
          }
          const mr = Math.round(r / Math.max(1, n));
          const mg = Math.round(g / Math.max(1, n));
          const mb = Math.round(b / Math.max(1, n));
          pixels.push(mr, mg, mb);
          brightnessSum += (mr + mg + mb) / 3;
        }
      }
      return {
        width: canvas.width,
        height: canvas.height,
        meanBrightness: brightnessSum / (outW * outH),
        pixels,
        dataUrl: canvas.toDataURL("image/png"),
      };
    };
  }, []);

  // Persist layout whenever it changes.
  useEffect(() => {
    saveLayout(layout);
  }, [layout]);

  const toggleMaximize = useCallback((panel: MaximizedPanel) => {
    setMaximizedPanel((current) => (current === panel ? null : panel));
  }, []);

  const toggleProjectCollapse = useCallback(() => {
    setLayout((prev) => {
      const next = !prev.projectCollapsed;
      collapsedRef.current.project = next;
      return { ...prev, projectCollapsed: next };
    });
  }, []);

  const toggleInspectorCollapse = useCallback(() => {
    setLayout((prev) => {
      const next = !prev.inspectorCollapsed;
      collapsedRef.current.inspector = next;
      return { ...prev, inspectorCollapsed: next };
    });
  }, []);

  // Keep the resizable panels in sync with the collapsed state. The
  // imperative calls can throw in jsdom (no layout measurement), where
  // the icon rail is driven by React state alone — so they are guarded.
  useEffect(() => {
    try {
      if (layout.projectCollapsed) projectPanelRef.current?.collapse();
      else projectPanelRef.current?.expand();
    } catch {
      // jsdom only; the rail still renders from layout state.
    }
  }, [layout.projectCollapsed]);

  useEffect(() => {
    try {
      if (layout.inspectorCollapsed) inspectorPanelRef.current?.collapse();
      else inspectorPanelRef.current?.expand();
    } catch {
      // jsdom only; the rail still renders from layout state.
    }
  }, [layout.inspectorCollapsed]);

  const resetLayout = useCallback(() => {
    clearLayout();
    collapsedRef.current = { project: false, inspector: false };
    setLayout({ ...DEFAULT_LAYOUT });
    setMaximizedPanel(null);
    setZoomPct(100);
    setLayoutKey((key) => key + 1);
    showToast("Layout reset to defaults");
  }, [showToast]);

  // A workspace switch is a layout change with consequences: the
  // Project tab follows the workspace, the Inspector expands and
  // scrolls to the workspace's section (via its `workspace` prop),
  // and Captions opens the AI captions panel. The whole layout —
  // workspace + tab — persists in k3ycut:layout:v1.
  const setWorkspace = useCallback((workspace: WorkspaceId) => {
    const def = workspaceDef(workspace);
    setLayout((prev) => ({ ...prev, workspace, projectTab: def.projectTab }));
    if (workspace === "captions") setCaptionsOpen(true);
  }, []);

  const setProjectTab = useCallback((tab: ProjectTab) => {
    setLayout((prev) => ({ ...prev, projectTab: tab }));
  }, []);

  // AUDIT FIX — the Effects menu pointed at tabs that already exist,
  // but was a fake "Coming soon": opening a tab also un-collapses
  // the Project panel so the tab is actually visible.
  const openProjectTab = useCallback((tab: ProjectTab) => {
    setLayout((prev) => ({ ...prev, projectTab: tab, projectCollapsed: false }));
  }, []);

  // Central keymap handling.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const inField =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true;

      if (event.key === "Escape") {
        setShortcutsOpen(false);
        return;
      }
      if (inField) return;
      // Space is always mock play/pause (Step 3) — buttons are
      // activated with Enter, so a focused toolbar button never
      // swallows Space after being clicked.
      if (tag === "BUTTON" && event.key === "Enter") return;

      const def = matchShortcut(event, effectiveShortcuts);
      if (def === null) return;

      if (def.id === "play-pause") {
        event.preventDefault();
        timelineControlsRef.current?.togglePlay();
        return;
      }
      // Step 8: J/K/L shuttle and I/O in/out points, via the
      // playback store (the engine follows the rate / range).
      if (def.id === "shuttle-j" || def.id === "shuttle-k" || def.id === "shuttle-l") {
        event.preventDefault();
        usePlaybackStore.getState().shuttle(
          def.id === "shuttle-j" ? "j" : def.id === "shuttle-k" ? "k" : "l",
        );
        return;
      }
      if (def.id === "in-point") {
        event.preventDefault();
        usePlaybackStore.getState().setInPoint(usePlaybackStore.getState().playheadUs);
        showToast("In point set");
        return;
      }
      if (def.id === "out-point") {
        event.preventDefault();
        usePlaybackStore.getState().setOutPoint(usePlaybackStore.getState().playheadUs);
        showToast("Out point set");
        return;
      }
      if (def.id === "frame-step" || def.id === "frame-step-next") {
        event.preventDefault();
        timelineControlsRef.current?.stepFrame(def.id === "frame-step-next" ? 1 : -1);
        return;
      }
      if (def.id === "second-step" || def.id === "second-step-next") {
        event.preventDefault();
        timelineControlsRef.current?.stepSecond(def.id === "second-step-next" ? 1 : -1);
        return;
      }
      if (def.id === "start-end") {
        event.preventDefault();
        timelineControlsRef.current?.goToStart();
        return;
      }
      if (def.id === "go-to-end") {
        event.preventDefault();
        timelineControlsRef.current?.goToEnd();
        return;
      }
      if (def.id === "marker") {
        event.preventDefault();
        timelineControlsRef.current?.addMarker();
        return;
      }
      if (def.id === "zoom-fit") {
        event.preventDefault();
        timelineControlsRef.current?.zoomFit();
        return;
      }
      if (def.id === "tool-select" || def.id === "tool-razor" || def.id === "tool-hand" || def.id === "tool-zoom") {
        event.preventDefault();
        setTool(TOOL_FROM_KEY[def.matchKey] ?? "select");
        return;
      }
      if (def.id === "toggle-snap") {
        event.preventDefault();
        setSnap((value) => !value);
        return;
      }
      if (def.id === "zoom-in-out") {
        event.preventDefault();
        setZoomPct((value) => {
          if (event.key === "+" || event.key === "=") return Math.min(400, value + 25);
          return Math.max(25, value - 25);
        });
        return;
      }
      if (def.id === "shortcuts" || def.id === "shortcuts-alt") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (def.id === "save") {
        event.preventDefault();
        saveProject(false);
        return;
      }
      if (def.id === "import") {
        event.preventDefault();
        openImportPicker();
        return;
      }
      // Step 9: Ctrl+E opens the export side panel.
      if (def.id === "export") {
        event.preventDefault();
        setExportOpen(true);
        return;
      }
      if (def.id === "undo") {
        event.preventDefault();
        undo();
        return;
      }
      if (def.id === "redo" || def.id === "redo-alt") {
        event.preventDefault();
        redo();
        return;
      }
      if (def.id === "split") {
        event.preventDefault();
        timelineControlsRef.current?.splitAtPlayhead();
        return;
      }
      if (def.id === "delete") {
        event.preventDefault();
        // Ripple toggle on: plain Delete ripple-deletes too.
        if (ripple) timelineControlsRef.current?.rippleDeleteSelected();
        else timelineControlsRef.current?.deleteSelected();
        return;
      }
      if (def.id === "ripple-delete") {
        event.preventDefault();
        timelineControlsRef.current?.rippleDeleteSelected();
        return;
      }
      if (def.id === "duplicate") {
        event.preventDefault();
        timelineControlsRef.current?.duplicateSelected();
        return;
      }
      // Everything else is a later step: say so instead of failing silently.
      event.preventDefault();
      showToast(`${def.label} — available in Step ${def.step}`);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showToast, undo, redo, ripple, saveProject, openImportPicker, effectiveShortcuts]);

  // Audit fix: clip actions in the menus are enabled only with a
  // selection — before this, Edit → Delete was always enabled and
  // silently did nothing with no clip selected.
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const hasSelection = selectedClipId !== null;

  const menus: MenuDef[] = [
    {
      label: "File",
      items: [
        { label: "New Project", action: newProject },
        {
          label: "Open Project…",
          action: () => fileInputRef.current?.click(),
        },
        { label: "Save", shortcut: "Ctrl+S", action: () => saveProject(false) },
        { label: "Save As…", action: () => saveProject(true) },
        { label: "Import Media…", shortcut: "Ctrl+I", action: openImportPicker },
        { label: "Export…", shortcut: "Ctrl+E", action: () => setExportOpen(true) },
      ],
    },
    {
      label: "Edit",
      items: [
        { label: "Undo", shortcut: "Ctrl+Z", action: undo },
        { label: "Redo", shortcut: "Ctrl+Shift+Z", action: redo },
        {
          label: "Duplicate",
          shortcut: "Ctrl+D",
          action: hasSelection
            ? () => timelineControlsRef.current?.duplicateSelected()
            : undefined,
          disabledReason: hasSelection ? undefined : "Select a clip first",
        },
        {
          label: "Delete",
          shortcut: "Delete",
          action: hasSelection
            ? () => timelineControlsRef.current?.deleteSelected()
            : undefined,
          disabledReason: hasSelection ? undefined : "Select a clip first",
        },
        {
          label: "Ripple Delete",
          shortcut: "Shift+Delete",
          action: hasSelection
            ? () => timelineControlsRef.current?.rippleDeleteSelected()
            : undefined,
          disabledReason: hasSelection ? undefined : "Select a clip first",
        },
      ],
    },
    {
      label: "Clip",
      items: [
        {
          label: "Split at Playhead",
          shortcut: "Ctrl+B",
          action: hasSelection
            ? () => timelineControlsRef.current?.splitAtPlayhead()
            : undefined,
          disabledReason: hasSelection ? undefined : "Select a clip first",
        },
        { label: "Speed…", action: hasSelection
          ? () => {
              // AUDIT FIX — Speed lives in the Inspector: reveal
              // that section (un-collapse the panel, expand the
              // section, scroll to it) instead of a fake "Coming
              // soon". The section itself edits the selected clip.
              setLayout((prev) => ({ ...prev, inspectorCollapsed: false }));
              useCreativeUiStore.getState().requestRevealSection("Speed");
            }
          : undefined,
          disabledReason: hasSelection ? undefined : "Select a clip first" },
      ],
    },
    {
      label: "Sequence",
      items: [
        { label: "Add Marker", shortcut: "M", action: () => timelineControlsRef.current?.addMarker() },
      ],
    },
    {
      label: "Effects",
      items: [
        // AUDIT FIX — both tabs already exist in the Project panel;
        // these were fake "Coming soon — Step 10" entries.
        { label: "Add Effect…", action: () => openProjectTab("Effects") },
        { label: "Transitions…", action: () => openProjectTab("Transitions") },
      ],
    },
    {
      label: "Captions",
      items: [{ label: "Auto-Captions…", action: () => setCaptionsOpen(true) }],
    },
    {
      label: "View",
      items: [
        { label: "Reset Layout", action: resetLayout },
        {
          label: layout.simpleMode ? "Switch to Pro Mode" : "Switch to Simple Mode",
          action: () =>
            updateSettings({
              ...settings,
              mode: layout.simpleMode ? "pro" : "simple",
            }),
        },
        { label: "Shortcuts…", shortcut: "Ctrl+/", action: () => setShortcutsOpen(true) },
      ],
    },
    {
      label: "Help",
      items: [
        { label: "Shortcuts…", shortcut: "Ctrl+/", action: () => setShortcutsOpen(true) },
        {
          label: "About K3yCut",
          action: () => showToast(`K3yCut ${appInfo?.version ?? "0.1.0"} — web-only editor, Step 12 release (settings, error boundary, diagnostics, accessibility audit)`),
        },
      ],
    },
  ];

  const simpleMode = layout.simpleMode;
  const showAdvanced = !simpleMode;

  const projectPanel = (
    <ProjectPanel
      activeTab={layout.projectTab as ProjectTab}
      onTabChange={setProjectTab}
      collapsed={layout.projectCollapsed}
      maximized={maximizedPanel === "project"}
      onToggleCollapse={toggleProjectCollapse}
      onToggleMaximize={() => toggleMaximize("project")}
      onImportFiles={handleImportFiles}
      onImportClick={openImportPicker}
      onRelinkRequest={requestRelink}
    />
  );
  const monitorPanel = (
    <ProgramMonitor
      maximized={maximizedPanel === "monitor"}
      onToggleMaximize={() => toggleMaximize("monitor")}
      onToast={showToast}
    />
  );
  const inspectorPanel = (
    <Inspector
      workspace={layout.workspace}
      maximized={maximizedPanel === "inspector"}
      onToggleMaximize={() => toggleMaximize("inspector")}
      collapsed={layout.inspectorCollapsed}
      onToggleCollapse={toggleInspectorCollapse}
      showAdvanced={showAdvanced}
      showAudioMeters={layout.workspace === "audio"}
    />
  );
  const timelinePanel = (
    <Timeline
      tool={tool}
      onToolChange={setTool}
      snap={snap}
      onSnapChange={setSnap}
      ripple={ripple}
      onRippleChange={setRipple}
      magnet={magnet}
      onMagnetChange={setMagnet}
      zoomPct={zoomPct}
      onZoomChange={setZoomPct}
      maximized={maximizedPanel === "timeline"}
      onToggleMaximize={() => toggleMaximize("timeline")}
      showMeters={showAdvanced}
      controlsRef={timelineControlsRef}
      onFpsChange={setTimelineFps}
      onToast={showToast}
      onOpenCaptions={() => setCaptionsOpen(true)}
      highlightTrackId={WORKSPACE_HIGHLIGHT_TRACK[layout.workspace]}
    />
  );

  const topArea =
    maximizedPanel === "project" ? (
      <div className="min-h-0 flex-1">{projectPanel}</div>
    ) : maximizedPanel === "monitor" ? (
      <div className="min-h-0 flex-1">{monitorPanel}</div>
    ) : maximizedPanel === "inspector" ? (
      <div className="min-h-0 flex-1">{inspectorPanel}</div>
    ) : (
      <PanelGroup
        key={`top-${layoutKey}`}
        direction="horizontal"
        className="flex min-h-0 flex-1"
        onLayout={(sizes) => {
          // Don't overwrite saved sizes while a panel is collapsed.
          if (collapsedRef.current.project || collapsedRef.current.inspector) return;
          const [project, monitor, inspector] = sizes;
          if (
            project === undefined || monitor === undefined || inspector === undefined
          )
            return;
          setLayout((prev) => ({
            ...prev,
            projectSize: project,
            monitorSize: monitor,
            inspectorSize: inspector,
          }));
        }}
      >
        <Panel
          ref={projectPanelRef}
          id="project"
          order={1}
          defaultSize={layout.projectCollapsed ? 3 : layout.projectSize}
          minSize={12}
          maxSize={35}
          collapsible
          collapsedSize={3}
          onCollapse={() => {
            collapsedRef.current.project = true;
            setLayout((prev) => ({ ...prev, projectCollapsed: true }));
          }}
          onExpand={() => {
            collapsedRef.current.project = false;
            setLayout((prev) => ({ ...prev, projectCollapsed: false }));
          }}
          className="min-h-0"
        >
          {projectPanel}
        </Panel>
        <PanelResizeHandle className={HORIZONTAL_HANDLE_CLASS} />
        <Panel
          id="monitor"
          order={2}
          defaultSize={layout.monitorSize}
          minSize={30}
          className="min-h-0"
        >
          {monitorPanel}
        </Panel>
        <PanelResizeHandle className={HORIZONTAL_HANDLE_CLASS} />
        <Panel
          ref={inspectorPanelRef}
          id="inspector"
          order={3}
          defaultSize={layout.inspectorCollapsed ? 3 : layout.inspectorSize}
          minSize={18}
          maxSize={40}
          collapsible
          collapsedSize={3}
          onCollapse={() => {
            collapsedRef.current.inspector = true;
            setLayout((prev) => ({ ...prev, inspectorCollapsed: true }));
          }}
          onExpand={() => {
            collapsedRef.current.inspector = false;
            setLayout((prev) => ({ ...prev, inspectorCollapsed: false }));
          }}
          className="min-h-0"
        >
          {inspectorPanel}
        </Panel>
      </PanelGroup>
    );

  return (
    <div className="flex h-full flex-col bg-workspace font-sans text-ink">
      {/* Step 12 a11y: skip link — the first Tab stop, visible on focus. */}
      <a
        href="#timeline-region"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[70] focus:rounded-control focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-onaccent"
      >
        Skip to timeline
      </a>
      {testError && <ThrowTestError />}
      <MenuBar menus={menus} />
      <TitleBar
        projectName={projectName}
        workspace={layout.workspace}
        onWorkspaceChange={setWorkspace}
        aspect={aspect}
        onAspectChange={(next) => usePlaybackStore.getState().setAspect(next)}
        mode={simpleMode ? "simple" : "pro"}
        onModeChange={(mode) => updateSettings({ ...settings, mode })}
        theme={theme}
        onThemeChange={(next) => updateSettings({ ...settings, theme: next })}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onExport={() => setExportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="flex min-h-0 flex-1 flex-col">
        {maximizedPanel === "timeline" ? (
          <div id="timeline-region" tabIndex={-1} className="min-h-0 flex-1 outline-none">
            {timelinePanel}
          </div>
        ) : (
          <PanelGroup
            key={`vertical-${layoutKey}`}
            direction="vertical"
            className="flex min-h-0 flex-1 flex-col"
            onLayout={(sizes) => {
              const [main, timeline] = sizes;
              if (main === undefined || timeline === undefined) return;
              setLayout((prev) => ({ ...prev, mainSize: main, timelineSize: timeline }));
            }}
          >
            <Panel
              id="main"
              order={1}
              defaultSize={layout.mainSize}
              minSize={30}
              className="flex min-h-0 flex-col"
            >
              {topArea}
            </Panel>
            <PanelResizeHandle className={VERTICAL_HANDLE_CLASS} />
            <Panel
              id="timeline"
              order={2}
              defaultSize={layout.timelineSize}
              minSize={15}
              className="min-h-0"
            >
              <div id="timeline-region" tabIndex={-1} className="h-full min-h-0 outline-none">
                {timelinePanel}
              </div>
            </Panel>
          </PanelGroup>
        )}
      </div>

      <StatusBar
        version={appInfo?.version ?? "0.1.0"}
        fps={timelineFps}
        droppedFrames={framesPresented > 0 ? droppedFrames : null}
        job={
          activeMediaJob === undefined
            ? null
            : {
                label: activeMediaJob.label,
                progress: activeMediaJob.progress,
                onCancel: () => cancelMediaJob(activeMediaJob.id),
              }
        }
        onResetLayout={resetLayout}
      />

      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        defs={effectiveShortcuts}
      />

      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        onChange={updateSettings}
        onClose={() => setSettingsOpen(false)}
        cacheUsage={cacheUsage}
        onClearCache={clearCache}
        onDownloadLog={downloadLog}
        logEntryCount={logEntryCount}
      />

      <ExportPanel
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        onToast={showToast}
      />

      <CaptionsPanel
        open={captionsOpen}
        onClose={() => setCaptionsOpen(false)}
        onToast={showToast}
      />

      {/* Hidden file picker for File → Open (Step 5). */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".k3y,application/json"
        data-testid="open-project-input"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={onOpenFileChange}
      />

      {/* Hidden file pickers for media import / relink (Step 6). The
          accept list covers the MIME types browsers report plus the
          container extensions some pickers need to show the files. */}
      <input
        ref={importInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.mkv,.mov,.avi,.flac,.m4a,.ogg,.opus,.webp,.gif"
        data-testid="import-input"
        multiple
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={onImportInputChange}
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.mkv,.mov,.avi,.flac,.m4a,.ogg,.opus,.webp,.gif"
        data-testid="relink-input"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={onRelinkInputChange}
      />

      <RecoveryDialog
        open={recovery !== null}
        projectName={recovery?.project.name ?? ""}
        savedAt={recovery?.savedAt ?? 0}
        onRecover={recoverAutosave}
        onDiscard={discardAutosave}
      />

      {toast !== null && (
        <div
          role="status"
          className="fixed bottom-10 left-1/2 z-[60] -translate-x-1/2 rounded-control border border-hairline bg-raised px-3 py-2 text-xs text-ink shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
