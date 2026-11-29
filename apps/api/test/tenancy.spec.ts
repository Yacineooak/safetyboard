import type { NestExpressApplication } from '@nestjs/platform-express';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { TenantScopeMissingError } from '../src/tenancy/tenant-context.js';
import { FakeDataSource } from './support/fake-data-source.js';
import {
  asTenant,
  capturedContexts,
  committedEffects,
  TenancyProbeModule,
} from './support/tenancy-probe.js';
import { createTestApp } from './support/test-app.js';
import { bearer } from './support/tokens.js';

const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const BIRCH = '5de35dab-80d5-4903-85bc-3be5d3c93421';
const SET_TENANT = `SELECT set_config('app.tenant_id', $1, true)`;

describe('tenant transaction per request', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(database: FakeDataSource) {
    app = await createTestApp({ database, imports: [TenancyProbeModule] });
    return request(app.getHttpServer());
  }

  it('sets app.tenant_id first, runs the handler in the same transaction and commits', async () => {
    const database = new FakeDataSource({
      query: (sql) => Promise.resolve(sql.includes('current_setting') ? [{ setting: ALDER }] : []),
    });
    const http = await start(database);

    const response = await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ tenantId: ALDER, setting: ALDER });
    expect(database.queries).toEqual([
      { sql: SET_TENANT, parameters: [ALDER], transaction: 0 },
      expect.objectContaining({ transaction: 0 }),
    ]);
    expect(database.outcomes).toEqual(['committed']);
    expect(database.checkedOut).toBe(0);
  });

  it('takes the tenant from the token only, whatever headers say', async () => {
    const database = new FakeDataSource();
    const http = await start(database);

    await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER))
      .set('X-Tenant-Id', BIRCH)
      .set('Tenant-Id', BIRCH)
      .expect(200);

    expect(database.queries[0]).toEqual({ sql: SET_TENANT, parameters: [ALDER], transaction: 0 });
  });

  it('opens one transaction per request, each scoped to its own tenant', async () => {
    const database = new FakeDataSource();
    const http = await start(database);

    await Promise.all([
      http
        .get('/api/v1/test-tenancy/setting')
        .set('Authorization', await asTenant(ALDER))
        .expect(200),
      http
        .get('/api/v1/test-tenancy/setting')
        .set('Authorization', await asTenant(BIRCH))
        .expect(200),
    ]);

    const tenantByTransaction = database.queries
      .filter((q) => q.sql === SET_TENANT)
      .map((q) => q.parameters?.[0]);
    expect(tenantByTransaction.sort()).toEqual([BIRCH, ALDER].sort());
    expect(database.outcomes).toEqual(['committed', 'committed']);
  });

  it('rolls back when the handler fails, and still returns the handler problem', async () => {
    const database = new FakeDataSource({
      query: (sql) =>
        sql.includes('current_setting')
          ? Promise.reject(new Error('relation does not exist'))
          : Promise.resolve([]),
    });
    const http = await start(database);

    const response = await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER));

    expect(response.status).toBe(500);
    expect(database.outcomes).toEqual(['rolled back']);
    expect(database.checkedOut).toBe(0);
  });

  it('rolls back and reports a server error when COMMIT fails', async () => {
    const database = new FakeDataSource({ failToCommit: new Error('could not serialize access') });
    const http = await start(database);

    const response = await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER));

    // A failed commit is not an outage: the request itself failed.
    expect(response.status).toBe(500);
    expect(database.outcomes).toEqual(['rolled back']);
    expect(database.checkedOut).toBe(0);
  });

  it('does not open a transaction for requests without a tenant', async () => {
    const database = new FakeDataSource();
    const http = await start(database);

    await http.get('/api/v1/health/live').expect(200);

    expect(database.queries).toEqual([]);
    expect(database.outcomes).toEqual([]);
  });

  it('opens no transaction for a token without a valid tenant', async () => {
    const database = new FakeDataSource();
    const http = await start(database);

    await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await bearer({ tenantId: 'alder-works', roles: ['admin'] }))
      .expect(401);

    expect(database.queries).toEqual([]);
    expect(database.outcomes).toEqual([]);
  });

  it('fails closed when tenant data is used without a tenant', async () => {
    const database = new FakeDataSource();
    const http = await start(database);

    const response = await http.get('/api/v1/test-tenancy/public-sites');

    expect(response.status).toBe(500);
    expect(problemDetailsSchema.parse(response.body).type).toBe(problemTypeUri('internal-error'));
    expect(database.queries).toEqual([]);
  });

  it('answers 503 when the database cannot be reached', async () => {
    const http = await start(
      new FakeDataSource({ failToConnect: new Error('connect ECONNREFUSED 10.0.0.9:5432') }),
    );

    const response = await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER));

    expect(response.status).toBe(503);
    expect(problemDetailsSchema.parse(response.body).type).toBe(
      problemTypeUri('service-unavailable'),
    );
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.9');
  });

  it('answers 503 when no transaction can be started, and returns the connection', async () => {
    const database = new FakeDataSource({
      failToBegin: new Error('Connection terminated unexpectedly'),
    });
    const http = await start(database);

    const response = await http
      .get('/api/v1/test-tenancy/setting')
      .set('Authorization', await asTenant(ALDER));

    expect(response.status).toBe(503);
    expect(database.queries).toEqual([]);
    expect(database.checkedOut).toBe(0);
  });

  it('lets an opted-out route open its own short transactions, bound to the request', async () => {
    const database = new FakeDataSource({
      query: (sql) => Promise.resolve(sql.includes('current_setting') ? [{ setting: ALDER }] : []),
    });
    const http = await start(database);

    const response = await http
      .get('/api/v1/test-tenancy/outside')
      .set('Authorization', await asTenant(ALDER))
      .expect(200);

    expect(response.body).toEqual({ inside: [ALDER, ALDER], between: false });
    expect(database.outcomes).toEqual(['committed', 'committed']);
    expect(database.queries.filter((q) => q.sql === SET_TENANT)).toEqual([
      { sql: SET_TENANT, parameters: [ALDER], transaction: 0 },
      { sql: SET_TENANT, parameters: [ALDER], transaction: 1 },
    ]);
  });

  it('refuses a tenant transaction for a request without a tenant', async () => {
    const http = await start(new FakeDataSource());
    await http.get('/api/v1/test-tenancy/public-outside').expect(500);
  });

  it('runs after-commit effects once committed, in order, and never after a rollback', async () => {
    committedEffects.length = 0;
    const database = new FakeDataSource();
    const http = await start(database);
    const auth = await asTenant(ALDER);

    await http.get('/api/v1/test-tenancy/after-commit/ok').set('Authorization', auth).expect(200);
    await http
      .get('/api/v1/test-tenancy/after-commit/rollback')
      .set('Authorization', auth)
      .expect(409);
    // A failing effect is logged; the committed request still succeeds, later effects run.
    await http
      .get('/api/v1/test-tenancy/after-commit/failing-effect')
      .set('Authorization', auth)
      .expect(200);

    expect(committedEffects).toEqual(['first:ok', 'second:ok', 'first:failing-effect']);
    expect(database.outcomes).toEqual(['committed', 'rolled back', 'committed']);
  });

  it('runs no after-commit effect when COMMIT fails', async () => {
    committedEffects.length = 0;
    const http = await start(new FakeDataSource({ failToCommit: new Error('serialization') }));

    await http
      .get('/api/v1/test-tenancy/after-commit/ok')
      .set('Authorization', await asTenant(ALDER))
      .expect(500);
    expect(committedEffects).toEqual([]);
  });

  it('stops serving the transaction once the request has finished', async () => {
    capturedContexts.length = 0;
    const http = await start(new FakeDataSource());

    await http
      .get('/api/v1/test-tenancy/capture')
      .set('Authorization', await asTenant(ALDER))
      .expect(200);

    const [context] = capturedContexts;
    expect(context).toBeDefined();
    expect(() => context?.manager).toThrow(TenantScopeMissingError);
    expect(() => context?.tenantId).toThrow(TenantScopeMissingError);
  });
});
