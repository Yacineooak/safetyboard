'use client';

import type { IncidentStatus } from '@safetyboard/shared';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { bffClient } from '@/lib/bff-client';
import { INCIDENT_STATUS, TRANSITION_LABEL } from '@/lib/labels';
import { unwrap } from '@/lib/problem';
import { useBffMutation } from '@/lib/use-bff-mutation';

/** Moves that end or undo work ask first. */
const CONFIRM: Partial<Record<IncidentStatus, string>> = {
  closed:
    'Closing records that the incident is resolved. Its corrective actions are frozen, and only an admin can reopen it.',
  reopened: 'Reopening sends the incident back for investigation.',
};

/**
 * The workflow moves the API says this user may make now (`allowed_transitions`): the rules
 * live in `@safetyboard/shared` and the API, never in the page.
 */
export function TransitionButtons({
  incidentId,
  version,
  allowed,
}: {
  readonly incidentId: string;
  readonly version: number;
  readonly allowed: readonly IncidentStatus[];
}) {
  const [confirming, setConfirming] = useState<IncidentStatus | undefined>();
  const move = useBffMutation(
    async (to: IncidentStatus) =>
      unwrap(
        await bffClient().POST('/api/v1/incidents/{id}/transitions', {
          params: { path: { id: incidentId } },
          body: { to, version },
        }),
      ),
    {
      success: (incident) => `Moved to ${INCIDENT_STATUS[incident.status].label}`,
      failure: 'Could not change the status',
      onSuccess: () => {
        setConfirming(undefined);
      },
      onError: () => {
        setConfirming(undefined);
      },
    },
  );

  if (allowed.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {allowed.map((to, index) => (
        <Button
          key={to}
          variant={index === 0 ? 'primary' : 'secondary'}
          disabled={move.isPending}
          onClick={() => {
            if (CONFIRM[to] === undefined) move.mutate(to);
            else setConfirming(to);
          }}
        >
          {TRANSITION_LABEL[to]}
        </Button>
      ))}
      {confirming === undefined ? null : (
        <ConfirmDialog
          open
          title={`${TRANSITION_LABEL[confirming]}?`}
          description={CONFIRM[confirming]}
          confirmLabel={TRANSITION_LABEL[confirming]}
          tone={confirming === 'closed' ? 'primary' : 'danger'}
          pending={move.isPending}
          onConfirm={() => {
            move.mutate(confirming);
          }}
          onCancel={() => {
            setConfirming(undefined);
          }}
        />
      )}
    </div>
  );
}
