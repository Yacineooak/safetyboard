import { defineConfig } from 'eslint/config';

import { baseConfig } from '../eslint.config.base.mjs';

export default defineConfig(
  {
    ignores: [
      'playwright-report/**',
      'test-results/**',
      '.lighthouseci/**',
      'lighthouse-results/**',
    ],
  },
  baseConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // Lighthouse CI loads its configs and the sign-in script with require(): CommonJS by necessity.
    files: ['lighthouse/**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
