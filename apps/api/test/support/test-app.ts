import { Writable } from 'node:stream';

import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorageService, type ThrottlerStorage } from '@nestjs/throttler';
import { getDataSourceToken } from '@nestjs/typeorm';

import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { parseEnv } from '../../src/config/env.js';
import { REDIS_CLIENT } from '../../src/redis/redis.module.js';
import { RedisThrottlerStorage } from '../../src/throttling/redis-throttler.storage.js';
import { FakeDataSource } from './fake-data-source.js';

export interface TestAppOptions {
  /** Environment overrides on top of a minimal valid test environment. */
  readonly env?: Readonly<Record<string, string>>;
  /** Stand-in for the ioredis client (only `ping` is used outside the throttler). */
  readonly redis?: { ping(): Promise<'PONG'> };
  /**
   * The TypeORM data source. Defaults to a fake that cannot connect, so no test opens a socket
   * by accident; `'real'` keeps the data source built from `DATABASE_URL` (integration tests).
   */
  readonly database?: FakeDataSource | 'real';
  /** Throttler storage; defaults to the library's in-memory implementation. */
  readonly throttlerStorage?: ThrottlerStorage;
  /** Extra modules, typically exposing test-only controllers. */
  readonly imports?: readonly Type[];
  /** Receives every log line as a parsed JSON object. */
  readonly logs?: Record<string, unknown>[];
  /** Runs before `app.init()`, for setup that registers routes (Swagger UI). */
  readonly beforeInit?: (app: NestExpressApplication) => void;
}

/**
 * Builds the real application (filters, pipes, guards, middleware and routing conventions) with
 * external dependencies replaced, so HTTP tests exercise exactly what production serves.
 */
export async function createTestApp(options: TestAppOptions = {}): Promise<NestExpressApplication> {
  const config = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: options.logs ? 'info' : 'silent',
    // Never contacted: both clients are lazy, and tests replace them or never issue commands.
    DATABASE_URL: 'postgres://safetyboard_app@127.0.0.1:5439/safetyboard',
    REDIS_URL: 'redis://127.0.0.1:6390',
    ...options.env,
  });

  const logDestination = options.logs
    ? new Writable({
        write(chunk: Buffer, _encoding, done) {
          for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
            options.logs?.push(JSON.parse(line) as Record<string, unknown>);
          }
          done();
        },
      })
    : undefined;

  let builder = Test.createTestingModule({
    imports: [
      AppModule.register(config, logDestination ? { logDestination } : {}),
      ...(options.imports ?? []),
    ],
  })
    .overrideProvider(RedisThrottlerStorage)
    .useValue(options.throttlerStorage ?? new ThrottlerStorageService());
  if (options.redis) {
    builder = builder.overrideProvider(REDIS_CLIENT).useValue(options.redis);
  }
  if (options.database !== 'real') {
    const database =
      options.database ??
      new FakeDataSource({ failToConnect: new Error('connect ECONNREFUSED 127.0.0.1:5439') });
    builder = builder.overrideProvider(getDataSourceToken()).useValue(database);
  }

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureApp(app, config);
  options.beforeInit?.(app);
  await app.init();
  return app;
}
