import { mayAttempt } from '@safetyboard/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { ExportButton } from '@/components/incidents/export-button';
import { IncidentFilterBar } from '@/components/incidents/incident-filter-bar';
import { IncidentTable } from '@/components/incidents/incident-table';
import { ButtonLink } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import {
  incidentsHref,
  isFiltered,
  parseIncidentFilters,
  toExportBody,
  toIncidentQuery,
} from '@/lib/incident-filters';
import { unwrap } from '@/lib/problem';
import { getCurrentUser, serverApi } from '@/lib/server/current-user';
import { getMembers, getSites, nameOf } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'Incidents' };

type Params = PageProps<'/incidents'>['searchParams'];

async function Toolbar({ searchParams }: { readonly searchParams: Params }) {
  const [user, filters] = await Promise.all([
    getCurrentUser(),
    searchParams.then(parseIncidentFilters),
  ]);
  return (
    <div className="flex gap-2">
      {mayAttempt(user.roles, 'export:csv') ? (
        <ExportButton filters={toExportBody(filters)} />
      ) : null}
      {mayAttempt(user.roles, 'incident:create') ? (
        <ButtonLink href="/incidents/new">Report an incident</ButtonLink>
      ) : null}
    </div>
  );
}

async function Filters() {
  const sites = await getSites();
  return <IncidentFilterBar sites={sites.map(({ id, name }) => ({ id, name }))} />;
}

async function Results({ searchParams }: { readonly searchParams: Params }) {
  const filters = parseIncidentFilters(await searchParams);
  const api = await serverApi();
  const [page, sites, members] = await Promise.all([
    api.GET('/api/v1/incidents', { params: { query: toIncidentQuery(filters) } }).then(unwrap),
    getSites(),
    getMembers(),
  ]);
  const siteNames = new Map(sites.map((site) => [site.id, site.name]));

  if (page.items.length === 0) {
    return isFiltered(filters) ? (
      <EmptyState
        title="No incidents match this view"
        illustration="search"
        action={
          <ButtonLink href="/incidents" variant="secondary">
            Clear the filters
          </ButtonLink>
        }
      >
        Try another status or severity, or search for part of a title or a reference.
      </EmptyState>
    ) : (
      <EmptyState
        title="No incidents reported yet"
        illustration="incidents"
        action={<ButtonLink href="/incidents/new">Report an incident</ButtonLink>}
      >
        When someone reports a near miss, an injury or a hazard, it appears here.
      </EmptyState>
    );
  }

  const { cursor: _cursor, ...firstPage } = filters;
  return (
    <div className="flex flex-col gap-3">
      <IncidentTable
        incidents={page.items}
        siteName={(id) => siteNames.get(id) ?? 'Unknown site'}
        memberName={(id) => nameOf(members, id)}
        caption={`Incidents, ${String(page.items.length)} shown`}
      />
      <nav aria-label="Pages" className="flex items-center justify-between text-sm">
        {filters.cursor === undefined ? (
          <span />
        ) : (
          <Link
            href={incidentsHref(firstPage)}
            className="font-medium text-accent-text hover:underline"
          >
            ← First page
          </Link>
        )}
        {page.next_cursor === null ? null : (
          <Link
            href={incidentsHref({ ...firstPage, cursor: page.next_cursor })}
            className="font-medium text-accent-text hover:underline"
          >
            Next page →
          </Link>
        )}
      </nav>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading incidents"
      className="rounded-lg border border-border bg-surface p-4"
    >
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton key={row} className="my-3 h-6 w-full" />
      ))}
    </div>
  );
}

export default function IncidentsPage({ searchParams }: PageProps<'/incidents'>) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Incidents</h1>
          <p className="mt-1 text-sm text-text-muted">
            Every incident reported in your organization.
          </p>
        </div>
        <Suspense fallback={<Skeleton className="h-10 w-48" />}>
          <Toolbar searchParams={searchParams} />
        </Suspense>
      </div>
      <Suspense fallback={<Skeleton className="h-24 w-full" />}>
        <Filters />
      </Suspense>
      <Suspense fallback={<TableSkeleton />}>
        <Results searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
