import { cx } from '@/lib/cx';

/** Up to two initials from a display name ("Amara Okafor" → "AO"). */
export function initials(name: string): string {
  const words = name
    .split(/[\s@._-]+/)
    .map((word) => word.trim())
    .filter(Boolean);
  const letters = words.length === 1 ? [words[0]?.[0]] : [words[0]?.[0], words.at(-1)?.[0]];
  return letters.join('').toUpperCase() || '?';
}

/** Initials in a circle. Decorative: the name next to it is the accessible text. */
export function Avatar({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-full',
        'bg-accent-soft text-xs font-semibold text-accent-text',
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
