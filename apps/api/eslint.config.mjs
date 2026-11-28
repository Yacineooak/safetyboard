import { defineConfig } from 'eslint/config';

import { baseConfig } from '../../eslint.config.base.mjs';

export default defineConfig(baseConfig({ tsconfigRootDir: import.meta.dirname }), {
  rules: {
    // Nest modules are empty classes carrying a decorator.
    '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    // Nest declares option bags such as NestApplicationOptions as classes with only optional
    // fields, and documents passing plain object literals for them; this rule flags exactly that.
    '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
  },
});
