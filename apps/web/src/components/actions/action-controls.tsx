'use client';

import { type ActionStatus, canMoveAction } from '@safetyboard/shared';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { bffClient } from '@/lib/bff-client';
import { unwrap } from '@/lib/problem';

export interface ActionPermissions {
  /** Manager or admin: start, reopen, cancel (`action:manage`). */
  readonly manage: boolean;
  /** May mark this action done (`canCompleteAction`: managers, admins, its owner). */
  readonly complete: boolean;
}

/** Sends a corrective action to `to`: done through the complete endpoint, the rest by PATCH. */
export async function moveAction(id: string, version: number, to: ActionStatus) {
  if (to === 'done') {
    return unwrap(
      await bffClient().POST('/api/v1/actions/{id}/complete', {
        params: { path: { id } },
        body: { version },
      }),
    );
  }
  return unwrap(
    await bffClient().PATCH('/api/v1/actions/{id}', {
      params: { path: { id } },
      body: { version, status: to },
    }),
  );
}

/** The moves offered for an action: the shared workflow's, limited by the user's rights. */
export function availableMoves(
  status: ActionStatus,
  can: ActionPermissions,
  frozen: boolean,
): ActionStatus[] {
  if (frozen) return [];
  const moves: ActionStatus[] = [];
  if (can.manage && canMoveAction(status, 'in_progress')) moves.push('in_progress');
  if (can.manage && status === 'in_progress') moves.push('open');
  if (can.complete && canMoveAction(status, 'done')) moves.push('done');
  if (can.manage && canMoveAction(status, 'cancelled')) moves.push('cancelled');
  return moves;
}

const MOVE_LABEL: Record<ActionStatus, string> = {
  in_progress: 'Start',
  open: 'Back to open',
  done: 'Mark done',
  cancelled: 'Cancel action',
};

/** The buttons for one action; cancelling asks first. */
export function ActionControls({
  title,
  status,
  can,
  frozen,
  pending,
  onMove,
}: {
  readonly title: string;
  readonly status: ActionStatus;
  readonly can: ActionPermissions;
  readonly frozen: boolean;
  readonly pending: boolean;
  readonly onMove: (to: ActionStatus) => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const moves = availableMoves(status, can, frozen);
  if (moves.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {moves.map((to) => (
        <Button
          key={to}
          size="sm"
          variant={to === 'done' ? 'primary' : to === 'cancelled' ? 'ghost' : 'secondary'}
          disabled={pending}
          aria-label={`${MOVE_LABEL[to]}: ${title}`}
          onClick={() => {
            if (to === 'cancelled') setConfirmCancel(true);
            else onMove(to);
          }}
        >
          {MOVE_LABEL[to]}
        </Button>
      ))}
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this corrective action?"
        description={`"${title}" will no longer count as open. This cannot be undone.`}
        confirmLabel="Cancel action"
        onConfirm={() => {
          setConfirmCancel(false);
          onMove('cancelled');
        }}
        onCancel={() => {
          setConfirmCancel(false);
        }}
      />
    </div>
  );
}
