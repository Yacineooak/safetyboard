import { describe, expect, it } from 'vitest';

import {
  ACTION_STATUSES,
  INCIDENT_STATUSES,
  ROLES,
  actionStatusSchema,
  compareSeverity,
  incidentStatusSchema,
  isRole,
  roleSchema,
  severitySchema,
  type Severity,
} from './domain.js';

describe('roles', () => {
  it('accepts exactly the four realm roles', () => {
    expect(ROLES).toEqual(['admin', 'manager', 'reporter', 'viewer']);
    for (const role of ROLES) {
      expect(roleSchema.parse(role)).toBe(role);
    }
  });

  it.each(['Admin', 'ADMIN', 'owner', '', ' admin', null, undefined, 1, {}])(
    'isRole rejects %j',
    (value) => {
      expect(isRole(value)).toBe(false);
    },
  );

  it('isRole accepts every known role', () => {
    expect(ROLES.every(isRole)).toBe(true);
  });
});

describe('severities', () => {
  it('rejects unknown severities', () => {
    expect(severitySchema.safeParse('urgent').success).toBe(false);
  });

  it('sorts from least to most severe', () => {
    const unsorted: Severity[] = ['critical', 'low', 'high', 'medium', 'low'];
    expect([...unsorted].sort(compareSeverity)).toEqual([
      'low',
      'low',
      'medium',
      'high',
      'critical',
    ]);
  });

  it('treats equal severities as equal', () => {
    expect(compareSeverity('high', 'high')).toBe(0);
  });
});

describe('statuses', () => {
  it('parses every incident status and rejects others', () => {
    for (const status of INCIDENT_STATUSES) {
      expect(incidentStatusSchema.parse(status)).toBe(status);
    }
    expect(incidentStatusSchema.safeParse('archived').success).toBe(false);
  });

  it('parses every corrective action status and rejects others', () => {
    for (const status of ACTION_STATUSES) {
      expect(actionStatusSchema.parse(status)).toBe(status);
    }
    expect(actionStatusSchema.safeParse('blocked').success).toBe(false);
  });
});
