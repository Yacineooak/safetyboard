import createClient, { type ClientOptions } from 'openapi-fetch';

import type { components, paths } from './schema.js';

/** Request and response types of every API operation, generated from the OpenAPI document. */
export type ApiPaths = paths;
export type ApiSchemas = components['schemas'];

/**
 * Typed fetch client for the SafetyBoard API. Paths, parameters, bodies and responses are
 * checked at compile time against `openapi/openapi.json` (regenerate with `pnpm openapi:generate`).
 */
export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}

export type ApiClient = ReturnType<typeof createApiClient>;
