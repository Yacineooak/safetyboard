import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ALDER, BIRCH, startDomainApp, type DomainFixture } from '../support/domain-app.js';

/*
 * Tenant isolation through the HTTP API: an admin of Alder Works, holding every capability, cannot
 * read, find, count, change or reference Birch Freight's rows through any endpoint, filter or
 * search. Birch's data is compared before and after to prove nothing was written.
 */

let f: DomainFixture;
let birch: { incident: string; action: string; site: string; user: string; reference: string };
let snapshotBefore: string;

const ALDER_ADMIN = 'admin@alder.example';

async function birchSnapshot(): Promise<string> {
  const tables = ['sites', 'incidents', 'corrective_actions', 'users', 'audit_log'];
  const parts = await Promise.all(
    tables.map((table) =>
      f.sql<Record<string, unknown>>(
        `SELECT to_jsonb(t) AS row FROM ${table} t WHERE tenant_id = $1 ORDER BY t::text`,
        [BIRCH],
      ),
    ),
  );
  return JSON.stringify(parts);
}

beforeAll(async () => {
  f = await startDomainApp();
  const [row] = await f.sql<{
    incident: string;
    action: string;
    site: string;
    user: string;
    reference: string;
  }>(
    `SELECT i.id AS incident, a.id AS action, i.site_id AS site, i.reported_by AS "user",
            i.reference
       FROM incidents i JOIN corrective_actions a ON a.incident_id = i.id
      WHERE i.tenant_id = $1 AND i.status <> 'closed' LIMIT 1`,
    [BIRCH],
  );
  if (row === undefined) throw new Error('the seed must give Birch an open incident with actions');
  birch = row;
  snapshotBefore = await birchSnapshot();
});

afterAll(async () => {
  await f.close();
});

describe("Alder's admin and Birch's rows", () => {
  const auth = () => f.auth(ALDER_ADMIN);

  it.each<[string, string, () => string, Record<string, unknown>?]>([
    ['GET', 'incident', () => `/api/v1/incidents/${birch.incident}`],
    ['GET', 'incident timeline', () => `/api/v1/incidents/${birch.incident}/timeline`],
    ['GET', "incident's actions", () => `/api/v1/incidents/${birch.incident}/actions`],
    ['PATCH', 'incident', () => `/api/v1/incidents/${birch.incident}`, { version: 1, title: 'x' }],
    [
      'POST',
      'incident transition',
      () => `/api/v1/incidents/${birch.incident}/transitions`,
      { to: 'investigating', version: 1 },
    ],
    [
      'POST',
      'new action on the incident',
      () => `/api/v1/incidents/${birch.incident}/actions`,
      { title: 'x', due_date: '2026-12-01' },
    ],
    ['GET', 'action', () => `/api/v1/actions/${birch.action}`],
    ['PATCH', 'action', () => `/api/v1/actions/${birch.action}`, { version: 1, title: 'x' }],
    ['POST', 'action completion', () => `/api/v1/actions/${birch.action}/complete`, { version: 1 }],
    ['GET', 'site', () => `/api/v1/sites/${birch.site}`],
    ['PATCH', 'site', () => `/api/v1/sites/${birch.site}`, { name: 'Taken over' }],
    ['DELETE', 'site', () => `/api/v1/sites/${birch.site}`],
  ])(
    '%s on a Birch %s answers 404, exactly as for an id that does not exist',
    async (method, _what, path, body) => {
      const call = f.http()[method.toLowerCase() as 'get' | 'patch' | 'post' | 'delete'](path());
      const response = await call.set('Authorization', await auth()).send(body);
      expect(response.status).toBe(404);
    },
  );

  it.each<[string, () => string, string]>([
    ['incidents', () => '/api/v1/incidents?limit=100', 'incidents'],
    ['actions', () => '/api/v1/actions?limit=100', 'corrective_actions'],
    ['sites', () => '/api/v1/sites?limit=100', 'sites'],
    ['users', () => '/api/v1/users', 'users'],
  ])('lists only Alder %s', async (_label, path, table) => {
    const response = await f
      .http()
      .get(path())
      .set('Authorization', await auth())
      .expect(200);
    const ids = (response.body as { items: { id: string }[] }).items.map((item) => item.id).sort();
    const alder = (
      await f.sql<{ id: string }>(`SELECT id FROM ${table} WHERE tenant_id = $1`, [ALDER])
    )
      .map((row) => row.id)
      .sort();
    expect(ids).toEqual(alder);
  });

  it.each<[string, () => string]>([
    ['incidents on a Birch site', () => `/api/v1/incidents?site_id=${birch.site}`],
    ['incidents reported by a Birch user', () => `/api/v1/incidents?reported_by=${birch.user}`],
    ['incidents assigned to a Birch user', () => `/api/v1/incidents?assigned_to=${birch.user}`],
    ['actions of a Birch incident', () => `/api/v1/actions?incident_id=${birch.incident}`],
    ['actions owned by a Birch user', () => `/api/v1/actions?owner_id=${birch.user}`],
  ])('filters for %s find nothing', async (_label, path) => {
    const response = await f
      .http()
      .get(path())
      .set('Authorization', await auth())
      .expect(200);
    expect((response.body as { items: unknown[] }).items).toEqual([]);
  });

  it("searching for a Birch reference finds at most Alder's incident with the same number", async () => {
    const response = await f
      .http()
      .get('/api/v1/incidents')
      .query({ q: birch.reference })
      .set('Authorization', await auth())
      .expect(200);
    const items = (response.body as { items: { id: string }[] }).items;
    expect(items.map((i) => i.id)).not.toContain(birch.incident);
    const alderIds = new Set(
      (await f.sql<{ id: string }>('SELECT id FROM incidents WHERE tenant_id = $1', [ALDER])).map(
        (row) => row.id,
      ),
    );
    expect(items.every((i) => alderIds.has(i.id))).toBe(true);
  });

  it('cannot reference Birch rows from its own writes', async () => {
    const headers = { Authorization: await auth() };
    const [alderIncident] = await f.sql<{ id: string; version: number }>(
      `SELECT id, version FROM incidents WHERE tenant_id = $1 AND status <> 'closed' LIMIT 1`,
      [ALDER],
    );

    const inBirchSite = await f
      .http()
      .post('/api/v1/incidents')
      .set(headers)
      .send({
        site_id: birch.site,
        title: 'Smuggled',
        description: 'Reported into another tenant.',
        severity: 'low',
        occurred_at: new Date(Date.now() - 60_000).toISOString(),
      });
    const assignBirchUser = await f
      .http()
      .patch(`/api/v1/incidents/${alderIncident?.id ?? ''}`)
      .set(headers)
      .send({ version: alderIncident?.version, assigned_to: birch.user });
    const birchOwner = await f
      .http()
      .post(`/api/v1/incidents/${alderIncident?.id ?? ''}/actions`)
      .set(headers)
      .send({ title: 'x', due_date: '2026-12-01', owner_id: birch.user });
    const tenantInBody = await f.http().post('/api/v1/sites').set(headers).send({
      name: 'Smuggled Yard',
      tenant_id: BIRCH,
    });

    expect([inBirchSite, assignBirchUser, birchOwner, tenantInBody].map((r) => r.status)).toEqual([
      422, 422, 422, 400,
    ]);
  });

  it("left every Birch row, and Birch's audit trail, exactly as it was", async () => {
    expect(await birchSnapshot()).toBe(snapshotBefore);
  });
});
