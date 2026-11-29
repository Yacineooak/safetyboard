import { INCIDENT_STATUSES, type IncidentStatus } from '@safetyboard/shared';

import { ACTION_STATUS, INCIDENT_STATUS } from './labels';

/** What the timeline shows for a field change, by API field name. */
const FIELD_LABEL: Readonly<Record<string, string>> = {
  title: 'title',
  description: 'description',
  severity: 'severity',
  site_id: 'site',
  occurred_at: 'time of occurrence',
  assigned_to: 'assignee',
  owner_id: 'owner',
  due_date: 'due date',
  status: 'status',
};

export interface TimelineEntryInput {
  readonly action: string;
  readonly changes: Readonly<Record<string, unknown>>;
}

function changeOf(changes: Readonly<Record<string, unknown>>, field: string): unknown {
  const change = changes[field];
  return typeof change === 'object' && change !== null && 'to' in change ? change.to : undefined;
}

function fieldsChanged(changes: Readonly<Record<string, unknown>>): string {
  const names = Object.keys(changes).map(
    (field) => FIELD_LABEL[field] ?? field.replaceAll('_', ' '),
  );
  if (names.length === 0) return 'made no visible change';
  const last = names.pop();
  return `changed the ${names.length === 0 ? '' : `${names.join(', ')} and `}${last ?? ''}`;
}

function created(changes: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const snapshot = changes.created;
  if (typeof snapshot !== 'object' || snapshot === null) return undefined;
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

const isIncidentStatus = (value: unknown): value is IncidentStatus =>
  typeof value === 'string' && (INCIDENT_STATUSES as readonly string[]).includes(value);

/**
 * One timeline entry as a sentence after the actor's name: "moved it to Investigating",
 * "added a corrective action: Re-strap the rack". Values come from the audit trail, and are
 * rendered as text (never markup).
 */
export function describeEntry(entry: TimelineEntryInput): string {
  const { action, changes } = entry;
  switch (action) {
    case 'incident.created':
      return 'reported the incident';
    case 'incident.transitioned': {
      const to = changeOf(changes, 'status');
      return isIncidentStatus(to) ? `moved it to ${INCIDENT_STATUS[to].label}` : 'moved it';
    }
    case 'incident.updated':
      return fieldsChanged(changes);
    case 'action.created': {
      const title = created(changes, 'title');
      return title === undefined
        ? 'added a corrective action'
        : `added a corrective action: ${title}`;
    }
    case 'action.completed':
      return 'completed a corrective action';
    case 'action.updated': {
      const to = changeOf(changes, 'status');
      if (Object.keys(changes).length === 1 && typeof to === 'string' && to in ACTION_STATUS) {
        return `set a corrective action to ${ACTION_STATUS[to as keyof typeof ACTION_STATUS].label}`;
      }
      return `updated a corrective action (${fieldsChanged(changes).replace(/^changed the /, '')})`;
    }
    case 'attachment.created': {
      const name = created(changes, 'filename');
      return name === undefined ? 'attached a file' : `attached ${name}`;
    }
    default:
      return action.replaceAll(/[._]/g, ' ');
  }
}
