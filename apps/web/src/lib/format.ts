/**
 * Display formatting. Dates render in the viewer's locale on the client and in a fixed locale
 * and time zone (UTC, en-GB) on the server, so server HTML is deterministic; components that
 * show local times are client components.
 */
const DATE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const DATE_TIME = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

/** "29 Nov 2026" for a `YYYY-MM-DD` date or an ISO timestamp. */
export function formatDate(value: string): string {
  return DATE.format(new Date(value.length === 10 ? `${value}T00:00:00Z` : value));
}

/** "29 Nov 2026, 14:05 UTC". */
export function formatDateTime(value: string): string {
  return `${DATE_TIME.format(new Date(value))} UTC`;
}

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3_600_000],
  ['month', 30 * 24 * 3_600_000],
  ['week', 7 * 24 * 3_600_000],
  ['day', 24 * 3_600_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "3 hours ago", "in 2 days", "now". */
export function formatRelative(value: string, now: number): string {
  const delta = new Date(value).getTime() - now;
  for (const [unit, size] of UNITS) {
    if (Math.abs(delta) >= size) return RELATIVE.format(Math.round(delta / size), unit);
  }
  return 'just now';
}

/** "2.4 MB", "820 KB", "12 B". */
export function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${String(bytes)} B`;
  if (bytes < 1_024 * 1_024) return `${(bytes / 1_024).toFixed(0)} KB`;
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
}

/** Today as `YYYY-MM-DD` in UTC, the API's calendar for due dates. */
export function utcToday(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * A `datetime-local` input value ("2026-11-29T14:05") read in the browser's time zone, as the
 * ISO timestamp with an offset the API requires.
 */
export function localDateTimeToIso(value: string): string | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** The current time as a `datetime-local` value in the browser's time zone. */
export function nowForDateTimeInput(now: Date): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}
