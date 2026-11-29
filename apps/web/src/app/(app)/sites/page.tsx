import { mayAttempt } from '@safetyboard/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SiteManager } from '@/components/sites/site-manager';
import { Skeleton } from '@/components/ui/skeleton';
import { getCurrentUser } from '@/lib/server/current-user';
import { getSites } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'Sites' };

async function Sites() {
  const [user, sites] = await Promise.all([getCurrentUser(), getSites()]);
  return <SiteManager sites={sites} canManage={mayAttempt(user.roles, 'site:manage')} />;
}

export default function SitesPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sites</h1>
        <p className="mt-1 text-sm text-text-muted">
          Where your teams work. Incidents are reported against a site.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <Sites />
      </Suspense>
    </div>
  );
}
