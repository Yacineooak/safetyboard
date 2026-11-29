import type { ActionStatus, IncidentStatus, Role, Severity } from '@safetyboard/shared';

import type { BadgeTone } from '@/components/ui/badge';

/** How each value reads in the UI. The tone never carries meaning on its own: the text does. */
export const SEVERITY: Record<Severity, { readonly label: string; readonly tone: BadgeTone }> = {
  low: { label: 'Low', tone: 'info' },
  medium: { label: 'Medium', tone: 'warning' },
  high: { label: 'High', tone: 'accent' },
  critical: { label: 'Critical', tone: 'danger' },
};

export const INCIDENT_STATUS: Record<
  IncidentStatus,
  { readonly label: string; readonly tone: BadgeTone }
> = {
  reported: { label: 'Reported', tone: 'info' },
  investigating: { label: 'Investigating', tone: 'warning' },
  corrective_action: { label: 'Corrective action', tone: 'accent' },
  closed: { label: 'Closed', tone: 'success' },
  reopened: { label: 'Reopened', tone: 'danger' },
};

/** The button that moves an incident to each status. */
export const TRANSITION_LABEL: Record<IncidentStatus, string> = {
  reported: 'Mark as reported',
  investigating: 'Start investigation',
  corrective_action: 'Move to corrective action',
  closed: 'Close incident',
  reopened: 'Reopen',
};

export const ACTION_STATUS: Record<
  ActionStatus,
  { readonly label: string; readonly tone: BadgeTone }
> = {
  open: { label: 'Open', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'info' },
  done: { label: 'Done', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  manager: 'Manager',
  reporter: 'Reporter',
  viewer: 'Viewer',
};
