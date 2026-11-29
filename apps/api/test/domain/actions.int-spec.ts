import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ActionDto } from '../../src/actions/actions.schemas.js';
import { ALDER, startDomainApp, type DomainFixture } from '../support/domain-app.js';
import { bearer } from '../support/tokens.js';

/* Corrective actions end to end on PostgreSQL: who may add, change and complete them. */

let f: DomainFixture;
let site: string;

const ADMIN = 'admin@alder.example';
const MANAGER = 'manager@alder.example';
const REPORTER = 'reporter@alder.example';
const REPORTER2 = 'reporter2@alder.example';
const VIEWER = 'viewer@alder.example';

const problem = (body: unknown) => problemDetailsSchema.parse(body);

async function incident(): Promise<{ id: string; version: number }> {
  const response = await f
    .http()
    .post('/api/v1/incidents')
    .set('Authorization', await f.auth(MANAGER))
    .send({
      site_id: site,
      title: 'Guard missing on the band saw',
      description: 'Guard removed for maintenance and not refitted.',
      severity: 'high',
      occurred_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .expect(201);
  return response.body as { id: string; version: number };
}

async function addAction(incidentId: string, body: Record<string, unknown> = {}, as = MANAGER) {
  return f
    .http()
    .post(`/api/v1/incidents/${incidentId}/actions`)
    .set('Authorization', await f.auth(as))
    .send({ title: 'Refit the guard', due_date: '2026-12-10', ...body });
}

beforeAll(async () => {
  f = await startDomainApp();
  const [row] = await f.sql<{ id: string }>(
    'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
    [ALDER],
  );
  site = row?.id ?? '';
});

afterAll(async () => {
  await f.close();
});

describe('adding corrective actions', () => {
  it('lets managers and admins add them, open and audited', async () => {
    const { id } = await incident();
    for (const as of [MANAGER, ADMIN]) {
      const response = await addAction(id, { owner_id: f.caller(REPORTER).userId }, as);
      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        incident_id: id,
        status: 'open',
        owner_id: f.caller(REPORTER).userId,
        version: 1,
        completed_at: null,
      });
    }
    const audit = await f.sql<{ action: string }>(
      `SELECT action FROM audit_log WHERE entity_type = 'corrective_action'
         AND entity_id IN (SELECT id FROM corrective_actions WHERE incident_id = $1)`,
      [id],
    );
    expect(audit.map((a) => a.action)).toEqual(['action.created', 'action.created']);
  });

  it.each([REPORTER, VIEWER])('refuses %s with 403', async (as) => {
    const { id } = await incident();
    expect((await addAction(id, {}, as)).status).toBe(403);
  });

  it('rejects an owner from another tenant with 422', async () => {
    const { id } = await incident();
    const response = await addAction(id, { owner_id: f.caller('reporter@birch.example').userId });
    expect(response.status).toBe(422);
    expect(problem(response.body).errors?.[0]?.pointer).toBe('#/owner_id');
  });

  it('answers 404 for an unknown incident', async () => {
    expect((await addAction('00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});

describe('completing', () => {
  it('lets a reporter complete only the actions they own', async () => {
    const { id } = await incident();
    const mine = (await addAction(id, { owner_id: f.caller(REPORTER).userId })).body as ActionDto;
    const theirs = (await addAction(id, { owner_id: f.caller(REPORTER2).userId }))
      .body as ActionDto;
    const complete = async (action: ActionDto, as: string) =>
      f
        .http()
        .post(`/api/v1/actions/${action.id}/complete`)
        .set('Authorization', await f.auth(as))
        .send({ version: action.version });

    expect((await complete(theirs, REPORTER)).status).toBe(403);
    expect((await complete(mine, VIEWER)).status).toBe(403);
    const done = await complete(mine, REPORTER);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'done', version: 2, overdue: false });
    expect((done.body as ActionDto).completed_at).not.toBeNull();

    const again = await complete({ ...mine, version: 2 }, REPORTER);
    expect(again.status).toBe(409);
    expect(problem(again.body).detail).toBe('The corrective action is already done.');

    // Managers complete anyone's action.
    expect((await complete(theirs, MANAGER)).status).toBe(200);
  });

  it('rejects a stale version with 409', async () => {
    const { id } = await incident();
    const action = (await addAction(id)).body as ActionDto;
    const response = await f
      .http()
      .post(`/api/v1/actions/${action.id}/complete`)
      .set('Authorization', await f.auth(MANAGER))
      .send({ version: 7 });
    expect(response.status).toBe(409);
    expect(problem(response.body).type).toBe(problemTypeUri('conflict'));
  });
});

describe('changing', () => {
  it('starts, reopens and cancels an action, and keeps done and cancelled final', async () => {
    const { id } = await incident();
    let action = (await addAction(id)).body as ActionDto;
    const patch = async (body: Record<string, unknown>, status = 200) => {
      const response = await f
        .http()
        .patch(`/api/v1/actions/${action.id}`)
        .set('Authorization', await f.auth(MANAGER))
        .send({ version: action.version, ...body });
      expect(response.status, JSON.stringify(response.body)).toBe(status);
      if (status === 200) action = response.body as ActionDto;
      return response;
    };

    await patch({ status: 'in_progress', due_date: '2026-12-20' });
    expect(action).toMatchObject({ status: 'in_progress', due_date: '2026-12-20', version: 2 });
    await patch({ status: 'open' });
    await patch({ status: 'cancelled' });
    await patch({ status: 'open' }, 409);
    await patch({ status: 'done' }, 400);

    const audit = await f.sql<{ diff: Record<string, unknown> }>(
      `SELECT diff FROM audit_log WHERE entity_id = $1 AND action = 'action.updated' ORDER BY id`,
      [action.id],
    );
    expect(audit.map((a) => a.diff)).toEqual([
      {
        status: { from: 'open', to: 'in_progress' },
        due_date: { from: '2026-12-10', to: '2026-12-20' },
      },
      { status: { from: 'in_progress', to: 'open' } },
      { status: { from: 'open', to: 'cancelled' } },
    ]);
  });

  it('rewrites, reassigns and unassigns an action, and records nothing for a no-op', async () => {
    const { id } = await incident();
    const action = (await addAction(id, { description: 'First draft.' })).body as ActionDto;
    const auth = await f.auth(MANAGER);
    const assigned = await f
      .http()
      .patch(`/api/v1/actions/${action.id}`)
      .set('Authorization', auth)
      .send({ version: 1, owner_id: f.caller(REPORTER).userId, description: null, title: 'Refit' })
      .expect(200);
    expect(assigned.body).toMatchObject({
      owner_id: f.caller(REPORTER).userId,
      description: null,
      title: 'Refit',
      version: 2,
    });

    const unassigned = await f
      .http()
      .patch(`/api/v1/actions/${action.id}`)
      .set('Authorization', auth)
      .send({ version: 2, owner_id: null })
      .expect(200);
    expect(unassigned.body).toMatchObject({ owner_id: null, version: 3 });

    const noop = await f
      .http()
      .patch(`/api/v1/actions/${action.id}`)
      .set('Authorization', auth)
      .send({ version: 3, status: 'open', title: 'Refit' })
      .expect(200);
    expect(noop.body).toMatchObject({ version: 3 });

    const foreignOwner = await f
      .http()
      .patch(`/api/v1/actions/${action.id}`)
      .set('Authorization', auth)
      .send({ version: 3, owner_id: f.caller('manager@birch.example').userId });
    expect(foreignOwner.status).toBe(422);
  });

  it('freezes the actions of a closed incident', async () => {
    let current = await incident();
    const action = (await addAction(current.id)).body as ActionDto;
    const auth = await f.auth(MANAGER);
    await f
      .http()
      .post(`/api/v1/actions/${action.id}/complete`)
      .set('Authorization', auth)
      .send({ version: 1 })
      .expect(200);
    for (const to of ['investigating', 'corrective_action', 'closed']) {
      const response = await f
        .http()
        .post(`/api/v1/incidents/${current.id}/transitions`)
        .set('Authorization', auth)
        .send({ to, version: current.version })
        .expect(200);
      current = response.body as { id: string; version: number };
    }

    expect((await addAction(current.id)).status).toBe(409);
    const edit = await f
      .http()
      .patch(`/api/v1/actions/${action.id}`)
      .set('Authorization', auth)
      .send({ version: 2, title: 'Too late' });
    expect(edit.status).toBe(409);
  });
});

describe('listing', () => {
  it("lists an incident's actions by due date", async () => {
    const { id } = await incident();
    await addAction(id, { title: 'Later', due_date: '2027-01-15' });
    await addAction(id, { title: 'Sooner', due_date: '2026-12-01' });
    const response = await f
      .http()
      .get(`/api/v1/incidents/${id}/actions`)
      .set('Authorization', await f.auth(VIEWER))
      .expect(200);
    expect((response.body as { items: ActionDto[] }).items.map((a) => a.title)).toEqual([
      'Sooner',
      'Later',
    ]);
  });

  it('finds my actions, and overdue ones, across incidents', async () => {
    const { id } = await incident();
    await addAction(id, {
      title: 'Mine, overdue',
      owner_id: f.caller(REPORTER2).userId,
      due_date: '2020-01-01',
    });
    await addAction(id, {
      title: 'Mine, later',
      owner_id: f.caller(REPORTER2).userId,
      due_date: '2099-01-01',
    });
    const auth = await f.auth(REPORTER2);
    const list = async (query: Record<string, string>) =>
      (
        (await f.http().get('/api/v1/actions').query(query).set('Authorization', auth).expect(200))
          .body as { items: ActionDto[] }
      ).items;

    const mine = await list({ mine: 'true', limit: '100' });
    expect(mine.every((a) => a.owner_id === f.caller(REPORTER2).userId)).toBe(true);
    expect(mine.map((a) => a.title)).toEqual(
      expect.arrayContaining(['Mine, overdue', 'Mine, later']),
    );

    const overdue = await list({ overdue: 'true', limit: '100' });
    expect(overdue.length).toBeGreaterThan(0);
    expect(overdue.every((a) => a.overdue)).toBe(true);
    expect(overdue.map((a) => a.title)).toContain('Mine, overdue');
  });

  it('finds nothing as mine for a caller without a profile, and splits on overdue', async () => {
    const stranger = await bearer({ tenantId: ALDER, roles: ['viewer'] });
    const mine = await f
      .http()
      .get('/api/v1/actions')
      .query({ mine: 'true' })
      .set('Authorization', stranger)
      .expect(200);
    expect((mine.body as { items: unknown[] }).items).toEqual([]);

    const auth = await f.auth(VIEWER);
    const count = async (overdue: string) =>
      (
        (
          await f
            .http()
            .get('/api/v1/actions')
            .query({ overdue, limit: '100' })
            .set('Authorization', auth)
            .expect(200)
        ).body as { items: ActionDto[] }
      ).items;
    const [overdue, notOverdue] = await Promise.all([count('true'), count('false')]);
    expect(notOverdue.every((a) => !a.overdue)).toBe(true);
    const [{ total } = { total: 0 }] = await f.sql<{ total: number }>(
      'SELECT count(*)::int AS total FROM corrective_actions WHERE tenant_id = $1',
      [ALDER],
    );
    expect(overdue.length + notOverdue.length).toBe(total);
  });

  it('pages through all actions by due date without gaps or repeats', async () => {
    const auth = await f.auth(VIEWER);
    const [{ count } = { count: 0 }] = await f.sql<{ count: number }>(
      'SELECT count(*)::int AS count FROM corrective_actions WHERE tenant_id = $1',
      [ALDER],
    );
    const seen: ActionDto[] = [];
    let cursor: string | null = null;
    do {
      const page = (
        await f
          .http()
          .get('/api/v1/actions')
          .query({ limit: 3, ...(cursor === null ? {} : { cursor }) })
          .set('Authorization', auth)
          .expect(200)
      ).body as { items: ActionDto[]; next_cursor: string | null };
      seen.push(...page.items);
      cursor = page.next_cursor;
    } while (cursor !== null);

    expect(new Set(seen.map((a) => a.id)).size).toBe(count);
    const dates = seen.map((a) => a.due_date);
    expect(dates).toEqual([...dates].sort());
  });
});
