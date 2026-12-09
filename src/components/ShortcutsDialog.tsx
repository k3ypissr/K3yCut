import { X } from "lucide-react";
import { SHORTCUTS, shortcutAvailability } from "../keymap";
import type { ShortcutDef, ShortcutGroup } from "../keymap";

const GROUP_ORDER: ShortcutGroup[] = ["Playback", "Editing", "Tools", "Timeline", "File", "Help"];

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Effective definitions (Step 12): user rebinds applied. Defaults to the built-in keymap. */
  defs?: ShortcutDef[];
}

/**
 * Shortcuts dialog (Ctrl+/ or "?", Help menu). Lists every shortcut from
 * the central keymap, grouped, with the step it arrives in — "Now" for
 * shortcuts that work in Step 2. Step 12: the list shows the user's
 * rebinds, and the footer points at Settings → Keyboard shortcuts to
 * change them.
 */
export default function ShortcutsDialog({ open, onClose, defs = SHORTCUTS }: ShortcutsDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-panel border border-hairline bg-panel shadow-[0_16px_64px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <h2 className="text-sm font-semibold">Keyboard shortcuts</h2>
          <button
            type="button"
            aria-label="Close Shortcuts dialog"
            title="Close (Esc)"
            onClick={onClose}
            className="rounded-control p-1 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {GROUP_ORDER.map((group) => {
            const shortcuts = defs.filter((def) => def.group === group);
            if (shortcuts.length === 0) return null;
            return (
              <section key={group}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                  {group}
                </h3>
                <ul className="space-y-1">
                  {shortcuts.map((def) => (
                    <li key={def.id} className="flex items-center gap-2 text-[13px]">
                      <span className="flex min-w-28 shrink-0 flex-wrap gap-1">
                        {def.keys.map((key) => (
                          <kbd
                            key={key}
                            className="rounded border border-hairline bg-raised px-1.5 py-0.5 font-mono text-[11px] text-ink"
                          >
                            {key}
                          </kbd>
                        ))}
                      </span>
                      <span className="min-w-0 flex-1 text-ink">{def.label}</span>
                      <span
                        className={`shrink-0 rounded-control px-1.5 py-0.5 text-[11px] font-medium ${
                          def.implemented
                            ? "bg-success/15 text-success"
                            : "bg-raised text-ink-secondary"
                        }`}
                      >
                        {shortcutAvailability(def)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <p className="border-t border-hairline pt-3 text-[11px] leading-relaxed text-ink-disabled">
            Shortcuts marked with a step number are not active yet — pressing
            one shows a “Available in Step N” note instead of doing nothing.
            Change any shortcut in Settings → Keyboard shortcuts.
          </p>
        </div>
      </div>
    </div>
  );
}
