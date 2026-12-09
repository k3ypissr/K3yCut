import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  SHORTCUTS,
  bindingFromEvent,
  bindingToKeys,
  bindingsEqual,
  defaultBinding,
  findBindingConflict,
  resolveShortcutDefs,
} from "../keymap";
import type { ShortcutGroup } from "../keymap";
import {
  AUTOSAVE_OPTIONS_SEC,
  CACHE_SIZE_OPTIONS_MB,
} from "../settings/settings";
import type { HardwareAcceleration, Settings } from "../settings/settings";
import type { CacheUsage } from "../media/cacheLimits";
import { formatBytes } from "../media/cacheLimits";

const GROUP_ORDER: ShortcutGroup[] = ["Playback", "Editing", "Tools", "Timeline", "File", "Help"];

const AUTOSAVE_LABELS: Record<number, string> = {
  0: "Off — no automatic snapshots",
  15: "Every 15 seconds",
  30: "Every 30 seconds",
  60: "Every minute",
  120: "Every 2 minutes",
  300: "Every 5 minutes",
};

const HW_LABELS: { value: HardwareAcceleration; label: string }[] = [
  { value: "auto", label: "Automatic (recommended)" },
  { value: "webgpu", label: "Prefer WebGPU" },
  { value: "cpu", label: "CPU only (wasm)" },
];

interface SettingsPanelProps {
  open: boolean;
  settings: Settings;
  onChange: (next: Settings) => void;
  onClose: () => void;
  cacheUsage: CacheUsage | null;
  onClearCache: () => void;
  onDownloadLog: () => void;
  logEntryCount: number;
}

const SELECT_CLASS =
  "h-8 w-full rounded-control border border-hairline bg-raised px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Settings panel (Step 12, release). Every control here persists
 * (localStorage `k3ycut:settings:v1`) and takes effect immediately:
 * mode and theme re-render the shell, the autosave interval
 * re-arms the autosave timer, the cache size re-runs the budget
 * enforcement, the hardware-acceleration preference re-orders the
 * background-removal device attempts, and shortcut rebinds apply
 * to the central keymap at once.
 *
 * The shortcut editor captures one key press per row: press Escape
 * to cancel, and a binding that is already taken shows a conflict
 * warning and is not applied. Reset to defaults clears every
 * rebind at once.
 */
export default function SettingsPanel({
  open,
  settings,
  onChange,
  onClose,
  cacheUsage,
  onClearCache,
  onDownloadLog,
  logEntryCount,
}: SettingsPanelProps) {
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ id: string; other: string } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<Element | null>(null);

  // Focus the dialog on open and return focus to whatever had it
  // when the panel closes (keyboard users land back where they were).
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement;
    dialogRef.current?.focus();
    return () => {
      const previous = previouslyFocusedRef.current as HTMLElement | null;
      previous?.focus?.();
    };
  }, [open ]);

  // Escape closes the panel (unless a rebind capture is in progress,
  // where Escape cancels the capture instead — see below).
  useEffect(() => {
    if (!open || capturingId !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, capturingId, onClose]);

  // Shortcut capture: one key press (capture phase, so the app's
  // own keymap never sees it — pressing Space here must not start
  // playback).
  useEffect(() => {
    if (capturingId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        setCapturingId(null);
        return;
      }
      const binding = bindingFromEvent(event);
      if (binding === null) return; // Bare modifier — keep waiting.
      const defs = resolveShortcutDefs(settings.shortcutOverrides);
      const clash = findBindingConflict(defs, binding, capturingId);
      if (clash !== null) {
        setConflict({ id: capturingId, other: clash.label });
        setCapturingId(null);
        return;
      }
      setConflict(null);
      const overrides = { ...settings.shortcutOverrides };
      const def = SHORTCUTS.find((d) => d.id === capturingId);
      if (def !== undefined && bindingsEqual(binding, defaultBinding(def))) {
        delete overrides[capturingId];
      } else {
        overrides[capturingId] = binding;
      }
      onChange({ ...settings, shortcutOverrides: overrides });
      setCapturingId(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturingId, settings, onChange]);

  if (!open) return null;

  const defs = resolveShortcutDefs(settings.shortcutOverrides);
  const rebindCount = Object.keys(settings.shortcutOverrides).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-testid="settings-panel"
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-panel border border-hairline bg-panel shadow-[0_16px_64px_rgba(0,0,0,0.6)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <h2 className="text-sm font-semibold">Settings</h2>
          <button
            type="button"
            aria-label="Close Settings"
            title="Close (Esc)"
            onClick={onClose}
            className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 p-4">
          {/* --- General ------------------------------------------------ */}
          <section aria-label="General">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              General
            </h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="settings-mode" className="text-[13px] text-ink">
                  Mode
                  <span className="block text-[11px] text-ink-secondary">
                    Simple hides advanced inspector sections and audio meters.
                  </span>
                </label>
                <div
                  id="settings-mode"
                  className="flex shrink-0 items-center rounded-control border border-hairline bg-raised p-0.5"
                  role="group"
                  aria-label="Simple or Pro mode"
                >
                  {(["simple", "pro"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={settings.mode === value}
                      onClick={() => onChange({ ...settings, mode: value })}
                      className={`rounded-[4px] px-2 py-1 text-xs font-medium capitalize transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                        settings.mode === value
                          ? "bg-accent/15 text-accent"
                          : "text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="settings-theme" className="text-[13px] text-ink">
                  Theme
                </label>
                <div
                  id="settings-theme"
                  className="flex shrink-0 items-center rounded-control border border-hairline bg-raised p-0.5"
                  role="group"
                  aria-label="Theme"
                >
                  {(["dark", "light"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={settings.theme === value}
                      onClick={() => onChange({ ...settings, theme: value })}
                      className={`rounded-[4px] px-2 py-1 text-xs font-medium capitalize transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                        settings.theme === value
                          ? "bg-accent/15 text-accent"
                          : "text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* --- Performance -------------------------------------------- */}
          <section aria-label="Performance">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Performance
            </h3>
            <div className="space-y-3">
              <div>
                <label htmlFor="settings-hw" className="mb-1 block text-[13px] text-ink">
                  Hardware acceleration
                </label>
                <select
                  id="settings-hw"
                  data-testid="settings-hw"
                  value={settings.hardwareAcceleration}
                  onChange={(event) =>
                    onChange({
                      ...settings,
                      hardwareAcceleration: event.target.value as HardwareAcceleration,
                    })
                  }
                  className={SELECT_CLASS}
                >
                  {HW_LABELS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  Controls the AI background-removal device order (WebGPU
                  vs wasm CPU). The preview compositor is Canvas 2D and
                  export goes through MediaRecorder, so neither is
                  affected by this setting.
                </p>
              </div>
              <div>
                <label htmlFor="settings-cache-size" className="mb-1 block text-[13px] text-ink">
                  Media cache size
                </label>
                <select
                  id="settings-cache-size"
                  data-testid="settings-cache-size"
                  value={settings.cacheSizeMB}
                  onChange={(event) =>
                    onChange({ ...settings, cacheSizeMB: Number(event.target.value) })
                  }
                  className={SELECT_CLASS}
                >
                  {CACHE_SIZE_OPTIONS_MB.map((size) => (
                    <option key={size} value={size}>
                      {size} MB
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  {cacheUsage === null
                    ? "Cache usage is being measured…"
                    : // AUDIT FIX — eviction deletes the cached blobs only; a
                      // file already held in memory stays available for the
                      // rest of this session, and reads as Offline after the
                      // next reload until relinked.
                      `Using ${formatBytes(cacheUsage.bytes)} across ${cacheUsage.assets} asset(s). When the cache grows past this budget, the oldest cached assets are evicted (their media stays available in this session, and reads as Offline after the next reload until relinked).`}
                </p>
                <button
                  type="button"
                  data-testid="settings-clear-cache"
                  disabled={cacheUsage === null || cacheUsage.bytes === 0}
                  onClick={onClearCache}
                  className="mt-2 rounded-control border border-hairline bg-raised px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
                >
                  Clear media cache
                </button>
              </div>
            </div>
          </section>

          {/* --- Autosave ----------------------------------------------- */}
          <section aria-label="Autosave">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Autosave
            </h3>
            <label htmlFor="settings-autosave" className="mb-1 block text-[13px] text-ink">
              Auto-save interval
            </label>
            <select
              id="settings-autosave"
              data-testid="settings-autosave"
              value={settings.autosaveIntervalSec}
              onChange={(event) =>
                onChange({ ...settings, autosaveIntervalSec: Number(event.target.value) })
              }
              className={SELECT_CLASS}
            >
              {AUTOSAVE_OPTIONS_SEC.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {AUTOSAVE_LABELS[seconds] ?? `${seconds} seconds`}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
              Snapshots of a dirty project are kept in this browser for
              crash recovery. Off means no snapshots until you save.
            </p>
          </section>

          {/* --- Keyboard shortcuts ------------------------------------- */}
          <section aria-label="Keyboard shortcuts">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                Keyboard shortcuts
                {rebindCount > 0 ? ` (${rebindCount} changed)` : ""}
              </h3>
              <button
                type="button"
                data-testid="settings-reset-shortcuts"
                disabled={rebindCount === 0}
                onClick={() => {
                  setConflict(null);
                  onChange({ ...settings, shortcutOverrides: {} });
                }}
                className="rounded-control border border-hairline bg-raised px-2 py-1 text-[11px] font-medium text-ink transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled"
              >
                Reset to defaults
              </button>
            </div>
            <p className="mb-2 text-[11px] leading-relaxed text-ink-secondary">
              Click a shortcut, then press the new keys. Escape cancels.
              A binding that is already in use is refused with a warning.
            </p>
            {GROUP_ORDER.map((group) => {
              const groupDefs = defs.filter((def) => def.group === group);
              if (groupDefs.length === 0) return null;
              return (
                <div key={group} className="mb-3">
                  <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-disabled">
                    {group}
                  </h4>
                  <ul className="space-y-1">
                    {groupDefs.map((def) => {
                      const capturing = capturingId === def.id;
                      const conflictForRow =
                        conflict !== null && conflict.id === def.id ? conflict : null;
                      return (
                        <li key={def.id} className="flex items-center gap-2 text-[13px]">
                          <span className="min-w-0 flex-1 text-ink">{def.label}</span>
                          {conflictForRow !== null && (
                            <span role="alert" className="shrink-0 text-[11px] font-medium text-danger">
                              Already used by “{conflictForRow.other}” — not changed
                            </span>
                          )}
                          <button
                            type="button"
                            data-testid={`shortcut-rebind-${def.id}`}
                            aria-label={`Rebind ${def.label}, currently ${bindingToKeys(defaultBinding(def)).join(" ")}`}
                            onClick={() => {
                              setConflict(null);
                              setCapturingId(def.id);
                            }}
                            className={`flex shrink-0 flex-wrap gap-1 rounded-control border px-1.5 py-1 transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                              capturing
                                ? "border-accent bg-accent/15"
                                : "border-hairline bg-raised hover:border-accent/50"
                            }`}
                          >
                            {capturing ? (
                              <span className="px-1 font-mono text-[11px] text-accent">
                                Press a key…
                              </span>
                            ) : (
                              def.keys.map((key) => (
                                <kbd
                                  key={key}
                                  className="rounded border border-hairline bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink"
                                >
                                  {key}
                                </kbd>
                              ))
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>

          {/* --- Diagnostics -------------------------------------------- */}
          <section aria-label="Diagnostics">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Diagnostics
            </h3>
            <p className="mb-2 text-[11px] leading-relaxed text-ink-secondary">
              {logEntryCount === 0
                ? "No diagnostic entries recorded yet. Errors are logged locally — nothing is uploaded."
                : `${logEntryCount} diagnostic entr${logEntryCount === 1 ? "y" : "ies"} recorded locally (the last 500 are kept). Download the log to attach it to a bug report.`}
            </p>
            <button
              type="button"
              data-testid="settings-download-log"
              onClick={onDownloadLog}
              className="rounded-control border border-hairline bg-raised px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-ui ease-out hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Download diagnostic log
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
