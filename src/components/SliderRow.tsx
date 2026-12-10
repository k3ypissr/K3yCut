/**
 * Labelled range slider (fix round 5) — the shared control for
 * tuning an applied effect / filter: Strength for effect presets,
 * LUT strength for filters. Plain words, value shown, one row.
 */
export default function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  ariaLabel,
  disabled = false,
  suffix = "%",
  title,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  ariaLabel?: string;
  disabled?: boolean;
  suffix?: string;
  title?: string;
}) {
  return (
    <label className="flex items-center gap-1.5" title={title}>
      <span
        className={`w-14 shrink-0 truncate text-xs ${
          disabled ? "text-ink-disabled" : "text-ink-secondary"
        }`}
      >
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        title={`${label}: ${value}${suffix}`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-7 min-w-0 flex-1 accent-[#00D4FF] disabled:cursor-not-allowed"
      />
      <span className="w-10 shrink-0 text-right font-mono text-[11px] text-ink-secondary">
        {value}
        {suffix}
      </span>
    </label>
  );
}
