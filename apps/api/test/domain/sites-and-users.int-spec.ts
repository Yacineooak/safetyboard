import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SiteDto } from '../../src/sites/sites.schemas.js';
import { bearer } from '../support/tokens.js';
import { ALDER, startDomainApp, type DomainFixture } from '../support/domain-app.js';

/* Sites, the member list and GET /me on PostgreSQL as safetyboard_app. */

let f: DomainFixture;

const ADMIN = 'admin@alder.example';
const MANAGER = 'manager@alder.example';
const VIEWER = 'viewer@alder.example';

const problem = (body: unknown) => problemDetailsSchema.parse(body);

async function createSite(name: string, as = ADMIN) {
  return f
    .http()
    .post('/api/v1/sites')
    .set('Authorization', await f.auth(as))
    .send({ name, address: '1 Synthetic Way' });
}

beforeAll(async () => {
  f = await startDomainApp();
});

afterAll(async () => {
  await f.close();
});

describe('sites', () => {
  it('lists the tenant sites by name and searches them', async () => {
    const auth = await f.auth(VIEWER);
    const all = (await f.http().get('/api/v1/sites').set('Authorization', auth).expect(200))
      .body as { items: SiteDto[]; next_cursor: string | null };
    expect(all.items.map((s) => s.name)).toEqual([
      'Materials Test Lab',
      'North Assembly Hall',
      'Riverside Warehouse',
    ]);
    expect(all.next_cursor).toBeNull();

    const found = await f
      .http()
      .get('/api/v1/sites')
      .query({ q: 'warehouse' })
      .set('Authorization', auth)
      .expect(200);
    expect((found.body as { items: SiteDto[] }).items.map((s) => s.name)).toEqual([
      'Riverside Warehouse',
    ]);
  });

  it('lets only admins create, rename and delete, with an audit entry each', async () => {
    expect((await createSite('Paint Shop', MANAGER)).status).toBe(403);
    const created = await createSite('  Paint Shop ');
    expect(created.status).toBe(201);
    const site = created.body as SiteDto;
    expect(site).toMatchObject({ name: 'Paint Shop', address: '1 Synthetic Way' });

    const auth = await f.auth(ADMIN);
    const renamed = await f
      .http()
      .patch(`/api/v1/sites/${site.id}`)
      .set('Authorization', auth)
      .send({ name: 'Paint & Finish Shop' })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'Paint & Finish Shop' });

    await f.http().delete(`/api/v1/sites/${site.id}`).set('Authorization', auth).expect(204);
    await f.http().get(`/api/v1/sites/${site.id}`).set('Authorization', auth).expect(404);

    const audit = await f.sql<{ action: string; diff: unknown }>(
      'SELECT action, diff FROM audit_log WHERE entity_id = $1 ORDER BY id',
      [site.id],
    );
    expect(audit).toEqual([
      {
        action: 'site.created',
        diff: { created: { name: 'Paint Shop', address: '1 Synthetic Way' } },
      },
      { action: 'site.updated', diff: { name: { from: 'Paint Shop', to: 'Paint & Finish Shop' } } },
      {
        action: 'site.deleted',
        diff: { deleted: { name: 'Paint & Finish Shop', address: '1 Synthetic Way' } },
      },
    ]);
  });

  it('rejects a duplicate name, whatever its case, with 409', async () => {
    const response = await createSite('riverside WAREHOUSE');
    expect(response.status).toBe(409);
    expect(problem(response.body)).toMatchObject({
      type: problemTypeUri('conflict'),
      detail: 'A site with this name already exists.',
    });

    const other = (await createSite('Boiler House')).body as SiteDto;
    const rename = await f
      .http()
      .patch(`/api/v1/sites/${other.id}`)
      .set('Authorization', await f.auth(ADMIN))
      .send({ name: 'Riverside Warehouse' });
    expect(rename.status).toBe(409);
  });

  it('refuses to delete a site that has incidents', async () => {
    const [row] = await f.sql<{ site_id: string }>(
      'SELECT site_id FROM incidents WHERE tenant_id = $1 LIMIT 1',
      [ALDER],
    );
    const response = await f
      .http()
      .delete(`/api/v1/sites/${row?.site_id ?? ''}`)
      .set('Authorization', await f.auth(ADMIN));
    expect(response.status).toBe(409);
    expect(problem(response.body).detail).toBe(
      'The site still has incidents and cannot be deleted.',
    );
  });

  it('creates a site without an address, sets one later, and skips no-op updates', async () => {
    const auth = await f.auth(ADMIN);
    const created = await f
      .http()
      .post('/api/v1/sites')
      .set('Authorization', auth)
      .send({ name: 'Cold Store' })
      .expect(201);
    const site = created.body as SiteDto;
    expect(site.address).toBeNull();

    const addressed = await f
      .http()
      .patch(`/api/v1/sites/${site.id}`)
      .set('Authorization', auth)
      .send({ address: '9 Synthetic Quay' })
      .expect(200);
    expect(addressed.body).toMatchObject({ name: 'Cold Store', address: '9 Synthetic Quay' });

    await f
      .http()
      .patch(`/api/v1/sites/${site.id}`)
      .set('Authorization', auth)
      .send({ name: 'Cold Store' })
      .expect(200);
    const audit = await f.sql<{ action: string }>(
      'SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id',
      [site.id],
    );
    expect(audit.map((a) => a.action)).toEqual(['site.created', 'site.updated']);
  });

  it('rejects an empty update with 400', async () => {
    const [row] = await f.sql<{ id: string }>('SELECT id FROM sites WHERE tenant_id = $1 LIMIT 1', [
      ALDER,
    ]);
    await f
      .http()
      .patch(`/api/v1/sites/${row?.id ?? ''}`)
      .set('Authorization', await f.auth(ADMIN))
      .send({})
      .expect(400);
  });
});

describe('members and the caller', () => {
  it('lists the tenant members by name, without emails', async () => {
    const response = await f
      .http()
      .get('/api/v1/users')
      .set('Authorization', await f.auth(VIEWER))
      .expect(200);
    const items = (response.body as { items: Record<string, unknown>[] }).items;
    const alder = [...f.callers.values()].filter((c) => c.tenantId === ALDER);

    expect(items.map((u) => u.id).sort()).toEqual(alder.map((c) => c.userId).sort());
    expect(items.every((u) => !('email' in u))).toBe(true);
  });

  it("GET /me returns the caller's users.id", async () => {
    const response = await f
      .http()
      .get('/api/v1/me')
      .set('Authorization', await f.auth(MANAGER))
      .expect(200);
    expect(response.body).toMatchObject({ user_id: f.caller(MANAGER).userId, roles: ['manager'] });
  });

  it('treats a valid token without a profile in the tenant as a member of nothing', async () => {
    const stranger = await bearer({ tenantId: ALDER, roles: ['admin'] });

    const me = await f.http().get('/api/v1/me').set('Authorization', stranger).expect(200);
    expect(me.body).toMatchObject({ user_id: null });

    const write = await f
      .http()
      .post('/api/v1/sites')
      .set('Authorization', stranger)
      .send({ name: 'Ghost Site' });
    expect(write.status).toBe(403);
    expect(problem(write.body).detail).toBe('Your account has no profile in this tenant.');

    // Reading works, but no workflow move is offered: it would be refused.
    const [incident] = await f.sql<{ id: string }>(
      `SELECT id FROM incidents WHERE tenant_id = $1 AND status = 'reported' LIMIT 1`,
      [ALDER],
    );
    const detail = await f
      .http()
      .get(`/api/v1/incidents/${incident?.id ?? ''}`)
      .set('Authorization', stranger)
      .expect(200);
    expect(detail.body).toMatchObject({ status: 'reported', allowed_transitions: [] });
  });
});
