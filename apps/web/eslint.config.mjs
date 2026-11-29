import nextVitals from 'eslint-config-next/core-web-vitals';
import { defineConfig } from 'eslint/config';
import globals from 'globals';

import { baseConfig } from '../../eslint.config.base.mjs';

// Next's preset comes first so the shared config's typescript-eslint parser (with type
// information) takes precedence over the untyped parser bundled with eslint-config-next.
export default defineConfig(
  nextVitals,
  baseConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // Zod in jitless mode, which the Content-Security-Policy needs (src/lib/zod.ts).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/zod.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'zod', message: "Import { z } from '@/lib/zod' (jitless, ADR-0011)." }] },
      ],
    },
  },
);
