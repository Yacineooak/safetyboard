import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { ProblemException } from '../src/common/problem/problem.exception.js';
import { createTestApp } from './support/test-app.js';

@Controller('test-throttle')
class ThrottledController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@Module({ controllers: [ThrottledController] })
class ThrottledModule {}

describe('rate limiting', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 429 with a rate-limited problem and Retry-After once the limit is exceeded', async () => {
    app = await createTestApp({
      imports: [ThrottledModule],
      env: { RATE_LIMIT_MAX_REQUESTS: '2', RATE_LIMIT_WINDOW_SECONDS: '60' },
    });
    const http = request(app.getHttpServer());

    await http.get('/api/v1/test-throttle').expect(200);
    await http.get('/api/v1/test-throttle').expect(200);
    const limited = await http.get('/api/v1/test-throttle').expect(429);

    expect(limited.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(problemDetailsSchema.parse(limited.body).type).toBe(problemTypeUri('rate-limited'));
    const retryAfter = Number(limited.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('never throttles health probes', async () => {
    app = await createTestApp({ env: { RATE_LIMIT_MAX_REQUESTS: '1' } });
    const http = request(app.getHttpServer());

    for (let i = 0; i < 5; i += 1) {
      await http.get('/api/v1/health/live').expect(200);
    }
  });

  it('fails closed with 503 when the shared counter is unavailable', async () => {
    const unavailable: ThrottlerStorage = {
      increment: () =>
        Promise.reject(
          new ProblemException('service-unavailable', 'Rate limiting is temporarily unavailable.'),
        ),
    };
    app = await createTestApp({ imports: [ThrottledModule], throttlerStorage: unavailable });

    const response = await request(app.getHttpServer()).get('/api/v1/test-throttle').expect(503);
    expect(problemDetailsSchema.parse(response.body).detail).toBe(
      'Rate limiting is temporarily unavailable.',
    );
  });
});
