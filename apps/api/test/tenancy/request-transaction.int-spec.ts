import type { NestExpressApplication } from '@nestjs/platform-express';
import { getDataSourceToken } from '@nestjs/typeorm';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrate, seed } from '../../src/db/admin.js';
import { startPostgres, withClient, type PostgresFixture } from '../support/postgres.js';
import { asTenant, TenancyProbeModule } from '../support/tenancy-probe.js';
import { createTestApp } from '../support/test-app.js';
import { bearer } from '../support/tokens.js';

/*
 * The request path end to end against PostgreSQL as safetyboard_app: access token →
 * authentication guard → tenant transaction interceptor → request-scoped TenantContext →
 * repository → RLS.
 */

const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const BIRCH = '5de35dab-80d5-4903-85bc-3be5d3c93421';

let db: PostgresFixture;
let app: NestExpressApplication;
let birchSite: string;

const http = () => request(app.getHttpServer());
const auth: Record<string, string> = {};
const as = (tenant: string) => auth[tenant] ?? '';
const get = (path: string, tenant: string) =>
  http().get(`/api/v1/test-tenancy${path}`).set('Authorization', as(tenant));

async function siteNamed(name: string): Promise<{ tenant_id: string } | undefined> {
  return withClient(db.superuserUrl, async (client) => {
    const result = await client.query<{ tenant_id: string }>(
      'SELECT tenant_id FROM sites WHERE name = $1',
      [name],
    );
    return result.rows[0];
  });
}

beforeAll(async () => {
  db = await startPostgres();
  await migrate(db.ownerUrl);
  await seed(db.ownerUrl);
  birchSite = await withClient(db.superuserUrl, async (client) => {
    const result = await client.query<{ id: string }>(
      `SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1`,
      [BIRCH],
    );
    return result.rows[0]?.id ?? '';
  });
  auth[ALDER] = await asTenant(ALDER);
  auth[BIRCH] = await asTenant(BIRCH);
  app = await createTestApp({
    database: 'real',
    env: { DATABASE_URL: db.appUrl, DATABASE_POOL_MAX: '3' },
    redis: { ping: () => Promise.resolve('PONG') },
    imports: [TenancyProbeModule],
  });
});

afterAll(async () => {
  await app.close();
  await db.container.stop().catch(() => undefined);
});

describe('requests against PostgreSQL', () => {
  it('reports ready once the runtime role can query', async () => {
    const response = await http().get('/api/v1/health/ready').expect(200);
    expect(response.body).toMatchObject({ info: { postgres: { status: 'up' } } });
  });

  it("run with the request's tenant as app.tenant_id", async () => {
    await get('/setting', ALDER).expect(200, { tenantId: ALDER, setting: ALDER });
    await get('/setting', BIRCH).expect(200, { tenantId: BIRCH, setting: BIRCH });
  });

  it("list only the request tenant's rows", async () => {
    const alder = await get('/sites', ALDER).expect(200);
    const birch = await get('/sites', BIRCH).expect(200);

    const names = (body: unknown) => (body as { name: string }[]).map((s) => s.name);
    const tenants = (body: unknown) =>
      new Set((body as { tenantId: string }[]).map((s) => s.tenantId));
    expect(names(alder.body)).toEqual([
      'Materials Test Lab',
      'North Assembly Hall',
      'Riverside Warehouse',
    ]);
    expect(tenants(alder.body)).toEqual(new Set([ALDER]));
    expect(names(birch.body)).toEqual(['Central Cross-Dock', 'Fleet Workshop', 'Harbour Depot']);
    expect(tenants(birch.body)).toEqual(new Set([BIRCH]));
  });

  it("answer 404 for another tenant's row, exactly as for a row that does not exist", async () => {
    const foreign = await get(`/sites/${birchSite}`, ALDER).expect(404);
    const missing = await get('/sites/00000000-0000-4000-8000-000000000000', ALDER).expect(404);

    expect(problemDetailsSchema.parse(foreign.body).type).toBe(problemTypeUri('not-found'));
    expect({ ...foreign.body, instance: undefined, request_id: undefined }).toEqual({
      ...missing.body,
      instance: undefined,
      request_id: undefined,
    });
    await get(`/sites/${birchSite}`, BIRCH).expect(200);
  });

  it('commit writes made by a successful request', async () => {
    const created = await http()
      .post('/api/v1/test-tenancy/sites')
      .set('Authorization', as(ALDER))
      .send({ name: 'Paint Shop' })
      .expect(201);

    await expect(siteNamed('Paint Shop')).resolves.toEqual({ tenant_id: ALDER });
    await get(`/sites/${(created.body as { id: string }).id}`, BIRCH).expect(404);
  });

  it('roll back every write when the handler fails afterwards', async () => {
    await http()
      .post('/api/v1/test-tenancy/sites')
      .set('Authorization', as(ALDER))
      .send({ name: 'Rolled Back Annex', failAfterWrite: true })
      .expect(409);

    await expect(siteNamed('Rolled Back Annex')).resolves.toBeUndefined();
  });

  it('cannot write into another tenant, and the failure reveals nothing', async () => {
    const response = await http()
      .post('/api/v1/test-tenancy/sites')
      .set('Authorization', as(ALDER))
      .send({ name: 'Smuggled Yard', tenantId: BIRCH })
      .expect(500);

    expect(problemDetailsSchema.parse(response.body).type).toBe(problemTypeUri('internal-error'));
    expect(JSON.stringify(response.body)).not.toMatch(/row-level|policy|violates/);
    await expect(siteNamed('Smuggled Yard')).resolves.toBeUndefined();
  });

  it("delete nothing when targeting another tenant's row", async () => {
    await http()
      .delete(`/api/v1/test-tenancy/sites/${birchSite}`)
      .set('Authorization', as(ALDER))
      .expect(200, { affected: 0 });
    await get(`/sites/${birchSite}`, BIRCH).expect(200);
  });

  it('keep concurrent requests for different tenants apart', async () => {
    const tenants = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? ALDER : BIRCH));
    const responses = await Promise.all(tenants.map((tenant) => get('/sites', tenant)));

    responses.forEach((response, i) => {
      expect(response.status).toBe(200);
      const owners = new Set((response.body as { tenantId: string }[]).map((s) => s.tenantId));
      expect(owners).toEqual(new Set([tenants[i]]));
    });
  });

  it('leave no tenant on the pooled connections afterwards', async () => {
    const dataSource = app.get<DataSource>(getDataSourceToken());
    // More checkouts than the pool holds (3), so every pooled connection is inspected.
    const settings = await Promise.all(
      Array.from({ length: 6 }, () =>
        dataSource.query<{ setting: string | null }[]>(
          `SELECT current_setting('app.tenant_id', true) AS setting, pg_sleep(0.02)`,
        ),
      ),
    );
    for (const [row] of settings) expect(row?.setting ?? '').toBe('');
  });

  it('refuse tenant data access for a request without a tenant', async () => {
    const response = await http().get('/api/v1/test-tenancy/public-sites').expect(500);
    expect(problemDetailsSchema.parse(response.body).type).toBe(problemTypeUri('internal-error'));
  });

  it.each([
    ['no tenant claim', null],
    ['a tenant slug', 'alder-works'],
    ['an injection attempt', `${ALDER}' OR '1'='1`],
  ])('reject a token carrying %s with 401', async (_label, tenantId) => {
    const response = await http()
      .get('/api/v1/test-tenancy/sites')
      .set('Authorization', await bearer({ tenantId, roles: ['admin'] }))
      .expect(401);
    expect(problemDetailsSchema.parse(response.body).type).toBe(problemTypeUri('unauthorized'));
  });
});

// Last: it stops the database for the rest of this file.
describe('when PostgreSQL goes away', () => {
  it('readiness reports it down and tenant requests fail with 503', async () => {
    await db.container.stop();

    const ready = await http().get('/api/v1/health/ready').expect(503);
    expect(problemDetailsSchema.parse(ready.body).checks).toMatchObject({
      postgres: { status: 'down', message: 'unreachable' },
    });

    const response = await get('/sites', ALDER).expect(503);
    expect(problemDetailsSchema.parse(response.body).type).toBe(
      problemTypeUri('service-unavailable'),
    );
  });
});
