import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Process entry points: main.ts is exercised by the container healthcheck and
      // export-openapi.ts by `pnpm openapi:generate` (run in CI).
      exclude: ['src/**/*.spec.ts', 'src/main.ts', 'src/openapi/export-openapi.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
