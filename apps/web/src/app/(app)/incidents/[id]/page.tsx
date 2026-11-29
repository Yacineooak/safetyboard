import { canCompleteAction, canEditIncident, mayAttempt } from '@safetyboard/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from '@/lib/zod';

import { AddActionButton } from '@/components/actions/add-action-button';
import { IncidentActions } from '@/components/actions/incident-actions';
import { AttachmentsPanel } from '@/components/incidents/attachments-panel';
import { EditIncidentButton } from '@/components/incidents/edit-incident-button';
import { IncidentTimeline } from '@/components/incidents/incident-timeline';
import { TransitionButtons } from '@/components/incidents/transition-buttons';
import { Skeleton } from '@/components/ui/skeleton';
import { IncidentStatusBadge, SeverityBadge } from '@/components/ui/status-badges';
import { formatDateTime } from '@/lib/format';
import { unwrap } from '@/lib/problem';
import { serverApi } from '@/lib/server/current-user';
import { getActor, getMembers, getSites, nameOf } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'Incident' };

function Detail({ term, children }: { readonly term: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium tracking-wide text-text-muted uppercase">{term}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

async function Incident({ params }: { readonly params: PageProps<'/incidents/[id]'>['params'] }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const api = await serverApi();
  const found = await api.GET('/api/v1/incidents/{id}', { params: { path: { id } } });
  if (found.response.status === 404) notFound();
  const incident = unwrap(found);

  const [timeline, actions, attachments, actor, members, sites] = await Promise.all([
    api.GET('/api/v1/incidents/{id}/timeline', { params: { path: { id } } }).then(unwrap),
    api
      .GET('/api/v1/incidents/{incidentId}/actions', { params: { path: { incidentId: id } } })
      .then(unwrap),
    api
      .GET('/api/v1/incidents/{incidentId}/attachments', { params: { path: { incidentId: id } } })
      .then(unwrap),
    getActor(),
    getMembers(),
    getSites(),
  ]);

  const frozen = incident.status === 'closed';
  const canEdit =
    !frozen &&
    canEditIncident(actor, { reportedBy: incident.reported_by, status: incident.status });
  const canManageActions = !frozen && mayAttempt(actor.roles, 'action:manage');
  const memberOptions = [...members.values()].map((member) => ({
    id: member.id,
    name: member.display_name,
  }));
  const siteOptions = sites.map((site) => ({ id: site.id, name: site.name }));
  const siteName = sites.find((site) => site.id === incident.site_id)?.name ?? 'Unknown site';

  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
          <Link href="/incidents" className="hover:underline">
            Incidents
          </Link>{' '}
          / <span aria-current="page">{incident.reference}</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-sm text-text-muted">{incident.reference}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">
              {incident.title}
            </h1>
            <div className="mt-2 flex flex-wrap gap-2">
              <IncidentStatusBadge status={incident.status} />
              <SeverityBadge severity={incident.severity} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit ? (
              <EditIncidentButton incident={incident} sites={siteOptions} members={memberOptions} />
            ) : null}
            <TransitionButtons
              incidentId={incident.id}
              version={incident.version}
              allowed={incident.allowed_transitions}
            />
          </div>
        </div>
        {incident.status === 'corrective_action' && incident.open_actions > 0 ? (
          <p className="text-sm text-text-muted">
            {incident.open_actions} corrective action{incident.open_actions === 1 ? '' : 's'} still
            open: the incident can be closed once{' '}
            {incident.open_actions === 1 ? 'it is' : 'they are'} done or cancelled.
          </p>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section
            aria-labelledby="description-heading"
            className="rounded-lg border border-border bg-surface p-5 shadow-sm"
          >
            <h2 id="description-heading" className="mb-2 text-base font-semibold">
              Description
            </h2>
            <p className="text-sm whitespace-pre-wrap">{incident.description}</p>
          </section>
          <IncidentActions
            frozen={frozen}
            rows={actions.items.map((action) => ({
              action,
              ownerName: nameOf(members, action.owner_id),
              can: {
                manage: mayAttempt(actor.roles, 'action:manage'),
                complete: canCompleteAction(actor, { ownerId: action.owner_id }),
              },
            }))}
            addButton={
              canManageActions ? (
                <AddActionButton incidentId={incident.id} members={memberOptions} />
              ) : undefined
            }
          />
          <AttachmentsPanel
            incidentId={incident.id}
            attachments={attachments.items}
            uploaderName={Object.fromEntries(
              memberOptions.map((member) => [member.id, member.name]),
            )}
            canUpload={canEdit}
          />
          <IncidentTimeline entries={timeline.items} />
        </div>
        <aside
          aria-label="Details"
          className="h-fit rounded-lg border border-border bg-surface p-5 shadow-sm"
        >
          <dl className="flex flex-col gap-4">
            <Detail term="Site">{siteName}</Detail>
            <Detail term="Occurred">
              <time dateTime={incident.occurred_at}>{formatDateTime(incident.occurred_at)}</time>
            </Detail>
            <Detail term="Reported by">{nameOf(members, incident.reported_by)}</Detail>
            <Detail term="Assigned to">{nameOf(members, incident.assigned_to)}</Detail>
            <Detail term="Reported">
              <time dateTime={incident.created_at}>{formatDateTime(incident.created_at)}</time>
            </Detail>
            <Detail term="Last updated">
              <time dateTime={incident.updated_at}>{formatDateTime(incident.updated_at)}</time>
            </Detail>
            {incident.closed_at === null ? null : (
              <Detail term="Closed">
                <time dateTime={incident.closed_at}>{formatDateTime(incident.closed_at)}</time>
              </Detail>
            )}
          </dl>
        </aside>
      </div>
    </article>
  );
}

function IncidentSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the incident" className="flex flex-col gap-6">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="flex flex-col gap-6">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    </div>
  );
}

export default function IncidentPage({ params }: PageProps<'/incidents/[id]'>) {
  return (
    <Suspense fallback={<IncidentSkeleton />}>
      <Incident params={params} />
    </Suspense>
  );
}
