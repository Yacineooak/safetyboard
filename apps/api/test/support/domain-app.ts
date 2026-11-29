import type { NestExpressApplication } from '@nestjs/platform-express';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import request from 'supertest';

import { migrate, seed } from '../../src/db/admin.js';
import { DEMO_TENANTS } from '../../src/db/seed/demo-data.js';
import { startPostgres, withClient, type PostgresFixture } from './postgres.js';
import { REDIS_IMAGE } from './images.js';
import { startStorage, type StorageFixture } from './storage.js';
import { createTestApp } from './test-app.js';
import { bearer } from './tokens.js';

export const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
export const BIRCH = '5de35dab-80d5-4903-85bc-3be5d3c93421';

/** A seeded demo user: their token claims and their `users.id`. */
export interface DemoCaller {
  readonly email: string;
  readonly sub: string;
  readonly tenantId: string;
  readonly role: string;
  readonly userId: string;
}

export interface DomainFixture {
  readonly db: PostgresFixture;
  /** Present when started with `{ storage: true }`. */
  readonly storage: StorageFixture | undefined;
  /** Present when started with `{ redis: true }`; otherwise the app gets a fake Redis. */
  readonly redis: StartedRedisContainer | undefined;
  /** Settings pointing at these containers, for another process such as the worker. */
  readonly env: Readonly<Record<string, string>>;
  readonly app: NestExpressApplication;
  readonly callers: ReadonlyMap<string, DemoCaller>;
  /** The caller by email; throws for an unknown one. */
  caller(email: string): DemoCaller;
  /** `Authorization` header for a demo user, signed with the test key. */
  auth(email: string): Promise<string>;
  http(): ReturnType<typeof request>;
  /** Runs SQL as the superuser, which bypasses RLS: for arranging and inspecting data only. */
  sql<Row>(text: string, values?: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
}

/**
 * PostgreSQL with the migrations and the demo seed, and the real application on it as
 * safetyboard_app. Tokens carry the seeded users' `sub`, tenant and role, as Keycloak's do.
 */
export async function startDomainApp(
  options: {
    readonly storage?: boolean;
    readonly redis?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    /** Receives every log line; the app must then be the first one its test file creates. */
    readonly logs?: Record<string, unknown>[];
  } = {},
): Promise<DomainFixture> {
  const [db, storage, redis] = await Promise.all([
    startPostgres(),
    options.storage === true ? startStorage() : Promise.resolve(undefined),
    options.redis === true ? new RedisContainer(REDIS_IMAGE).start() : Promise.resolve(undefined),
  ]);
  await migrate(db.ownerUrl);
  await seed(db.ownerUrl);

  const sql = <Row>(text: string, values?: unknown[]) =>
    withClient(db.superuserUrl, async (client) => (await client.query(text, values)).rows as Row[]);

  const ids = new Map(
    (await sql<{ keycloak_sub: string; id: string }>('SELECT keycloak_sub, id FROM users')).map(
      (row) => [row.keycloak_sub, row.id],
    ),
  );
  const callers = new Map<string, DemoCaller>();
  for (const tenant of DEMO_TENANTS) {
    for (const user of tenant.users) {
      callers.set(user.email, {
        email: user.email,
        sub: user.keycloakSub,
        tenantId: tenant.id,
        role: user.role,
        userId: ids.get(user.keycloakSub) ?? '',
      });
    }
  }

  const env: Record<string, string> = {
    DATABASE_URL: db.appUrl,
    DATABASE_POOL_MAX: '5',
    RATE_LIMIT_IP_MAX_REQUESTS: '100000',
    RATE_LIMIT_USER_MAX_REQUESTS: '100000',
    ...storage?.env,
    ...(redis === undefined ? {} : { REDIS_URL: redis.getConnectionUrl() }),
    ...options.env,
  };
  const app = await createTestApp({
    database: 'real',
    env,
    ...(options.logs === undefined ? {} : { logs: options.logs }),
    // Without a real Redis, live events are accepted and dropped.
    ...(redis === undefined
      ? {
          redis: {
            ping: () => Promise.resolve('PONG' as const),
            eval: () => Promise.resolve('0-0'),
          },
        }
      : {}),
  });

  const caller = (email: string): DemoCaller => {
    const found = callers.get(email);
    if (found === undefined) throw new Error(`unknown demo user ${email}`);
    return found;
  };

  return {
    db,
    storage,
    redis,
    env,
    app,
    callers,
    caller,
    auth: (email) => {
      const { sub, tenantId, role } = caller(email);
      return bearer({ sub, tenantId, roles: [role], expiresIn: 3600 });
    },
    http: () => request(app.getHttpServer()),
    sql,
    close: async () => {
      await app.close();
      await Promise.all([
        db.container.stop().catch(() => undefined),
        storage?.container.stop().catch(() => undefined),
        redis?.stop().catch(() => undefined),
      ]);
    },
  };
}
