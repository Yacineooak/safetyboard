import { z } from 'zod';

/**
 * In browsers, Zod runs jitless. The web app's pages have a Content-Security-Policy without
 * `'unsafe-eval'` (ADR-0011). Zod's fast path compiles parsers with `new Function` and probes
 * for it when a schema is built. Under the policy the probe is refused and reported as a
 * violation, although Zod then falls back.
 *
 * index.ts imports this first, so the switch is set before any schema here is built. Servers
 * keep the faster compiled parsers.
 */
export function configureZodForBrowsers(): void {
  if ('window' in globalThis) z.config({ jitless: true });
}

configureZodForBrowsers();
