import { RotateCcw, X } from "lucide-react";

interface StatusBarProps {
  version: string;
  /** Measured timeline FPS (null until the first play/drag). */
  fps?: number | null;
  /** Step 8: dropped frames this playback run (null = no run yet). */
  droppedFrames?: number | null;
  /** Step 7: the running background job (indexing), if any. */
  job?: { label: string; progress: number; onCancel: () => void } | null;
  onResetLayout: () => void;
}

/**
 * Status bar (spec §3): job progress, render status, project
 * fps/resolution (mock), and honest platform text — "Web · browser",
 * no fake GPU reading.
 */
export default function StatusBar({ version, fps = null, droppedFrames = null, job = null, onResetLayout }: StatusBarProps) {
  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-hairline bg-panel px-3 text-[11px] text-ink-secondary">
      {job !== null ? (
        <span className="flex min-w-0 items-center gap-1.5" title="Background job — click × to cancel">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden="true" />
          <span className="truncate">
            {job.label}… {Math.round(job.progress * 100)}%
          </span>
          <button
            type="button"
            aria-label={`Cancel ${job.label}`}
            title={`Cancel ${job.label}`}
            onClick={job.onCancel}
            className="shrink-0 rounded p-0.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ) : (
        <span className="flex items-center gap-1.5" title="Job progress">
          <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
          Idle
        </span>
      )}
      <span className="hidden sm:inline" title="Render status">
        Ready
      </span>
      <span className="flex-1" />
      <span className="font-mono" title="Project canvas (mock)">
        1920×1080 · 30 fps
      </span>
      {fps !== null && (
        <span className="font-mono" title="Timeline FPS — measured while mock-playing or dragging">
          {fps} fps
        </span>
      )}
      {droppedFrames !== null && (
        <span className="font-mono" title="Dropped frames this playback run (Step 8)">
          Dropped {droppedFrames}
        </span>
      )}
      <span title="Platform — web build, no native GPU access">Web · browser</span>
      <button
        type="button"
        onClick={onResetLayout}
        title="Reset layout to defaults"
        className="flex items-center gap-1 rounded-control px-1.5 py-0.5 text-ink-secondary transition-colors duration-ui ease-out hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <RotateCcw className="h-3 w-3" aria-hidden="true" />
        Reset layout
      </button>
      <span className="font-mono" title="App version">
        v{version}
      </span>
    </footer>
  );
}
