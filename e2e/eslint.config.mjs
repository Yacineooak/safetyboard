import { defineConfig } from 'eslint/config';

import { baseConfig } from '../eslint.config.base.mjs';

export default defineConfig(
  { ignores: ['playwright-report/**', 'test-results/**'] },
  baseConfig({ tsconfigRootDir: import.meta.dirname }),
);
