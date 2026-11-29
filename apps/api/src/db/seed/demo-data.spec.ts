import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ROLES } from '@safetyboard/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { DEMO_TENANTS } from './demo-data.js';

const realmExport = z
  .object({
    users: z.array(
      z.object({
        id: z.uuid(),
        username: z.string(),
        email: z.string(),
        firstName: z.string(),
        lastName: z.string(),
        attributes: z.object({ tenant_id: z.tuple([z.uuid()]) }),
        realmRoles: z.tuple([z.enum(ROLES)]),
      }),
    ),
  })
  .parse(
    JSON.parse(
      readFileSync(
        path.resolve(import.meta.dirname, '../../../../../docker/keycloak/realm-export.json'),
        'utf8',
      ),
    ),
  );

const incidents = DEMO_TENANTS.flatMap((tenant) =>
  tenant.incidents.map((incident) => ({ tenant, incident })),
);

describe('demo data', () => {
  it('matches the Keycloak realm: same users, subjects, tenants and roles', () => {
    const seeded = DEMO_TENANTS.flatMap((tenant) =>
      tenant.users.map((user) => ({
        id: user.keycloakSub,
        username: user.email,
        email: user.email,
        displayName: user.displayName,
        tenantId: tenant.id,
        role: user.role,
      })),
    );
    const realm = realmExport.users.map((user) => ({
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: `${user.firstName} ${user.lastName}`,
      tenantId: user.attributes.tenant_id[0],
      role: user.realmRoles[0],
    }));

    expect(seeded).toEqual(realm);
  });

  it('reuses the documented demo tenant ids', () => {
    expect(DEMO_TENANTS.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: '8c670997-b241-4217-b1b9-0f25fffe5ec1', name: 'Alder Works' },
      { id: '5de35dab-80d5-4903-85bc-3be5d3c93421', name: 'Birch Freight' },
    ]);
  });

  it('gives every tenant a user for every role and at least one incident per status kind', () => {
    for (const tenant of DEMO_TENANTS) {
      expect(new Set(tenant.users.map((u) => u.role))).toEqual(new Set(ROLES));
      expect(new Set(tenant.incidents.map((i) => i.status))).toEqual(
        new Set(['reported', 'investigating', 'corrective_action', 'closed']),
      );
    }
  });

  it('only references users and sites of the same tenant', () => {
    for (const { tenant, incident } of incidents) {
      const emails = new Set(tenant.users.map((u) => u.email));
      expect(tenant.sites.map((s) => s.name)).toContain(incident.site);
      expect(emails).toContain(incident.reportedBy);
      if (incident.assignedTo !== undefined) expect(emails).toContain(incident.assignedTo);
      for (const action of incident.actions ?? []) {
        if (action.owner !== undefined) expect(emails).toContain(action.owner);
      }
    }
  });

  it('follows the workflow rules the database and the state machine enforce', () => {
    for (const { incident } of incidents) {
      const actions = incident.actions ?? [];
      // closed_at is set exactly for closed incidents, which need every action finished.
      expect(incident.closedAfterDays !== undefined).toBe(incident.status === 'closed');
      if (incident.status === 'closed') {
        expect(actions.every((a) => a.status === 'done' || a.status === 'cancelled')).toBe(true);
      }
      if (incident.status === 'corrective_action') expect(actions.length).toBeGreaterThan(0);
      for (const action of actions) {
        expect(action.completedAfterDays !== undefined).toBe(action.status === 'done');
      }
    }
  });

  it('includes overdue open actions for the overdue KPI and reminders', () => {
    const overdue = incidents.flatMap(({ incident }) =>
      (incident.actions ?? []).filter(
        (a) => a.dueInDays < 0 && (a.status === 'open' || a.status === 'in_progress'),
      ),
    );
    expect(overdue.length).toBeGreaterThanOrEqual(2);
  });
});
