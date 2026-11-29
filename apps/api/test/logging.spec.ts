import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Public } from '../src/auth/access-policy.js';
import { createPinoHttpOptions } from '../src/common/logging/logger.options.js';
import type { AppConfig } from '../src/config/env.js';
import { createTestApp } from './support/test-app.js';

@Public()
@Controller('test-logging')
class LoggedController {
  @Get()
  ok() {
    return { ok: true };
  }
}

@Module({ controllers: [LoggedController] })
class LoggedModule {}

/** pino writes asynchronously; wait until the request's completion line arrives. */
async function lineFor(
  logs: Record<string, unknown>[],
  requestId: string,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const line = logs.find((entry) => entry.request_id === requestId && 'res' in entry);
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`no completed-request log line for ${requestId}`);
}

describe('structured request logging', () => {
  const logs: Record<string, unknown>[] = [];
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [LoggedModule], logs });
  });

  beforeEach(() => {
    logs.length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  it('logs one JSON line per request with method, path, status, duration and request id', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging?email=person@example.com')
      .set('X-Request-Id', 'log-test-1')
      .expect(200);

    const line = await lineFor(logs, 'log-test-1');
    expect(line).toMatchObject({
      level: 'info',
      service: 'safetyboard-api',
      request_id: 'log-test-1',
      req: { method: 'GET', path: '/api/v1/test-logging' },
      res: { status: 200 },
    });
    expect(typeof line.duration_ms).toBe('number');
    expect(typeof line.time).toBe('string');
  });

  it('never logs credentials, cookies or query strings', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging?token=query-secret')
      .set('X-Request-Id', 'log-test-2')
      .set('Authorization', 'Bearer header-secret-token')
      .set('Cookie', 'session=cookie-secret')
      .expect(200);

    const serialized = JSON.stringify(await lineFor(logs, 'log-test-2'));
    for (const secret of ['query-secret', 'header-secret-token', 'cookie-secret', 'Bearer']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('logs client errors as warnings', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/does-not-exist')
      .set('X-Request-Id', 'log-test-3')
      .expect(404);

    expect(await lineFor(logs, 'log-test-3')).toMatchObject({
      level: 'warn',
      res: { status: 404 },
    });
  });

  it('does not log health probes', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'log-test-4')
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/test-logging')
      .set('X-Request-Id', 'log-test-5')
      .expect(200);

    await lineFor(logs, 'log-test-5');
    expect(logs.some((entry) => entry.request_id === 'log-test-4')).toBe(false);
  });
});

describe('the service field', () => {
  it('names the API by default, and the worker when it asks', () => {
    const config = { log: { level: 'info' } } as AppConfig;
    expect(createPinoHttpOptions(config).base).toEqual({ service: 'safetyboard-api' });
    expect(createPinoHttpOptions(config, 'safetyboard-worker').base).toEqual({
      service: 'safetyboard-worker',
    });
  });
});
