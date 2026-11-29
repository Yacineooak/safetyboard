import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ROLE_LABELS } from '@/components/app-shell/user-menu';
import { KpiSummary, KpiSummarySkeleton } from '@/components/dashboard/kpi-summary';
import { Skeleton } from '@/components/ui/skeleton';
import { getCurrentUser } from '@/lib/server/current-user';

export const metadata: Metadata = { title: 'Dashboard' };

async function Greeting() {
  const user = await getCurrentUser();
  const roles = user.roles.map((role) => ROLE_LABELS[role]).join(', ') || 'no role yet';
  return (
    <p className="mt-1 text-sm text-text-muted">
      Welcome back, {user.name}. You are signed in as {roles}.
    </p>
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
      <section aria-labelledby="figures-heading" className="flex flex-col gap-3">
        <h2 id="figures-heading" className="text-base font-semibold">
          Today&apos;s figures
        </h2>
        <Suspense fallback={<KpiSummarySkeleton />}>
          <KpiSummary />
        </Suspense>
      </section>
    </div>
  );
}
