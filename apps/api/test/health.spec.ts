import type { NestExpressApplication } from '@nestjs/platform-express';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestApp } from './support/test-app.js';

describe('readiness', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('is ok when Redis answers PING', async () => {
    app = await createTestApp({ redis: { ping: () => Promise.resolve('PONG') } });

    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      info: { redis: { status: 'up' } },
      error: {},
      details: { redis: { status: 'up' } },
    });
  });

  it('returns a 503 problem listing the failed check when Redis is unreachable', async () => {
    app = await createTestApp({
      redis: { ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.7:6379')) },
    });

    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);

    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    const problem = problemDetailsSchema.parse(response.body);
    expect(problem.type).toBe(problemTypeUri('service-unavailable'));
    expect(problem.checks).toEqual({ redis: { status: 'down', message: 'unreachable' } });
    // The failure stays generic: no addresses or driver messages reach the client.
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.7');
  });

  it('keeps liveness independent of dependencies', async () => {
    app = await createTestApp({ redis: { ping: () => Promise.reject(new Error('down')) } });
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  });
});
