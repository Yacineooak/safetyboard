import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    alias: { 'server-only': path.join(import.meta.dirname, 'vitest.server-only.ts') },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        // Server composition only: layouts and pages that arrange async Server Components
        // behind Suspense, which a jsdom render cannot run (React renders async components on
        // the server only). Every piece they compose is unit-tested; the composed pages are
        // checked end to end by `pnpm stack:verify` (sign-in, dashboard, sign-out) and by the
        // Playwright suites (M10). The root layout renders <html>/<body>.
        // Parentheses are escaped: in a glob, `(app)` would be a pattern group.
        'src/app/layout.tsx',
        'src/app/\\(app\\)/layout.tsx',
        'src/app/\\(app\\)/**/page.tsx',
        'src/app/login/page.tsx',
        'src/components/app-shell/app-shell.tsx',
      ],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
