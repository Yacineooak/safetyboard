import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ActivityFeed } from '@/components/dashboard/activity-feed';
import { SeverityTrendChart, SitesChart } from '@/components/dashboard/charts';
import { KpiSummary, KpiSummarySkeleton } from '@/components/dashboard/kpi-summary';
import { Alert } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { ROLE_LABEL } from '@/lib/labels';
import { getCurrentUser } from '@/lib/server/current-user';
import { loadTrend } from '@/lib/server/trend';

export const metadata: Metadata = { title: 'Dashboard' };

async function Greeting() {
  const user = await getCurrentUser();
  const roles = user.roles.map((role) => ROLE_LABEL[role]).join(', ') || 'no role yet';
  return (
    <p className="mt-1 text-sm text-text-muted">
      Welcome back, {user.name}. You are signed in as {roles}.
    </p>
  );
}

function ChartCard({
  id,
  title,
  description,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      <p className="mb-3 text-sm text-text-muted">{description}</p>
      {children}
    </section>
  );
}

async function Charts() {
  let trend: Awaited<ReturnType<typeof loadTrend>>;
  try {
    trend = await loadTrend();
  } catch {
    return (
      <Alert tone="warning" title="The charts are unavailable right now">
        The dashboard could not reach the API. Reload the page in a moment.
      </Alert>
    );
  }
  return (
    <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
      <ChartCard
        id="trend-heading"
        title="Severity trend"
        description={`Incidents per week over the last 12 weeks (${String(trend.total)} in all), by when they occurred.`}
      >
        <SeverityTrendChart data={trend.weeks} />
      </ChartCard>
      <ChartCard id="sites-heading" title="Incidents by site" description="Over the same 12 weeks.">
        {trend.sites.length === 0 ? (
          <p className="text-sm text-text-muted">No incidents in the last 12 weeks.</p>
        ) : (
          <SitesChart data={trend.sites} />
        )}
      </ChartCard>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <Suspense fallback={<Skeleton className="mt-2 h-4 w-72" />}>
          <Greeting />
        </Suspense>
      </div>
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="figures-heading" className="flex flex-col gap-3">
          <h2 id="figures-heading" className="text-base font-semibold">
            Key figures
          </h2>
          <Suspense fallback={<KpiSummarySkeleton />}>
            <KpiSummary />
          </Suspense>
        </section>
        <ActivityFeed />
      </div>
      <Suspense fallback={<Skeleton className="h-80 w-full" />}>
        <Charts />
      </Suspense>
    </div>
  );
}
