import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // schema.ts holds generated types only; there is no runtime code to cover.
      exclude: ['src/**/*.test.ts', 'src/api/schema.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
        // The role matrix and the incident state machine decide who may do what.
        'src/authorization.ts': { lines: 90, functions: 90, branches: 90, statements: 90 },
        'src/workflow.ts': { lines: 90, functions: 90, branches: 90, statements: 90 },
      },
    },
  },
});
