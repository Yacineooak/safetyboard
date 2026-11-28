// Lints repository-level files (configs, scripts). Workspace packages have their own config.
import { defineConfig } from 'eslint/config';

import { baseConfig } from './eslint.config.base.mjs';

export default defineConfig(
  { ignores: ['apps/**', 'packages/**'] },
  baseConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    files: ['scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
);
