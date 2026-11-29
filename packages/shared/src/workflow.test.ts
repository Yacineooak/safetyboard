import { describe, expect, it } from 'vitest';

import type { Actor } from './authorization.js';
import { ACTION_STATUSES, INCIDENT_STATUSES, ROLES, type IncidentStatus } from './domain.js';
import {
  ACTION_TRANSITIONS,
  allowedTransitions,
  canMoveAction,
  INCIDENT_TRANSITIONS,
  transitionDenial,
  type TransitionDenial,
} from './workflow.js';

const ME = 'b1d9c7a2-0f4e-4c1a-9a57-3f1f6f0e2d11';
const OTHER = 'c2e0d8b3-1a5f-4d2b-8b68-4a2a7a1f3e22';

// The specification's lifecycle, written out as edges independently of INCIDENT_TRANSITIONS.
const EDGES = new Set([
  'reported>investigating',
  'investigating>corrective_action',
  'corrective_action>closed',
  'closed>reopened',
  'reopened>investigating',
]);

/** The expected outcome, derived from the specification in plain terms. */
function expected(
  role: (typeof ROLES)[number],
  from: IncidentStatus,
  to: IncidentStatus,
  ownIncident: boolean,
  openActions: number,
): TransitionDenial | undefined {
  if (!EDGES.has(`${from}>${to}`)) return 'not-in-workflow';
  if (to === 'reopened') {
    if (role !== 'admin') return 'forbidden';
  } else if (role === 'viewer') {
    return 'forbidden';
  } else if (role === 'reporter' && !(ownIncident && from === 'reported')) {
    return 'forbidden';
  }
  if (to === 'closed' && openActions > 0) return 'open-actions';
  return undefined;
}

const cases = ROLES.flatMap((role) =>
  INCIDENT_STATUSES.flatMap((from) =>
    INCIDENT_STATUSES.flatMap((to) =>
      [true, false].flatMap((own) =>
        [0, 2].map((openActions) => ({
          role,
          from,
          to,
          own,
          openActions,
          outcome: expected(role, from, to, own, openActions) ?? 'allowed',
        })),
      ),
    ),
  ),
);

describe('incident workflow', () => {
  it('has exactly the specified edges', () => {
    const edges = Object.entries(INCIDENT_TRANSITIONS).flatMap(([from, targets]) =>
      targets.map((to) => `${from}>${to}`),
    );
    expect(new Set(edges)).toEqual(EDGES);
    expect(Object.keys(INCIDENT_TRANSITIONS).sort()).toEqual([...INCIDENT_STATUSES].sort());
  });

  it(`covers every role, status pair, ownership and open-action case (${String(cases.length)})`, () => {
    expect(cases).toHaveLength(ROLES.length * INCIDENT_STATUSES.length ** 2 * 2 * 2);
  });

  it.each(cases)(
    '$role: $from → $to (own: $own, open actions: $openActions) is $outcome',
    ({ role, from, to, own, openActions, outcome }) => {
      const actor: Actor = { userId: ME, roles: [role] };
      const incident = { status: from, reportedBy: own ? ME : OTHER, openActions };
      expect(transitionDenial(actor, incident, to) ?? 'allowed').toBe(outcome);
    },
  );

  it('lists only the moves the caller may make', () => {
    const subject = (status: IncidentStatus, openActions = 0) => ({
      status,
      reportedBy: ME,
      openActions,
    });
    const as = (role: (typeof ROLES)[number]): Actor => ({ userId: ME, roles: [role] });

    expect(allowedTransitions(as('reporter'), subject('reported'))).toEqual(['investigating']);
    expect(allowedTransitions(as('reporter'), subject('investigating'))).toEqual([]);
    expect(allowedTransitions(as('manager'), subject('corrective_action', 1))).toEqual([]);
    expect(allowedTransitions(as('manager'), subject('corrective_action'))).toEqual(['closed']);
    expect(allowedTransitions(as('manager'), subject('closed'))).toEqual([]);
    expect(allowedTransitions(as('admin'), subject('closed'))).toEqual(['reopened']);
    expect(allowedTransitions(as('viewer'), subject('reported'))).toEqual([]);
    expect(allowedTransitions({ userId: ME, roles: [] }, subject('reported'))).toEqual([]);
  });
});

describe('corrective action statuses', () => {
  const MOVES = new Set([
    'open>in_progress',
    'open>done',
    'open>cancelled',
    'in_progress>open',
    'in_progress>done',
    'in_progress>cancelled',
  ]);

  it.each(ACTION_STATUSES.flatMap((from) => ACTION_STATUSES.map((to) => ({ from, to }))))(
    '$from → $to',
    ({ from, to }) => {
      expect(canMoveAction(from, to)).toBe(MOVES.has(`${from}>${to}`));
    },
  );

  it('makes done and cancelled final', () => {
    expect(ACTION_TRANSITIONS.done).toEqual([]);
    expect(ACTION_TRANSITIONS.cancelled).toEqual([]);
  });
});
