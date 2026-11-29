import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProblemException } from '../src/common/problem/problem.exception.js';
import { createRedisClient } from '../src/redis/redis.module.js';
import { RedisThrottlerStorage } from '../src/throttling/redis-throttler.storage.js';
import { FakeDataSource } from './support/fake-data-source.js';
import { REDIS_IMAGE } from './support/images.js';
import { createTestApp } from './support/test-app.js';

let container: StartedRedisContainer;
let redis: Redis;
let storage: RedisThrottlerStorage;

beforeAll(async () => {
  container = await new RedisContainer(REDIS_IMAGE).start();
  redis = createRedisClient(container.getConnectionUrl());
  storage = new RedisThrottlerStorage(redis);
});

afterAll(async () => {
  await redis.quit();
  await container.stop();
});

beforeEach(async () => {
  await redis.flushdb();
});

const MINUTE = 60_000;

@Controller('test-throttle-redis')
class ThrottledRedisController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@Module({ controllers: [ThrottledRedisController] })
class ThrottledRedisModule {}

describe('RedisThrottlerStorage', () => {
  it('counts hits within a window and reports when it ends', async () => {
    const first = await storage.increment('client-a', MINUTE, 3, MINUTE, 'default');
    const second = await storage.increment('client-a', MINUTE, 3, MINUTE, 'default');

    expect(first).toMatchObject({ totalHits: 1, isBlocked: false, timeToBlockExpire: 0 });
    expect(second).toMatchObject({ totalHits: 2, isBlocked: false });
    expect(second.timeToExpire).toBeGreaterThan(55);
    expect(second.timeToExpire).toBeLessThanOrEqual(60);
  });

  it('blocks once the limit is exceeded and stops counting while blocked', async () => {
    for (let i = 0; i < 3; i += 1) {
      await storage.increment('client-b', MINUTE, 3, 30_000, 'default');
    }
    const exceeded = await storage.increment('client-b', MINUTE, 3, 30_000, 'default');
    const whileBlocked = await storage.increment('client-b', MINUTE, 3, 30_000, 'default');

    expect(exceeded).toMatchObject({ totalHits: 4, isBlocked: true });
    expect(exceeded.timeToBlockExpire).toBe(30);
    expect(whileBlocked).toMatchObject({ totalHits: 4, isBlocked: true });
  });

  it('reports the end of the window as the wait when no block duration is set', async () => {
    await storage.increment('client-c', MINUTE, 1, 0, 'default');
    const exceeded = await storage.increment('client-c', MINUTE, 1, 0, 'default');

    expect(exceeded.isBlocked).toBe(true);
    expect(exceeded.timeToBlockExpire).toBe(exceeded.timeToExpire);
  });

  it('starts a new window and lifts the block once they expire', async () => {
    await storage.increment('client-d', 300, 1, 300, 'default');
    expect((await storage.increment('client-d', 300, 1, 300, 'default')).isBlocked).toBe(true);

    // Wait on the condition (both keys gone), not on a fixed sleep.
    await vi.waitFor(
      async () => {
        expect(await redis.dbsize()).toBe(0);
      },
      { timeout: 5_000 },
    );

    expect(await storage.increment('client-d', 300, 1, 300, 'default')).toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });
  });

  it('keeps clients and named throttlers independent', async () => {
    await storage.increment('client-e', MINUTE, 1, MINUTE, 'default');
    await storage.increment('client-e', MINUTE, 1, MINUTE, 'default');

    expect((await storage.increment('client-f', MINUTE, 1, MINUTE, 'default')).isBlocked).toBe(
      false,
    );
    expect((await storage.increment('client-e', MINUTE, 1, MINUTE, 'export')).isBlocked).toBe(
      false,
    );
  });

  it('counts concurrent hits atomically', async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        storage.increment('client-g', MINUTE, 1_000, MINUTE, 'default'),
      ),
    );

    const hits = results.map((r) => r.totalHits).sort((a, b) => a - b);
    expect(hits).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('fails closed with a service-unavailable problem when Redis cannot be reached', async () => {
    const unreachable = createRedisClient('redis://127.0.0.1:1');
    try {
      const failure = new RedisThrottlerStorage(unreachable).increment(
        'x',
        MINUTE,
        1,
        MINUTE,
        'default',
      );
      await expect(failure).rejects.toBeInstanceOf(ProblemException);
      await expect(failure).rejects.toMatchObject({ slug: 'service-unavailable' });
    } finally {
      unreachable.disconnect();
    }
  });
});

describe('API against a real Redis', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    await redis.flushdb();
    app = await createTestApp({
      env: { REDIS_URL: container.getConnectionUrl(), RATE_LIMIT_MAX_REQUESTS: '2' },
      throttlerStorage: storage,
      // This suite is about Redis; PostgreSQL readiness has its own integration suite.
      database: new FakeDataSource(),
      imports: [ThrottledRedisModule],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports ready when Redis answers', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(response.body).toMatchObject({ status: 'ok', info: { redis: { status: 'up' } } });
  });

  it('enforces the limit through the shared Redis counter', async () => {
    const http = request(app.getHttpServer());

    await http.get('/api/v1/test-throttle-redis').expect(200);
    await http.get('/api/v1/test-throttle-redis').expect(200);
    await http.get('/api/v1/test-throttle-redis').expect(429);

    const keys = await redis.keys('safetyboard:throttle:*');
    expect(keys).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^safetyboard:throttle:\{default:.+\}:hits$/),
        expect.stringMatching(/^safetyboard:throttle:\{default:.+\}:block$/),
      ]),
    );
  });
});
