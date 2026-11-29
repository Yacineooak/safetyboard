import { describe, expect, it } from 'vitest';

import {
  CAPABILITIES,
  ROLE_MATRIX,
  canCompleteAction,
  canEditIncident,
  capabilitiesOf,
  mayAttempt,
  type Actor,
  type Capability,
  type Grant,
} from './authorization.js';
import { INCIDENT_STATUSES, ROLES, type Role } from './domain.js';

// The role matrix of the specification, written out independently of ROLE_MATRIX so that an
// accidental edit to the table fails here. ✔ granted, ✘ denied, otherwise the condition.
const SPEC: Record<Capability, Record<Role, '✔' | '✘' | Exclude<Grant, boolean>>> = {
  read: { admin: '✔', manager: '✔', reporter: '✔', viewer: '✔' },
  'incident:create': { admin: '✔', manager: '✔', reporter: '✔', viewer: '✘' },
  'incident:edit': {
    admin: '✔',
    manager: '✔',
    reporter: 'own-incident-while-reported',
    viewer: '✘',
  },
  'action:manage': { admin: '✔', manager: '✔', reporter: '✘', viewer: '✘' },
  'action:complete': { admin: '✔', manager: '✔', reporter: 'own-action', viewer: '✘' },
  'incident:reopen': { admin: '✔', manager: '✘', reporter: '✘', viewer: '✘' },
  'user:manage': { admin: '✔', manager: '✘', reporter: '✘', viewer: '✘' },
  'site:manage': { admin: '✔', manager: '✘', reporter: '✘', viewer: '✘' },
  'export:csv': { admin: '✔', manager: '✔', reporter: '✘', viewer: '✘' },
};

const cells = CAPABILITIES.flatMap((capability) =>
  ROLES.map((role) => ({ capability, role, expected: SPEC[capability][role] })),
);

describe('ROLE_MATRIX', () => {
  it('has a row for every capability and a cell for every role', () => {
    expect(Object.keys(ROLE_MATRIX).sort()).toEqual([...CAPABILITIES].sort());
    for (const row of Object.values(ROLE_MATRIX)) {
      expect(Object.keys(row).sort()).toEqual([...ROLES].sort());
    }
  });

  it.each(cells)('$capability for $role is $expected', ({ capability, role, expected }) => {
    const grant: Grant = ROLE_MATRIX[capability][role];
    const asSpec = grant === true ? '✔' : grant === false ? '✘' : grant;
    expect(asSpec).toBe(expected);
    expect(mayAttempt([role], capability)).toBe(expected !== '✘');
  });
});

describe('mayAttempt', () => {
  it('denies everything to a caller without an application role', () => {
    for (const capability of CAPABILITIES) {
      expect(mayAttempt([], capability)).toBe(false);
    }
  });

  it('grants the union of several roles', () => {
    expect(mayAttempt(['viewer', 'manager'], 'export:csv')).toBe(true);
    expect(mayAttempt(['viewer', 'reporter'], 'action:manage')).toBe(false);
  });
});

describe('capabilitiesOf', () => {
  it('lists what each role may attempt, in matrix order', () => {
    expect(capabilitiesOf(['viewer'])).toEqual(['read']);
    expect(capabilitiesOf(['reporter'])).toEqual([
      'read',
      'incident:create',
      'incident:edit',
      'action:complete',
    ]);
    expect(capabilitiesOf(['manager'])).toEqual([
      'read',
      'incident:create',
      'incident:edit',
      'action:manage',
      'action:complete',
      'export:csv',
    ]);
    expect(capabilitiesOf(['admin'])).toEqual([...CAPABILITIES]);
  });
});

const me = 'b1d9c7a2-0f4e-4c1a-9a57-3f1f6f0e2d11';
const someoneElse = 'c2e0d8b3-1a5f-4d2b-8b68-4a2a7a1f3e22';
const actor = (role: Role): Actor => ({ userId: me, roles: [role] });

describe('canEditIncident', () => {
  it.each(['admin', 'manager'] as const)('lets a %s edit any incident in any status', (role) => {
    for (const status of INCIDENT_STATUSES) {
      expect(canEditIncident(actor(role), { reportedBy: someoneElse, status })).toBe(true);
    }
  });

  it('lets a reporter edit their own incident only while it is reported', () => {
    for (const status of INCIDENT_STATUSES) {
      expect(canEditIncident(actor('reporter'), { reportedBy: me, status })).toBe(
        status === 'reported',
      );
    }
  });

  it("never lets a reporter edit someone else's incident", () => {
    for (const status of INCIDENT_STATUSES) {
      expect(canEditIncident(actor('reporter'), { reportedBy: someoneElse, status })).toBe(false);
    }
  });

  it('never lets a viewer edit, not even an incident recorded under their id', () => {
    expect(canEditIncident(actor('viewer'), { reportedBy: me, status: 'reported' })).toBe(false);
  });
});

describe('canCompleteAction', () => {
  it.each(['admin', 'manager'] as const)('lets a %s complete any action', (role) => {
    expect(canCompleteAction(actor(role), { ownerId: someoneElse })).toBe(true);
    expect(canCompleteAction(actor(role), { ownerId: null })).toBe(true);
  });

  it('lets a reporter complete only the actions they own', () => {
    expect(canCompleteAction(actor('reporter'), { ownerId: me })).toBe(true);
    expect(canCompleteAction(actor('reporter'), { ownerId: someoneElse })).toBe(false);
    expect(canCompleteAction(actor('reporter'), { ownerId: null })).toBe(false);
  });

  it('never lets a viewer complete an action, even one they own', () => {
    expect(canCompleteAction(actor('viewer'), { ownerId: me })).toBe(false);
  });
});
