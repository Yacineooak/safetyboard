'use client';

import type { ActionStatus, ApiSchemas } from '@safetyboard/shared';
import { type ReactNode, useState } from 'react';

import { EmptyState } from '@/components/ui/empty-state';
import { ActionStatusBadge } from '@/components/ui/status-badges';
import { formatDate } from '@/lib/format';
import { ACTION_STATUS } from '@/lib/labels';
import { useBffMutation } from '@/lib/use-bff-mutation';

import { ActionControls, type ActionPermissions, moveAction } from './action-controls';

type Action = ApiSchemas['CorrectiveAction'];

export interface ActionRow {
  readonly action: Action;
  readonly ownerName: string;
  readonly can: ActionPermissions;
}

/**
 * An incident's corrective actions. Status changes show at once (optimistic) and roll back,
 * with a toast, if the API refuses them; the server's answer then replaces the guess.
 */
export function IncidentActions({
  rows,
  frozen,
  addButton,
}: {
  readonly rows: readonly ActionRow[];
  readonly frozen: boolean;
  readonly addButton?: ReactNode;
}) {
  const [shown, setShown] = useState(rows);
  // New rows from the server (after a refresh) replace any optimistic guess.
  const [source, setSource] = useState(rows);
  if (rows !== source) {
    setSource(rows);
    setShown(rows);
  }

  const move = useBffMutation(
    ({
      action,
      to,
    }: {
      readonly action: Action;
      readonly to: ActionStatus;
      readonly before: readonly ActionRow[];
    }) => moveAction(action.id, action.version, to),
    {
      success: (_saved, { to }) => `Action ${ACTION_STATUS[to].label.toLowerCase()}`,
      failure: 'Could not update the action; the change was undone',
      onError: (_error, { before }) => {
        setShown(before);
      },
    },
  );

  return (
    <section
      aria-labelledby="actions-heading"
      className="rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="actions-heading" className="text-base font-semibold">
          Corrective actions
        </h2>
        {addButton}
      </header>
      {shown.length === 0 ? (
        <EmptyState title="No corrective actions yet" illustration="actions">
          {frozen
            ? 'This incident was closed without corrective actions.'
            : 'Corrective actions record what must change, who owns it and by when.'}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map(({ action, ownerName, can }) => (
            <li
              key={action.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0">
                <p className="font-medium">{action.title}</p>
                {action.description === null ? null : (
                  <p className="mt-0.5 text-sm text-text-muted">{action.description}</p>
                )}
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                  <ActionStatusBadge status={action.status} overdue={action.overdue} />
                  <span>Owner: {ownerName}</span>
                  <span>
                    Due <time dateTime={action.due_date}>{formatDate(action.due_date)}</time>
                  </span>
                </p>
              </div>
              <ActionControls
                title={action.title}
                status={action.status}
                can={can}
                frozen={frozen}
                pending={move.isPending}
                onMove={(to) => {
                  const before = shown;
                  setShown(
                    shown.map((row) =>
                      row.action.id === action.id
                        ? {
                            ...row,
                            action: {
                              ...row.action,
                              status: to,
                              overdue:
                                to === 'done' || to === 'cancelled' ? false : row.action.overdue,
                            },
                          }
                        : row,
                    ),
                  );
                  move.mutate({ action, to, before });
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
