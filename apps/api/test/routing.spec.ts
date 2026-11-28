import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

describe('HTTP routing', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<INestApplication<App>>();
    configureApp(app);
    await app.init();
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
});
