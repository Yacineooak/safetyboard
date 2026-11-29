import { canEditIncident, mayAttempt, type Actor } from './authorization.js';
import type { ActionStatus, IncidentStatus } from './domain.js';

/**
 * The incident lifecycle:
 *
 *   reported → investigating → corrective_action → closed → reopened → investigating
 *
 * Every other move is illegal. Closing needs every corrective action to be done or cancelled,
 * and only admins may reopen a closed incident.
 */
export const INCIDENT_TRANSITIONS: Readonly<Record<IncidentStatus, readonly IncidentStatus[]>> = {
  reported: ['investigating'],
  investigating: ['corrective_action'],
  corrective_action: ['closed'],
  closed: ['reopened'],
  reopened: ['investigating'],
};

/** Corrective actions that still block closing their incident. */
export const OPEN_ACTION_STATUSES: readonly ActionStatus[] = ['open', 'in_progress'];

/** What a transition decision needs to know about the incident. */
export interface TransitionSubject {
  readonly status: IncidentStatus;
  readonly reportedBy: string;
  /** Corrective actions that are neither done nor cancelled. */
  readonly openActions: number;
}

export type TransitionDenial =
  /** The lifecycle has no such move from the current status. */
  | 'not-in-workflow'
  /** The caller's roles do not allow this move on this incident. */
  | 'forbidden'
  /** Closing while corrective actions are still open. */
  | 'open-actions';

/**
 * Why `actor` may not move the incident to `to`, or `undefined` if they may.
 *
 * - Reopening (`closed → reopened`) needs `incident:reopen` (admins).
 * - Every other move needs `incident:edit`. A reporter holds it only for an incident they
 *   reported while it is still `reported`, so the only move open to them is starting the
 *   investigation of their own report.
 */
export function transitionDenial(
  actor: Actor,
  incident: TransitionSubject,
  to: IncidentStatus,
): TransitionDenial | undefined {
  if (!INCIDENT_TRANSITIONS[incident.status].includes(to)) return 'not-in-workflow';

  const permitted =
    to === 'reopened'
      ? mayAttempt(actor.roles, 'incident:reopen')
      : canEditIncident(actor, incident);
  if (!permitted) return 'forbidden';

  if (to === 'closed' && incident.openActions > 0) return 'open-actions';
  return undefined;
}

/** The statuses `actor` may move the incident to right now, in workflow order. */
export function allowedTransitions(actor: Actor, incident: TransitionSubject): IncidentStatus[] {
  return INCIDENT_TRANSITIONS[incident.status].filter(
    (to) => transitionDenial(actor, incident, to) === undefined,
  );
}

/**
 * Corrective-action statuses a manager may set directly. `done` is reached only through
 * completing the action, which records who completed it; `done` and `cancelled` are final.
 */
export const ACTION_TRANSITIONS: Readonly<Record<ActionStatus, readonly ActionStatus[]>> = {
  open: ['in_progress', 'done', 'cancelled'],
  in_progress: ['open', 'done', 'cancelled'],
  done: [],
  cancelled: [],
};

/** Whether a corrective action can move from `from` to `to`. */
export function canMoveAction(from: ActionStatus, to: ActionStatus): boolean {
  return ACTION_TRANSITIONS[from].includes(to);
}
