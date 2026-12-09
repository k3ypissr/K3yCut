import { useEffect } from "react";

interface RecoveryDialogProps {
  /** True while the prompt is shown. */
  open: boolean;
  /** Name of the project in the autosave snapshot. */
  projectName: string;
  /** `Date.now()` when the autosave was written. */
  savedAt: number;
  onRecover: () => void;
  onDiscard: () => void;
}

/**
 * Crash-recovery prompt (Step 5).
 *
 * Shown on load when an autosave snapshot is newer than the last
 * saved state: the previous session ended (crash, closed tab, power
 * loss) with unsaved edits. Recover loads the autosaved project;
 * Discard deletes the snapshot and keeps the fresh seed project.
 */
export default function RecoveryDialog({
  open,
  projectName,
  savedAt,
  onRecover,
  onDiscard,
}: RecoveryDialogProps) {
  // Close on Escape = Discard (the safe default: nothing is loaded
  // silently, and the snapshot stays gone either way).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDiscard();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onDiscard]);

  if (!open) return null;

  const when = new Date(savedAt).toLocaleString();

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Recover autosave"
        className="w-[420px] rounded-panel border border-hairline bg-raised p-5 shadow-[0_16px_48px_rgba(0,0,0,0.6)]"
      >
        <h2 className="text-[15px] font-semibold text-ink">Recover autosave?</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-secondary">
          K3yCut found an autosave of{" "}
          <span className="font-medium text-ink">{projectName}</span> from{" "}
          <span className="font-mono text-[12px] text-ink">{when}</span>, newer than
          your last save. The previous session ended with unsaved changes.
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-secondary">
          Recovering loads the autosaved project (it stays unsaved until you
          press Ctrl+S). Discarding deletes the autosave.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onDiscard}
            className="rounded-control border border-hairline bg-panel px-3 py-1.5 text-[13px] text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Discard autosave
          </button>
          <button
            type="button"
            onClick={onRecover}
            autoFocus
            className="rounded-control bg-accent px-3 py-1.5 text-[13px] font-medium text-black transition-colors duration-ui ease-out hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Recover autosave
          </button>
        </div>
      </div>
    </div>
  );
}
