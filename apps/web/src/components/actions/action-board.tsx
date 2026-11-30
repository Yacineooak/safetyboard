'use client';

import {
  type ActionStatus,
  type Actor,
  type ApiSchemas,
  canCompleteAction,
  mayAttempt,
} from '@safetyboard/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';

import { EmptyState } from '@/components/ui/empty-state';
import { ActionStatusBadge } from '@/components/ui/status-badges';
import { bffClient } from '@/lib/bff-client';
import { formatDate } from '@/lib/format';
import { ACTION_STATUS } from '@/lib/labels';
import { ApiProblem, problemMessage, unwrap } from '@/lib/problem';
import { toast } from '@/stores/toast-store';

import { boardQuery, type BoardView, type IncidentRef } from '@/lib/action-views';

import { ActionControls, moveAction } from './action-controls';

type Action = ApiSchemas['CorrectiveAction'];

const COLUMNS: readonly ActionStatus[] = ['open', 'in_progress', 'done', 'cancelled'];

/** Places an action in its new column right away; the server's answer replaces it later. */
export function withStatus(actions: readonly Action[], id: string, to: ActionStatus): Action[] {
  return actions.map((action) =>
    action.id === id
      ? {
          ...action,
          status: to,
          overdue: to === 'done' || to === 'cancelled' ? false : action.overdue,
        }
      : action,
  );
}

/**
 * Corrective actions by status. Moves show at once (optimistic, in the query cache) and roll
 * back with a toast if the API refuses; live events refetch the board.
 */
export function ActionBoard({
  view,
  initial,
  incidents,
  owners,
  actor,
}: {
  readonly view: BoardView;
  readonly initial: readonly Action[];
  readonly incidents: Readonly<Record<string, IncidentRef>>;
  readonly owners: Readonly<Record<string, string>>;
  readonly actor: Actor;
}) {
  const queryClient = useQueryClient();
  const key = ['actions', view] as const;
  const { data: actions } = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(await bffClient().GET('/api/v1/actions', { params: { query: boardQuery(view) } }))
        .items,
    initialData: [...initial],
  });

  const move = useMutation({
    mutationFn: ({ action, to }: { readonly action: Action; readonly to: ActionStatus }) =>
      moveAction(action.id, action.version, to),
    onMutate: async ({ action, to }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<Action[]>(key);
      queryClient.setQueryData<Action[]>(key, (current) =>
        withStatus(current ?? [], action.id, to),
      );
      return { before };
    },
    onError: (error, _variables, context) => {
      queryClient.setQueryData(key, context?.before);
      toast(
        'danger',
        'Could not move the action; the change was undone',
        error instanceof ApiProblem ? problemMessage(error.problem) : undefined,
      );
    },
    onSuccess: (_saved, { to }) => {
      toast('success', `Action ${ACTION_STATUS[to].label.toLowerCase()}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['actions'] }),
  });

  if (actions.length === 0) {
    return (
      <EmptyState
        title={view === 'overdue' ? 'Nothing is overdue' : 'No corrective actions here'}
        illustration={view === 'overdue' ? 'all-clear' : 'actions'}
      >
        {view === 'mine'
          ? 'Actions assigned to you appear here, with their due dates.'
          : 'Corrective actions are added on an incident, once it is being investigated.'}
      </EmptyState>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {COLUMNS.map((status) => {
        const column = actions.filter((action) => action.status === status);
        return (
          <section
            key={status}
            aria-labelledby={`column-${status}`}
            className="flex flex-col gap-3 rounded-lg border border-border bg-sunken/50 p-3"
          >
            <h2
              id={`column-${status}`}
              className="flex items-center justify-between px-1 text-sm font-semibold"
            >
              {ACTION_STATUS[status].label}
              <span
                className="rounded-full bg-surface px-2 text-xs text-text-muted"
                aria-label={`${String(column.length)} actions`}
              >
                {column.length}
              </span>
            </h2>
            <ul className="flex flex-col gap-2">
              <AnimatePresence initial={false}>
                {column.map((action) => {
                  const incident = incidents[action.incident_id];
                  return (
                    <motion.li
                      key={action.id}
                      layout
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.98 }}
                      className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 shadow-sm"
                    >
                      <p className="text-sm font-medium">{action.title}</p>
                      <Link
                        href={`/incidents/${action.incident_id}`}
                        className="text-xs text-accent-text hover:underline"
                      >
                        {incident === undefined
                          ? 'Open the incident'
                          : `${incident.reference} · ${incident.title}`}
                      </Link>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <ActionStatusBadge status={action.status} overdue={action.overdue} />
                        <span>
                          Due <time dateTime={action.due_date}>{formatDate(action.due_date)}</time>
                        </span>
                        <span>
                          {action.owner_id === null
                            ? 'Unassigned'
                            : (owners[action.owner_id] ?? 'Former member')}
                        </span>
                      </div>
                      <ActionControls
                        title={action.title}
                        status={action.status}
                        frozen={incident?.closed ?? false}
                        pending={move.isPending}
                        can={{
                          manage: mayAttempt(actor.roles, 'action:manage'),
                          complete: canCompleteAction(actor, { ownerId: action.owner_id }),
                        }}
                        onMove={(to) => {
                          move.mutate({ action, to });
                        }}
                      />
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </section>
        );
      })}
    </div>
  );
}
