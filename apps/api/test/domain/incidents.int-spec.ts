import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { requestHash } from '../../src/common/idempotency/idempotency-key.js';
import {
  createIncidentSchema,
  type IncidentDetailDto,
  type IncidentDto,
} from '../../src/incidents/incidents.schemas.js';
import { ALDER, BIRCH, startDomainApp, type DomainFixture } from '../support/domain-app.js';

/*
 * Incidents end to end on PostgreSQL as safetyboard_app: listing, references, idempotent
 * create, optimistic locking, the workflow and the audit trail.
 */

let f: DomainFixture;
let alderSite: string;
let birchSite: string;

const ADMIN = 'admin@alder.example';
const MANAGER = 'manager@alder.example';
const REPORTER = 'reporter@alder.example';
const REPORTER2 = 'reporter2@alder.example';
const VIEWER = 'viewer@alder.example';

const problem = (body: unknown) => problemDetailsSchema.parse(body);
const year = new Date().getUTCFullYear();

async function report(as: string, overrides: Record<string, unknown> = {}): Promise<IncidentDto> {
  const response = await f
    .http()
    .post('/api/v1/incidents')
    .set('Authorization', await f.auth(as))
    .send({
      site_id: alderSite,
      title: 'Forklift clipped a racking upright',
      description: 'Upright bent at the base; bay closed pending inspection.',
      severity: 'medium',
      occurred_at: new Date(Date.now() - 3_600_000).toISOString(),
      ...overrides,
    });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body as IncidentDto;
}

async function transition(as: string, incident: { id: string; version: number }, to: string) {
  return f
    .http()
    .post(`/api/v1/incidents/${incident.id}/transitions`)
    .set('Authorization', await f.auth(as))
    .send({ to, version: incident.version });
}

async function auditOf(entityId: string) {
  return f.sql<{
    action: string;
    actor_id: string;
    diff: Record<string, unknown>;
    request_id: string;
  }>('SELECT action, actor_id, diff, request_id FROM audit_log WHERE entity_id = $1 ORDER BY id', [
    entityId,
  ]);
}

beforeAll(async () => {
  f = await startDomainApp();
  [alderSite, birchSite] = (await Promise.all(
    [ALDER, BIRCH].map(async (tenant) => {
      const [row] = await f.sql<{ id: string }>(
        'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
        [tenant],
      );
      return row?.id ?? '';
    }),
  )) as [string, string];
});

afterAll(async () => {
  await f.close();
});

describe('listing', () => {
  it('pages through every incident of the tenant, newest first, without gaps or repeats', async () => {
    const [{ count } = { count: 0 }] = await f.sql<{ count: number }>(
      'SELECT count(*)::int AS count FROM incidents WHERE tenant_id = $1',
      [ALDER],
    );
    const seen: IncidentDto[] = [];
    let cursor: string | null = null;
    do {
      const response = await f
        .http()
        .get('/api/v1/incidents')
        .query({ limit: 2, ...(cursor === null ? {} : { cursor }) })
        .set('Authorization', await f.auth(VIEWER))
        .expect(200);
      const page = response.body as { items: IncidentDto[]; next_cursor: string | null };
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items);
      cursor = page.next_cursor;
    } while (cursor !== null);

    expect(seen).toHaveLength(count);
    expect(new Set(seen.map((i) => i.id)).size).toBe(count);
    const created = seen.map((i) => i.created_at);
    expect(created).toEqual([...created].sort().reverse());
  });

  it('filters by status, severity, site and reporter, and searches titles and references', async () => {
    const auth = await f.auth(VIEWER);
    const get = (query: Record<string, string>) =>
      f.http().get('/api/v1/incidents').query(query).set('Authorization', auth).expect(200);

    const closed = (await get({ status: 'closed,reopened' })).body as { items: IncidentDto[] };
    expect(closed.items.length).toBeGreaterThan(0);
    expect(closed.items.every((i) => ['closed', 'reopened'].includes(i.status))).toBe(true);

    const severe = (await get({ severity: 'critical,high' })).body as { items: IncidentDto[] };
    expect(severe.items.every((i) => ['critical', 'high'].includes(i.severity))).toBe(true);

    const bySite = (await get({ site_id: alderSite })).body as { items: IncidentDto[] };
    expect(bySite.items.every((i) => i.site_id === alderSite)).toBe(true);

    const reporter = f.caller(REPORTER).userId;
    const byReporter = (await get({ reported_by: reporter })).body as { items: IncidentDto[] };
    expect(byReporter.items.every((i) => i.reported_by === reporter)).toBe(true);

    const [first] = closed.items;
    const byReference = (await get({ q: first?.reference ?? '' })).body as { items: IncidentDto[] };
    expect(byReference.items.map((i) => i.id)).toEqual([first?.id]);

    // Wildcards are literal: a lone % matches no title.
    expect(((await get({ q: '%' })).body as { items: unknown[] }).items).toEqual([]);
  });

  it('filters by when the incident happened, from inclusive to exclusive', async () => {
    const auth = await f.auth(VIEWER);
    const [row] = await f.sql<{ occurred_at: Date }>(
      'SELECT occurred_at FROM incidents WHERE tenant_id = $1 ORDER BY occurred_at LIMIT 1 OFFSET 2',
      [ALDER],
    );
    const pivot = row?.occurred_at.toISOString() ?? '';
    const range = async (query: Record<string, string>) =>
      (
        (
          await f
            .http()
            .get('/api/v1/incidents')
            .query({ limit: '100', ...query })
            .set('Authorization', auth)
            .expect(200)
        ).body as { items: IncidentDto[] }
      ).items;

    const after = await range({ occurred_after: pivot });
    const before = await range({ occurred_before: pivot });
    expect(after.every((i) => i.occurred_at >= pivot)).toBe(true);
    expect(before.every((i) => i.occurred_at < pivot)).toBe(true);
    expect(before).toHaveLength(2);
    expect(after.map((i) => i.occurred_at)).toContain(pivot);
  });

  it('sorts by severity, most severe first, and keeps paging stable', async () => {
    const auth = await f.auth(VIEWER);
    const first = await f
      .http()
      .get('/api/v1/incidents')
      .query({ sort: '-severity', limit: 3 })
      .set('Authorization', auth)
      .expect(200);
    const page = first.body as { items: IncidentDto[]; next_cursor: string };
    const rank = { low: 1, medium: 2, high: 3, critical: 4 } as const;
    const ranks = page.items.map((i) => rank[i.severity]);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));

    const second = await f
      .http()
      .get('/api/v1/incidents')
      .query({ sort: '-severity', limit: 3, cursor: page.next_cursor })
      .set('Authorization', auth)
      .expect(200);
    const next = (second.body as { items: IncidentDto[] }).items;
    expect(next.every((i) => rank[i.severity] <= (ranks.at(-1) ?? 4))).toBe(true);
    expect(next.some((i) => page.items.some((p) => p.id === i.id))).toBe(false);
  });

  it.each([
    ['an unknown sort field', { sort: 'title' }, '#/sort'],
    ['an oversized page', { limit: '101' }, '#/limit'],
    ['a forged cursor', { cursor: 'not-a-cursor' }, '#/cursor'],
    ['an unknown filter', { tenant_id: BIRCH }, '#'],
    ['an unknown status', { status: 'archived' }, '#/status/0'],
  ])('rejects %s with 400', async (_label, query, pointer) => {
    const response = await f
      .http()
      .get('/api/v1/incidents')
      .query(query)
      .set('Authorization', await f.auth(VIEWER))
      .expect(400);
    expect(problem(response.body).errors?.map((e) => e.pointer)).toContain(pointer);
  });

  it('rejects a cursor from a different sort order', async () => {
    const auth = await f.auth(VIEWER);
    const { next_cursor: cursor } = (
      await f.http().get('/api/v1/incidents').query({ limit: 1 }).set('Authorization', auth)
    ).body as { next_cursor: string };
    await f
      .http()
      .get('/api/v1/incidents')
      .query({ limit: 1, sort: 'occurred_at', cursor })
      .set('Authorization', auth)
      .expect(400);
  });
});

describe('reporting an incident', () => {
  it('numbers it after the seeded references, records the reporter and audits it', async () => {
    const [{ max } = { max: 0 }] = await f.sql<{ max: number }>(
      `SELECT coalesce(max(substring(reference FROM 10)::int), 0) AS max
         FROM incidents WHERE tenant_id = $1 AND reference LIKE $2`,
      [ALDER, `INC-${String(year)}-%`],
    );
    const incident = await report(REPORTER, { title: '  Spill near loading bay 3  ' });

    expect(incident).toMatchObject({
      reference: `INC-${String(year)}-${String(max + 1).padStart(4, '0')}`,
      title: 'Spill near loading bay 3',
      status: 'reported',
      version: 1,
      reported_by: f.caller(REPORTER).userId,
      assigned_to: null,
      closed_at: null,
    });
    const [entry] = await auditOf(incident.id);
    expect(entry).toMatchObject({
      action: 'incident.created',
      actor_id: f.caller(REPORTER).userId,
      diff: { created: { title: 'Spill near loading bay 3', status: 'reported' } },
    });
  });

  it('hands out unique, consecutive references to concurrent reports', async () => {
    const incidents = await Promise.all(Array.from({ length: 8 }, () => report(MANAGER)));
    const numbers = incidents.map((i) => Number(i.reference.split('-')[2])).sort((a, b) => a - b);

    expect(new Set(numbers).size).toBe(8);
    const [lowest = 0] = numbers;
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => lowest + i));
  });

  it('numbers each tenant separately', async () => {
    // Alder's reports above do not move Birch's sequence.
    const [{ max } = { max: 0 }] = await f.sql<{ max: number }>(
      `SELECT coalesce(max(substring(reference FROM 10)::int), 0) AS max
         FROM incidents WHERE tenant_id = $1 AND reference LIKE $2`,
      [BIRCH, `INC-${String(year)}-%`],
    );
    const birch = await report('reporter@birch.example', { site_id: birchSite });
    expect(birch.reference).toBe(`INC-${String(year)}-${String(max + 1).padStart(4, '0')}`);
  });

  it.each([
    ['a site of another tenant', { site_id: 'birch' }, 422, '#/site_id'],
    [
      'a site that does not exist',
      { site_id: '00000000-0000-4000-8000-000000000000' },
      422,
      '#/site_id',
    ],
    [
      'an incident in the future',
      { occurred_at: new Date(Date.now() + 3_600_000).toISOString() },
      400,
      '#/occurred_at',
    ],
    ['an empty title', { title: '   ' }, 400, '#/title'],
    ['an unknown property', { status: 'closed' }, 400, '#'],
  ])('rejects %s', async (_label, overrides, status, pointer) => {
    const fields: Record<string, unknown> = overrides;
    // The Birch site id is only known once the database is up.
    const body = { ...fields, ...(fields.site_id === 'birch' ? { site_id: birchSite } : {}) };
    const response = await f
      .http()
      .post('/api/v1/incidents')
      .set('Authorization', await f.auth(REPORTER))
      .send({
        site_id: alderSite,
        title: 'Valid title',
        description: 'Valid description.',
        severity: 'low',
        occurred_at: new Date(Date.now() - 60_000).toISOString(),
        ...body,
      })
      .expect(status);
    expect(problem(response.body).errors?.map((e) => e.pointer)).toContain(pointer);
  });

  it('is not open to viewers', async () => {
    await f
      .http()
      .post('/api/v1/incidents')
      .set('Authorization', await f.auth(VIEWER))
      .send({})
      .expect(403);
  });
});

describe('idempotent create', () => {
  const body = () => ({
    site_id: alderSite,
    title: 'Ladder with a cracked rung',
    description: 'Found during the morning walk; tagged out of use.',
    severity: 'low',
    occurred_at: '2026-11-20T08:00:00Z',
  });
  const send = async (as: string, key: string, payload: object) =>
    f
      .http()
      .post('/api/v1/incidents')
      .set('Authorization', await f.auth(as))
      .set('Idempotency-Key', key)
      .send(payload);
  const countTitled = async (title: string) =>
    (
      await f.sql<{ count: number }>(
        'SELECT count(*)::int AS count FROM incidents WHERE title = $1',
        [title],
      )
    )[0]?.count;

  it('returns the original response for a retry with the same key and body', async () => {
    const first = await send(REPORTER, 'retry-1', body());
    const retry = await send(REPORTER, 'retry-1', { ...body() });

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(await countTitled(body().title)).toBe(1);
  });

  it('creates once when the same key arrives concurrently', async () => {
    const payload = { ...body(), title: 'Concurrent retry' };
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => send(REPORTER, 'concurrent-1', payload)),
    );

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(responses.map((r) => (r.body as IncidentDto).id)).size).toBe(1);
    expect(await countTitled('Concurrent retry')).toBe(1);
  });

  it('rejects the same key with a different body, or from another user, with 422', async () => {
    await send(REPORTER, 'reused-1', body()).then((r) => {
      expect(r.status).toBe(201);
    });

    const changed = await send(REPORTER, 'reused-1', { ...body(), severity: 'high' });
    const otherUser = await send(REPORTER2, 'reused-1', body());

    for (const response of [changed, otherUser]) {
      expect(response.status).toBe(422);
      expect(problem(response.body).type).toBe(problemTypeUri('unprocessable-content'));
    }
  });

  it('does not use up the key when the create fails', async () => {
    const failed = await send(REPORTER, 'after-failure', { ...body(), site_id: birchSite });
    expect(failed.status).toBe(422);

    const fixed = await send(REPORTER, 'after-failure', { ...body(), title: 'Fixed retry' });
    expect(fixed.status).toBe(201);
  });

  it('keeps keys per tenant', async () => {
    const alder = await send(REPORTER, 'shared-key', body());
    const birch = await send('reporter@birch.example', 'shared-key', {
      ...body(),
      site_id: birchSite,
    });
    expect([alder.status, birch.status]).toEqual([201, 201]);
    expect((birch.body as IncidentDto).id).not.toBe((alder.body as IncidentDto).id);
  });

  it('answers 409 for a stored key without a response, rather than replaying nothing', async () => {
    // Not reachable through the API, where the response commits with the claim; covers a key
    // written by anything else (an import, a future job) without its response.
    const payload = { ...body(), title: 'Orphaned key' };
    const parsed = createIncidentSchema.parse(payload);
    await f.sql(
      `INSERT INTO idempotency_keys (tenant_id, key, request_hash, response) VALUES ($1, $2, $3, NULL)`,
      [ALDER, 'orphaned-1', requestHash(f.caller(REPORTER).userId, parsed)],
    );

    const response = await send(REPORTER, 'orphaned-1', payload);
    expect(response.status).toBe(409);
    expect(problem(response.body).detail).toBe(
      'A request with this Idempotency-Key is in progress.',
    );
    expect(await countTitled('Orphaned key')).toBe(0);
  });

  it('rejects a malformed key with 400', async () => {
    const response = await send(REPORTER, 'has spaces', body());
    expect(response.status).toBe(400);
    expect(problem(response.body).type).toBe(problemTypeUri('bad-request'));
  });
});

describe('editing', () => {
  it('applies a change with the current version, bumps it and audits the difference', async () => {
    const incident = await report(REPORTER);
    const response = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', await f.auth(REPORTER))
      .send({ version: 1, severity: 'high', title: incident.title })
      .expect(200);

    expect(response.body).toMatchObject({ severity: 'high', version: 2 });
    const entries = await auditOf(incident.id);
    expect(entries.at(-1)).toMatchObject({
      action: 'incident.updated',
      diff: { severity: { from: 'medium', to: 'high' } },
    });
  });

  it('rejects a stale version with 409, and lets exactly one of two concurrent edits win', async () => {
    const incident = await report(MANAGER);
    const auth = await f.auth(MANAGER);
    const edit = (title: string) =>
      f.http().patch(`/api/v1/incidents/${incident.id}`).set('Authorization', auth).send({
        version: 1,
        title,
      });

    const statuses = (await Promise.all([edit('First'), edit('Second')])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);

    const stale = await edit('Third');
    expect(stale.status).toBe(409);
    expect(problem(stale.body).type).toBe(problemTypeUri('conflict'));
  });

  it('limits reporters to their own incident while it is reported, and keeps assigning to managers', async () => {
    const own = await report(REPORTER);
    const others = await report(REPORTER2);
    const auth = await f.auth(REPORTER);
    const patch = (id: string, body: object) =>
      f.http().patch(`/api/v1/incidents/${id}`).set('Authorization', auth).send(body);

    await patch(others.id, { version: 1, title: 'Not mine' }).then((r) => {
      expect(r.status).toBe(403);
    });
    await patch(own.id, { version: 1, assigned_to: f.caller(MANAGER).userId }).then((r) => {
      expect(r.status).toBe(403);
    });
    await transition(MANAGER, own, 'investigating').then((r) => {
      expect(r.status).toBe(200);
    });
    await patch(own.id, { version: 2, title: 'Too late' }).then((r) => {
      expect(r.status).toBe(403);
    });
  });

  it('assigns only users of the tenant', async () => {
    const incident = await report(MANAGER);
    const auth = await f.auth(MANAGER);
    const foreign = f.caller('manager@birch.example').userId;

    const rejected = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', auth)
      .send({ version: 1, assigned_to: foreign })
      .expect(422);
    expect(problem(rejected.body).errors?.[0]?.pointer).toBe('#/assigned_to');

    await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', auth)
      .send({ version: 1, assigned_to: f.caller(MANAGER).userId })
      .expect(200);
  });

  it('moves an incident to another site, rewrites it, and unassigns it', async () => {
    const incident = await report(MANAGER);
    const auth = await f.auth(MANAGER);
    const [other] = await f.sql<{ id: string }>(
      'SELECT id FROM sites WHERE tenant_id = $1 AND id <> $2 LIMIT 1',
      [ALDER, alderSite],
    );
    const assigned = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', auth)
      .send({ version: 1, assigned_to: f.caller(MANAGER).userId })
      .expect(200);
    const moved = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', auth)
      .send({
        version: (assigned.body as IncidentDto).version,
        site_id: other?.id,
        description: 'Rewritten after the walk-through.',
        occurred_at: '2026-11-01T06:30:00Z',
        assigned_to: null,
      })
      .expect(200);

    expect(moved.body).toMatchObject({
      site_id: other?.id,
      description: 'Rewritten after the walk-through.',
      occurred_at: '2026-11-01T06:30:00.000Z',
      assigned_to: null,
      version: 3,
    });
    const missingSite = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', auth)
      .send({ version: 3, site_id: '00000000-0000-4000-8000-000000000000' });
    expect(missingSite.status).toBe(422);
  });

  it('changes nothing, not even the version, when nothing differs', async () => {
    const incident = await report(MANAGER);
    const response = await f
      .http()
      .patch(`/api/v1/incidents/${incident.id}`)
      .set('Authorization', await f.auth(MANAGER))
      .send({ version: 1, title: incident.title })
      .expect(200);
    expect(response.body).toMatchObject({ version: 1 });
    expect((await auditOf(incident.id)).map((e) => e.action)).toEqual(['incident.created']);
  });
});

describe('workflow', () => {
  async function addAction(incidentId: string) {
    const response = await f
      .http()
      .post(`/api/v1/incidents/${incidentId}/actions`)
      .set('Authorization', await f.auth(MANAGER))
      .send({ title: 'Replace the upright', due_date: '2026-12-15' })
      .expect(201);
    return response.body as { id: string; version: number };
  }

  it('runs the whole lifecycle, gated by open actions, with reopening for admins only', async () => {
    let incident: { id: string; version: number } = await report(REPORTER);
    const step = async (as: string, to: string, status = 200) => {
      const response = await transition(as, incident, to);
      expect(response.status, JSON.stringify(response.body)).toBe(status);
      if (status === 200) incident = response.body as IncidentDetailDto;
      return response;
    };

    await step(REPORTER, 'investigating');
    await step(MANAGER, 'corrective_action');
    const action = await addAction(incident.id);

    const blocked = await step(MANAGER, 'closed', 409);
    expect(problem(blocked.body)).toMatchObject({
      type: problemTypeUri('invalid-transition'),
      allowed_transitions: [],
    });

    await f
      .http()
      .post(`/api/v1/actions/${action.id}/complete`)
      .set('Authorization', await f.auth(MANAGER))
      .send({ version: action.version })
      .expect(200);
    const closed = await step(MANAGER, 'closed');
    expect(closed.body).toMatchObject({ status: 'closed', allowed_transitions: [] });
    expect((closed.body as IncidentDetailDto).closed_at).not.toBeNull();

    await step(MANAGER, 'reopened', 403);
    const reopened = await step(ADMIN, 'reopened');
    expect(reopened.body).toMatchObject({
      status: 'reopened',
      closed_at: null,
      allowed_transitions: ['investigating'],
    });
    await step(MANAGER, 'investigating');

    const entries = await auditOf(incident.id);
    expect(entries.filter((e) => e.action === 'incident.transitioned').map((e) => e.diff)).toEqual([
      { status: { from: 'reported', to: 'investigating' } },
      { status: { from: 'investigating', to: 'corrective_action' } },
      { status: { from: 'corrective_action', to: 'closed' } },
      { status: { from: 'closed', to: 'reopened' } },
      { status: { from: 'reopened', to: 'investigating' } },
    ]);
  });

  it('answers 409 invalid-transition with the allowed moves for an illegal one', async () => {
    const incident = await report(MANAGER);
    const response = await transition(MANAGER, incident, 'closed').then((r) => {
      expect(r.status).toBe(409);
      return r;
    });
    expect(problem(response.body)).toMatchObject({
      type: problemTypeUri('invalid-transition'),
      detail: 'An incident that is reported cannot move to closed.',
      allowed_transitions: ['investigating'],
    });
  });

  it("refuses reporters other people's incidents and viewers everything", async () => {
    const incident = await report(REPORTER2);
    await transition(REPORTER, incident, 'investigating').then((r) => {
      expect(r.status).toBe(403);
    });
    await transition(VIEWER, incident, 'investigating').then((r) => {
      expect(r.status).toBe(403);
    });
  });

  it('rejects a stale version', async () => {
    const incident = await report(MANAGER);
    await transition(MANAGER, incident, 'investigating').then((r) => {
      expect(r.status).toBe(200);
    });
    await transition(MANAGER, incident, 'corrective_action').then((r) => {
      expect(r.status).toBe(409);
    });
  });

  it('offers each caller only the moves they may make', async () => {
    const incident = await report(REPORTER);
    const allowed = async (as: string) =>
      (
        (
          await f
            .http()
            .get(`/api/v1/incidents/${incident.id}`)
            .set('Authorization', await f.auth(as))
            .expect(200)
        ).body as IncidentDetailDto
      ).allowed_transitions;

    expect(await allowed(REPORTER)).toEqual(['investigating']);
    expect(await allowed(REPORTER2)).toEqual([]);
    expect(await allowed(VIEWER)).toEqual([]);
    expect(await allowed(MANAGER)).toEqual(['investigating']);
  });
});

describe('timeline', () => {
  it('lists the audit trail of the incident and its actions, oldest first, with actor names', async () => {
    const incident = await report(REPORTER);
    await transition(MANAGER, incident, 'investigating').then((r) => {
      expect(r.status).toBe(200);
    });
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/actions`)
      .set('Authorization', await f.auth(MANAGER))
      .send({ title: 'Brief the shift', due_date: '2026-12-01' })
      .expect(201);

    const response = await f
      .http()
      .get(`/api/v1/incidents/${incident.id}/timeline`)
      .set('Authorization', await f.auth(VIEWER))
      .expect(200);
    const items = (response.body as { items: { action: string; actor: { id: string } | null }[] })
      .items;

    expect(items.map((i) => i.action)).toEqual([
      'incident.created',
      'incident.transitioned',
      'action.created',
    ]);
    expect(items.map((i) => i.actor?.id)).toEqual([
      f.caller(REPORTER).userId,
      f.caller(MANAGER).userId,
      f.caller(MANAGER).userId,
    ]);
  });

  it('identifies entries by a random id, never by the sequence all tenants share', async () => {
    const incident = await report(REPORTER);
    const ids = async () =>
      (
        (
          await f
            .http()
            .get(`/api/v1/incidents/${incident.id}/timeline`)
            .set('Authorization', await f.auth(VIEWER))
            .expect(200)
        ).body as { items: { id: string }[] }
      ).items.map((item) => item.id);
    const [created] = await ids();
    expect(created).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    // Stable across reads, and not the internal identity.
    expect(await ids()).toEqual([created]);
    const [row] = await f.sql<{ id: string; public_id: string }>(
      'SELECT id::text AS id, public_id::text AS public_id FROM audit_log WHERE entity_id = $1',
      [incident.id],
    );
    expect(created).toBe(row?.public_id);
    expect(created).not.toBe(row?.id);
  });

  it('records the request id with every entry, and nothing for a request that failed', async () => {
    const incident = await report(MANAGER);
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/transitions`)
      .set('Authorization', await f.auth(MANAGER))
      .set('X-Request-Id', 'timeline-ok-1')
      .send({ to: 'investigating', version: 1 })
      .expect(200);
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/transitions`)
      .set('Authorization', await f.auth(MANAGER))
      .set('X-Request-Id', 'timeline-failed-1')
      .send({ to: 'closed', version: 2 })
      .expect(409);

    const entries = await auditOf(incident.id);
    expect(entries.map((e) => e.request_id)).toContain('timeline-ok-1');
    expect(entries.map((e) => e.request_id)).not.toContain('timeline-failed-1');
  });
});
