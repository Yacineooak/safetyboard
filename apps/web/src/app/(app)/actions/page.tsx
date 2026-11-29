import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { ActionBoard } from '@/components/actions/action-board';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BOARD_LIMIT,
  BOARD_VIEWS,
  type BoardView,
  boardQuery,
  boardView,
  type IncidentRef,
} from '@/lib/action-views';
import { cx } from '@/lib/cx';
import { unwrap } from '@/lib/problem';
import { serverApi } from '@/lib/server/current-user';
import { getActor, getMembers } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'Corrective actions' };

const VIEW_LABELS: Record<BoardView, string> = { mine: 'Mine', overdue: 'Overdue', all: 'All' };

/** The board names incidents from one page of the most recently updated ones. */
const INCIDENT_LOOKUP_LIMIT = 100;

async function Tabs({
  searchParams,
}: {
  readonly searchParams: PageProps<'/actions'>['searchParams'];
}) {
  const view = boardView((await searchParams).view);
  return (
    <nav aria-label="Action views">
      <ul className="inline-flex rounded-md border border-border-strong bg-surface p-0.5">
        {BOARD_VIEWS.map((option) => (
          <li key={option}>
            <Link
              href={option === 'mine' ? '/actions' : `/actions?view=${option}`}
              aria-current={option === view ? 'page' : undefined}
              className={cx(
                'inline-flex rounded-sm px-3 py-1.5 text-sm font-medium',
                option === view ? 'bg-accent text-on-accent' : 'text-text-muted hover:bg-sunken',
              )}
            >
              {VIEW_LABELS[option]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

async function Board({
  searchParams,
}: {
  readonly searchParams: PageProps<'/actions'>['searchParams'];
}) {
  const view = boardView((await searchParams).view);
  const api = await serverApi();
  const [page, actor, members] = await Promise.all([
    api.GET('/api/v1/actions', { params: { query: boardQuery(view) } }).then(unwrap),
    getActor(),
    getMembers(),
  ]);
  // One list call names the incidents (the most recently updated ones), rather than one
  // lookup per incident: every API call counts against the user's rate limit.
  const recent = await api
    .GET('/api/v1/incidents', {
      params: { query: { limit: INCIDENT_LOOKUP_LIMIT, sort: '-updated_at' } },
    })
    .then(unwrap);
  const named = new Set(page.items.map((action) => action.incident_id));
  const incidents: Record<string, IncidentRef> = {};
  for (const incident of recent.items) {
    if (named.has(incident.id)) {
      incidents[incident.id] = {
        reference: incident.reference,
        title: incident.title,
        closed: incident.status === 'closed',
      };
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <ActionBoard
        key={view}
        view={view}
        initial={page.items}
        incidents={incidents}
        owners={Object.fromEntries(
          [...members.values()].map((member) => [member.id, member.display_name]),
        )}
        actor={actor}
      />
      {page.next_cursor === null ? null : (
        <p className="text-sm text-text-muted">
          Showing the first {BOARD_LIMIT} actions by due date. Narrow the view to see the rest.
        </p>
      )}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading the actions"
      className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
    >
      {[0, 1, 2, 3].map((column) => (
        <Skeleton key={column} className="h-64 w-full" />
      ))}
    </div>
  );
}

export default function ActionsPage({ searchParams }: PageProps<'/actions'>) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Corrective actions</h1>
          <p className="mt-1 text-sm text-text-muted">What must change, who owns it and by when.</p>
        </div>
        <Suspense fallback={<Skeleton className="h-9 w-48" />}>
          <Tabs searchParams={searchParams} />
        </Suspense>
      </div>
      <Suspense fallback={<BoardSkeleton />}>
        <Board searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
