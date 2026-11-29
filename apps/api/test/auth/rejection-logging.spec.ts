import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { FakeDataSource } from '../support/fake-data-source.js';
import { createTestApp } from '../support/test-app.js';
import { signAccessToken } from '../support/tokens.js';

// nestjs-pino builds one pino-http instance per process, from the first application that asks
// for it. Log capture therefore needs the first application of its test file: this one.
const logs: Record<string, unknown>[] = [];
let app: NestExpressApplication;

beforeAll(async () => {
  app = await createTestApp({ database: new FakeDataSource(), logs });
});

afterAll(async () => {
  await app.close();
});

it('logs why a token was rejected, with the request id, never the token itself', async () => {
  const token = await signAccessToken({ claims: { aud: 'account' } });

  await request(app.getHttpServer())
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${token}`)
    .set('X-Request-Id', 'auth-log-1')
    .expect(401);

  await expect
    .poll(() => logs.find((line) => line.reason === 'audience'))
    .toMatchObject({
      request_id: 'auth-log-1',
      level: 'info',
      msg: 'Rejected an invalid access token',
    });
  const [, payload = '', signature = ''] = token.split('.');
  const serialized = JSON.stringify(logs);
  expect(serialized).not.toContain(payload);
  expect(serialized).not.toContain(signature);
});

it('does not log requests that simply carry no token', async () => {
  logs.length = 0;
  await request(app.getHttpServer())
    .get('/api/v1/me')
    .set('X-Request-Id', 'auth-log-2')
    .expect(401);

  await expect.poll(() => logs.some((line) => line.request_id === 'auth-log-2')).toBe(true);
  expect(logs.filter((line) => 'reason' in line)).toEqual([]);
});
