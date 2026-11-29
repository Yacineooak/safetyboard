import { mayAttempt } from '@safetyboard/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { IncidentForm } from '@/components/incidents/incident-form';
import { Alert } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { getCurrentUser } from '@/lib/server/current-user';
import { getSites } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'Report an incident' };

async function ReportForm() {
  const [user, sites] = await Promise.all([getCurrentUser(), getSites()]);
  if (!mayAttempt(user.roles, 'incident:create')) {
    return (
      <Alert tone="warning" title="You cannot report incidents">
        Your role lets you read incidents only. Ask a manager to report it for you.
      </Alert>
    );
  }
  if (sites.length === 0) {
    return (
      <Alert tone="warning" title="No sites yet">
        An admin must add a site before incidents can be reported.
      </Alert>
    );
  }
  return <IncidentForm sites={sites.map(({ id, name }) => ({ id, name }))} />;
}

export default function NewIncidentPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
          <Link href="/incidents" className="hover:underline">
            Incidents
          </Link>{' '}
          / <span aria-current="page">Report</span>
        </nav>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Report an incident</h1>
        <p className="mt-1 text-sm text-text-muted">
          Near misses count too: every report helps prevent the next one.
        </p>
      </div>
      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ReportForm />
        </Suspense>
      </div>
    </div>
  );
}
