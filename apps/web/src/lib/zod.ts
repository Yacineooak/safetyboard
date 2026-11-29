import { configureZodForBrowsers } from '@safetyboard/shared';
import { z } from 'zod';

/**
 * Zod for the web app. In browsers it runs jitless, because pages have a
 * Content-Security-Policy without `'unsafe-eval'` (ADR-0011, packages/shared/src/zod-browser.ts).
 * Zod decides when a schema is built, so every module that builds one imports `z` from here,
 * never from 'zod' (ESLint enforces it): importing this module first sets the switch.
 */
configureZodForBrowsers();

export { z };
