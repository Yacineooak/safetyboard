import { cx } from '@/lib/cx';

/** A determinate progress bar, announced with its label and value. */
export function ProgressBar({
  value,
  label,
  className,
}: {
  readonly value: number;
  readonly label: string;
  readonly className?: string;
}) {
  const clamped = Math.min(Math.max(Math.round(value), 0), 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className={cx('h-2 w-full overflow-hidden rounded-full bg-sunken', className)}
    >
      <div
        className="h-full rounded-full bg-accent transition-[width] duration-[var(--sb-duration-base)] ease-out"
        style={{ width: `${String(clamped)}%` }}
      />
    </div>
  );
}

/** An indeterminate spinner for a button or a small region; the label is for screen readers. */
export function Spinner({
  label,
  className,
}: {
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <span role="status" className={cx('inline-flex items-center', className)}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 animate-spin">
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="3"
        />
        <path
          d="M21 12a9 9 0 0 0-9-9"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
