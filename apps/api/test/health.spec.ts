import type { NestExpressApplication } from '@nestjs/platform-express';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { FakeDataSource } from './support/fake-data-source.js';
import { createTestApp } from './support/test-app.js';

const redisUp = { ping: () => Promise.resolve('PONG' as const) };

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

describe('readiness', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function ready(database: FakeDataSource, redis = redisUp) {
    app = await createTestApp({ redis, database });
    return request(app.getHttpServer()).get('/api/v1/health/ready');
  }

  it('is ok when Redis answers PING and Postgres answers SELECT 1', async () => {
    const database = new FakeDataSource();
    const response = await ready(database);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ok',
      info: {
        redis: { status: 'up' },
        postgres: { status: 'up', responseTime: expect.any(Number) as number },
      },
      error: {},
      details: expect.objectContaining({ redis: { status: 'up' } }) as object,
    });
    expect(database.queries.map((q) => q.sql)).toEqual(['SELECT 1']);
  });

  it('connects to Postgres on first use, once', async () => {
    const database = new FakeDataSource();
    database.isInitialized = false;
    app = await createTestApp({ redis: redisUp, database });
    expect(database.initializeCalls).toBe(0);

    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);

    expect(database.initializeCalls).toBe(1);
  });

  it('returns a 503 problem listing the failed check when Redis is unreachable', async () => {
    const response = await ready(new FakeDataSource(), {
      ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.7:6379')),
    });

    expect(response.status).toBe(503);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    const problem = problemDetailsSchema.parse(response.body);
    expect(problem.type).toBe(problemTypeUri('service-unavailable'));
    expect(problem.checks).toMatchObject({
      redis: { status: 'down', message: 'unreachable' },
      postgres: { status: 'up' },
    });
    // The failure stays generic: no addresses or driver messages reach the client.
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.7');
  });

  it('is not ready when Postgres cannot be reached', async () => {
    const response = await ready(
      new FakeDataSource({
        failToConnect: pgError('connect ECONNREFUSED 10.0.0.8:5432', 'ECONNREFUSED'),
      }),
    );

    expect(response.status).toBe(503);
    const problem = problemDetailsSchema.parse(response.body);
    expect(problem.checks).toEqual({
      redis: { status: 'up' },
      postgres: { status: 'down', message: 'unreachable' },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/10\.0\.0\.8|ECONNREFUSED/);
  });

  it('is not ready when the ping fails, without exposing the driver error', async () => {
    const response = await ready(
      new FakeDataSource({
        query: () =>
          Promise.reject(pgError('terminating connection due to administrator command', '57P01')),
      }),
    );

    expect(response.status).toBe(503);
    const problem = problemDetailsSchema.parse(response.body);
    expect(problem.checks).toMatchObject({ postgres: { status: 'down', message: 'unreachable' } });
    expect(problem.checks?.postgres).not.toHaveProperty('code');
    expect(JSON.stringify(response.body)).not.toMatch(/administrator|57P01/);
  });

  it('is not ready when Postgres does not answer within the ping timeout', async () => {
    const response = await ready(
      new FakeDataSource({ query: () => new Promise<never>(() => undefined) }),
    );

    expect(response.status).toBe(503);
    expect(problemDetailsSchema.parse(response.body).checks).toMatchObject({
      postgres: { status: 'down', message: 'unreachable' },
    });
  });

  it('keeps liveness independent of dependencies', async () => {
    app = await createTestApp({
      redis: { ping: () => Promise.reject(new Error('down')) },
      database: new FakeDataSource({ failToConnect: new Error('down') }),
    });
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  });
});
