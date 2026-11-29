import { defineConfig } from 'vitest/config';

import { ignoreDecoratorMetadata } from './vitest.coverage.js';

const STRICT = { lines: 90, functions: 90, branches: 90, statements: 90 } as const;

/**
 * Files whose behaviour depends on PostgreSQL, Redis, object storage or SMTP: the domain
 * services, the worker and live events. vitest.config.ts excludes the same.
 */
const DOMAIN_SQL = [
  'src/{sites,incidents,actions,users,attachments,exports}/*.{controller,service}.ts',
  'src/storage/object-storage.ts',
  'src/users/current-actor.ts',
  'src/audit/audit-trail.ts',
  'src/common/pagination/keyset.ts',
  'src/common/idempotency/idempotency-store.ts',
  'src/incidents/incident-references.ts',
  'src/jobs/{bull,job-queues,job-processors,job-runner,tenant-directory,worker.module}.ts',
  'src/events/{event-bus,event-stream,events.controller,domain-events}.ts',
  'src/kpi/{kpi-aggregation,kpi.controller}.ts',
  'src/notifications/*.ts',
  'src/exports/export-builder.ts',
];

// Integration suites run against real services in Docker (Testcontainers).
export default defineConfig({
  test: {
    include: ['test/**/*.int-spec.ts'],
    // Each file starts its own containers (up to five). With one file per CPU, Docker Desktop
    // fell behind binding ports and Keycloak's start ran past its timeout; four at a time
    // keeps every suite well inside its limits.
    maxWorkers: 4,
    testTimeout: 30_000,
    hookTimeout: 180_000,
    coverage: {
      provider: 'v8',
      // Code whose behaviour depends on the real service: Redis scripts and client handling,
      // and everything that talks to PostgreSQL (schema, roles, RLS, transactions, seed).
      include: [
        'src/throttling/**/*.ts',
        'src/redis/**/*.ts',
        'src/health/redis.health.ts',
        'src/health/postgres.health.ts',
        'src/db/**/*.ts',
        'src/tenancy/**/*.ts',
        // Domain code that runs SQL, exercised in test/domain; its pure helpers (schemas,
        // cursors, hashing, diffs) are measured by the unit suite instead.
        ...DOMAIN_SQL,
      ],
      // Process entry points: run by `pnpm db:migrate` / `pnpm db:seed` and the compose stack.
      exclude: ['src/**/*.spec.ts', 'src/db/cli/**'],
      ignoreNode: ignoreDecoratorMetadata,
      reportsDirectory: 'coverage-integration',
      reporter: ['text', 'json-summary'],
      // The Lua-backed storage, the migrations and the seed can only be exercised against the
      // real services, so this suite owns their coverage; the rest is also unit-tested.
      thresholds: {
        'src/throttling/redis-throttler.storage.ts': {
          lines: 95,
          functions: 100,
          branches: 90,
          statements: 95,
        },
        'src/db/migrations/**': STRICT,
        'src/db/seed/**': STRICT,
        'src/db/admin.ts': STRICT,
        'src/tenancy/**': STRICT,
        // Per directory, over the DOMAIN_SQL files only (the pure helpers are not measured here).
        'src/sites/**': STRICT,
        'src/incidents/**': STRICT,
        'src/actions/**': STRICT,
        'src/users/**': STRICT,
        'src/audit/**': STRICT,
        'src/common/**': STRICT,
        'src/attachments/**': STRICT,
        'src/exports/**': STRICT,
        'src/storage/**': STRICT,
        'src/jobs/**': STRICT,
        'src/events/**': STRICT,
        'src/kpi/**': STRICT,
        'src/notifications/**': STRICT,
      },
    },
  },
});
