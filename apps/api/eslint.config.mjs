import { defineConfig } from 'eslint/config';

import { baseConfig } from '../../eslint.config.base.mjs';

export default defineConfig(baseConfig({ tsconfigRootDir: import.meta.dirname }), {
  rules: {
    // Nest modules are empty classes carrying a decorator.
    '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
  },
});
