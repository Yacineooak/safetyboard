import type { ApiSchemas } from '@safetyboard/shared';

import type { ReactNode } from 'react';

import { Alert } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate } from '@/lib/format';
import { serverApi } from '@/lib/server/current-user';

import { CountUp } from './count-up';

type KpiDay = ApiSchemas['KpiDay'];

const decimal = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

/** "6.5 h" under two days, "3.2 d" from then on, "No closures" without any. */
export function formatDuration(hours: number | null): string {
  if (hours === null) return 'No closures';
  return hours < 48 ? `${decimal.format(hours)} h` : `${decimal.format(hours / 24)} d`;
}

function Stat({
  label,
  value,
  hint,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
      <dt className="text-sm font-medium text-text-muted">{label}</dt>
      <dd className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</dd>
      <dd className="mt-1 text-xs text-text-muted">{hint}</dd>
    </div>
  );
}

/** The latest day's figures, as aggregated by the worker (ADR-0008). */
export function KpiTiles({ day }: { readonly day: KpiDay }) {
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Open incidents"
          value={<CountUp value={day.open_incidents} />}
          hint="Not yet closed"
        />
        <Stat
          label="Overdue actions"
          value={<CountUp value={day.overdue_actions} />}
          hint="Open or in progress, past their due date"
        />
        <Stat
          label="Mean time to close"
          value={formatDuration(day.mean_hours_to_close)}
          hint="Incidents closed in the last 30 days"
        />
      </dl>
      <p className="text-xs text-text-muted">
        As aggregated on <time dateTime={day.day}>{formatDate(day.day)}</time>; the worker refreshes
        these figures every night and when it starts.
      </p>
    </div>
  );
}

/**
 * Fetched by the Server Component straight from the API with the session's token: no token
 * and no API call reach the browser.
 */
export async function KpiSummary() {
  const api = await serverApi();
  let days: readonly KpiDay[] | undefined;
  try {
    const { data } = await api.GET('/api/v1/kpis');
    days = data?.items;
  } catch {
    days = undefined;
  }
  if (days === undefined) {
    return (
      <Alert tone="warning" title="The figures are unavailable right now">
        The dashboard could not reach the API. Reload the page in a moment.
      </Alert>
    );
  }
  const latest = days.at(-1);
  if (latest === undefined) {
    return (
      <Alert title="No figures yet">
        The worker aggregates them every night, and when it starts. Check back shortly.
      </Alert>
    );
  }
  return <KpiTiles day={latest} />;
}

export function KpiSummarySkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-3" aria-busy="true" aria-label="Loading the figures">
      {[0, 1, 2].map((index) => (
        <div key={index} className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-3 h-8 w-16" />
          <Skeleton className="mt-2 h-3 w-36" />
        </div>
      ))}
    </div>
  );
}
