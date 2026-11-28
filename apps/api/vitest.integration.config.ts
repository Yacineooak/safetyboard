import { defineConfig } from 'vitest/config';

// Integration suites run against real services in Docker (Testcontainers).
export default defineConfig({
  test: {
    include: ['test/**/*.int-spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    coverage: {
      provider: 'v8',
      // Code whose behaviour depends on the real service: Redis scripts and client handling.
      include: ['src/throttling/**/*.ts', 'src/redis/**/*.ts', 'src/health/redis.health.ts'],
      exclude: ['src/**/*.spec.ts'],
      reportsDirectory: 'coverage-integration',
      reporter: ['text', 'json-summary'],
      // The Lua-backed storage can only be exercised against a real Redis, so this suite owns
      // its coverage; the remaining files are also covered by the unit suite.
      thresholds: {
        'src/throttling/redis-throttler.storage.ts': {
          lines: 95,
          functions: 100,
          branches: 90,
          statements: 95,
        },
      },
    },
  },
});
