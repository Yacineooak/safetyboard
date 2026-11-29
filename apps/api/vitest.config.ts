import { defineConfig } from 'vitest/config';

import { ignoreDecoratorMetadata } from './vitest.coverage.js';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.spec.ts',
        // Process entry points: main.ts is exercised by the container healthcheck and
        // export-openapi.ts by `pnpm openapi:generate` (run in CI).
        'src/main.ts',
        'src/openapi/export-openapi.ts',
        // Only meaningful against a real PostgreSQL: the integration suite covers them.
        'src/db/migrations/**',
        'src/db/cli/**',
        'src/db/admin.ts',
        'src/db/seed/seed.ts',
      ],
      ignoreNode: ignoreDecoratorMetadata,
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
        'src/tenancy/**': { lines: 90, functions: 90, branches: 90, statements: 90 },
        'src/auth/**': { lines: 90, functions: 90, branches: 90, statements: 90 },
      },
    },
  },
});
