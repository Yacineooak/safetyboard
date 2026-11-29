import { defineConfig } from 'vitest/config';

import { ignoreDecoratorMetadata } from './vitest.coverage.js';

const STRICT = { lines: 90, functions: 90, branches: 90, statements: 90 } as const;

// Integration suites run against real services in Docker (Testcontainers).
export default defineConfig({
  test: {
    include: ['test/**/*.int-spec.ts'],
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
      },
    },
  },
});
