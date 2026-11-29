import type { ActionStatus, IncidentStatus, Severity } from '@safetyboard/shared';

import { ACTION_STATUS, INCIDENT_STATUS, SEVERITY } from '@/lib/labels';

import { Badge } from './badge';

export function SeverityBadge({ severity }: { readonly severity: Severity }) {
  return <Badge tone={SEVERITY[severity].tone}>{SEVERITY[severity].label}</Badge>;
}

export function IncidentStatusBadge({ status }: { readonly status: IncidentStatus }) {
  return <Badge tone={INCIDENT_STATUS[status].tone}>{INCIDENT_STATUS[status].label}</Badge>;
}

export function ActionStatusBadge({
  status,
  overdue = false,
}: {
  readonly status: ActionStatus;
  readonly overdue?: boolean;
}) {
  return (
    <span className="inline-flex gap-1">
      <Badge tone={ACTION_STATUS[status].tone}>{ACTION_STATUS[status].label}</Badge>
      {overdue ? <Badge tone="danger">Overdue</Badge> : null}
    </span>
  );
}
