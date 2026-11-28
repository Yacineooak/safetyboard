import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp } from './support/test-app.js';

describe('HTTP routing', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves liveness under the versioned prefix', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect('Content-Type', /application\/json/)
      .expect(200);

    expect(response.body).toEqual({ status: 'ok' });
  });

  it.each(['/health/live', '/api/health/live', '/api/v2/health/live'])(
    'does not serve %s',
    async (path) => {
      await request(app.getHttpServer()).get(path).expect(404);
    },
  );

  it('does not advertise the framework', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/live');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
