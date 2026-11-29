import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { Public, RequireCapability } from '../src/auth/access-policy.js';
import { ProblemException } from '../src/common/problem/problem.exception.js';
import { ExportRateLimit, UploadRateLimit } from '../src/throttling/request-throttler.guard.js';
import { FakeDataSource } from './support/fake-data-source.js';
import { createTestApp } from './support/test-app.js';
import { ALDER, BIRCH, bearer } from './support/tokens.js';

@Public()
@Controller('test-throttle')
class PublicController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@RequireCapability('read')
@Controller('test-throttle-user')
class UserController {
  @Get('a')
  a() {
    return { route: 'a' };
  }

  @Get('b')
  b() {
    return { route: 'b' };
  }

  @Get('export')
  @RequireCapability('export:csv')
  exportCsv() {
    return { route: 'export' };
  }

  @Get('limited-export')
  @ExportRateLimit()
  limitedExport() {
    return { route: 'limited-export' };
  }

  @Get('limited-upload')
  @UploadRateLimit()
  limitedUpload() {
    return { route: 'limited-upload' };
  }
}

@Module({ controllers: [PublicController, UserController] })
class ThrottledModule {}

const LIMITED = problemTypeUri('rate-limited');

describe('rate limiting', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(
    ipLimit: number,
    userLimit: number,
    routeLimits: Readonly<Record<string, string>> = {},
  ) {
    app = await createTestApp({
      imports: [ThrottledModule],
      // Authenticated requests open a tenant transaction; the fake database accepts them.
      database: new FakeDataSource(),
      env: {
        RATE_LIMIT_IP_MAX_REQUESTS: String(ipLimit),
        RATE_LIMIT_USER_MAX_REQUESTS: String(userLimit),
        RATE_LIMIT_WINDOW_SECONDS: '60',
        ...routeLimits,
      },
    });
    return request(app.getHttpServer());
  }

  it('answers 429 with a rate-limited problem and Retry-After once the IP limit is exceeded', async () => {
    const http = await start(2, 100);

    await http.get('/api/v1/test-throttle').expect(200);
    await http.get('/api/v1/test-throttle').expect(200);
    const limited = await http.get('/api/v1/test-throttle').expect(429);

    expect(limited.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(problemDetailsSchema.parse(limited.body).type).toBe(LIMITED);
    const retryAfter = Number(limited.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(limited.headers['retry-after-ip']).toBe(limited.headers['retry-after']);
  });

  it('counts requests without a valid token against the IP, before answering 401', async () => {
    const http = await start(2, 100);

    await http.get('/api/v1/test-throttle-user/a').expect(401);
    await http
      .get('/api/v1/test-throttle-user/a')
      .set('Authorization', 'Bearer forged')
      .expect(401);
    const limited = await http.get('/api/v1/test-throttle-user/a').expect(429);

    expect(problemDetailsSchema.parse(limited.body).type).toBe(LIMITED);
  });

  it('counts requests that end in 403 too', async () => {
    const http = await start(100, 2);
    const viewer = await bearer({ roles: ['viewer'] });

    await http.get('/api/v1/test-throttle-user/export').set('Authorization', viewer).expect(403);
    await http.get('/api/v1/test-throttle-user/export').set('Authorization', viewer).expect(403);
    await http.get('/api/v1/test-throttle-user/export').set('Authorization', viewer).expect(429);
  });

  it('limits each user separately, keyed on tenant and subject', async () => {
    const http = await start(100, 2);
    const sub = '11111111-2222-4333-8444-555555555555';
    const alderUser = await bearer({ sub, tenantId: ALDER });
    const sameSubInBirch = await bearer({ sub, tenantId: BIRCH });
    const otherAlderUser = await bearer({ tenantId: ALDER });

    await http.get('/api/v1/test-throttle-user/a').set('Authorization', alderUser).expect(200);
    const first = await http.get('/api/v1/test-throttle-user/a').set('Authorization', alderUser);
    expect(first.status).toBe(200);
    expect(first.headers['x-ratelimit-remaining-user']).toBe('0');
    const limited = await http.get('/api/v1/test-throttle-user/a').set('Authorization', alderUser);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after-user']).toBe(limited.headers['retry-after']);

    // Same client IP, other users: their own budgets.
    await http.get('/api/v1/test-throttle-user/a').set('Authorization', otherAlderUser).expect(200);
    await http.get('/api/v1/test-throttle-user/a').set('Authorization', sameSubInBirch).expect(200);
  });

  it('keeps one budget per user across all routes', async () => {
    const http = await start(100, 2);
    const user = await bearer();

    await http.get('/api/v1/test-throttle-user/a').set('Authorization', user).expect(200);
    await http.get('/api/v1/test-throttle-user/b').set('Authorization', user).expect(200);
    await http.get('/api/v1/test-throttle-user/a').set('Authorization', user).expect(429);
    await http.get('/api/v1/test-throttle-user/b').set('Authorization', user).expect(429);
  });

  it('applies the IP limit to authenticated requests as well', async () => {
    const http = await start(2, 100);

    await http
      .get('/api/v1/test-throttle-user/a')
      .set('Authorization', await bearer())
      .expect(200);
    await http
      .get('/api/v1/test-throttle-user/a')
      .set('Authorization', await bearer())
      .expect(200);
    await http
      .get('/api/v1/test-throttle-user/a')
      .set('Authorization', await bearer())
      .expect(429);
  });

  it('gives export and upload routes their own small budgets, on top of the user limit', async () => {
    const http = await start(100, 100, {
      RATE_LIMIT_EXPORT_MAX_REQUESTS: '1',
      RATE_LIMIT_UPLOAD_MAX_REQUESTS: '2',
    });
    const user = await bearer();
    const get = (path: string) =>
      http.get(`/api/v1/test-throttle-user/${path}`).set('Authorization', user);

    await get('limited-export').expect(200);
    const exportLimited = await get('limited-export').expect(429);
    expect(problemDetailsSchema.parse(exportLimited.body).type).toBe(LIMITED);
    expect(exportLimited.headers['retry-after-export']).toBe(exportLimited.headers['retry-after']);

    // The upload budget is separate from the export one.
    await get('limited-upload').expect(200);
    const last = await get('limited-upload').expect(200);
    expect(last.headers['x-ratelimit-remaining-upload']).toBe('0');
    const uploadLimited = await get('limited-upload').expect(429);
    expect(uploadLimited.headers['retry-after-upload']).toBe(uploadLimited.headers['retry-after']);

    // Other routes keep the user's general budget, and do not count against the small ones.
    const other = await get('a').expect(200);
    expect(other.headers['x-ratelimit-limit-upload']).toBeUndefined();
    expect(other.headers['x-ratelimit-limit-export']).toBeUndefined();
  });

  it('counts each user separately on the small budgets too', async () => {
    const http = await start(100, 100, { RATE_LIMIT_UPLOAD_MAX_REQUESTS: '1' });
    const first = await bearer();
    const second = await bearer();

    await http
      .get('/api/v1/test-throttle-user/limited-upload')
      .set('Authorization', first)
      .expect(200);
    await http
      .get('/api/v1/test-throttle-user/limited-upload')
      .set('Authorization', first)
      .expect(429);
    await http
      .get('/api/v1/test-throttle-user/limited-upload')
      .set('Authorization', second)
      .expect(200);
  });

  it('never throttles health probes', async () => {
    const http = await start(1, 1);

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
