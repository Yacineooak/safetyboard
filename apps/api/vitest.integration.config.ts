import { defineConfig } from 'vitest/config';

// Integration suites talk to real Postgres/Redis/S3 through Testcontainers (from M3 on).
export default defineConfig({
  test: {
    include: ['test/**/*.int-spec.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
