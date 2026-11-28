import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { problemDetailsSchema, problemTypeUri } from '../problem-details.js';
import { createApiClient, type ApiSchemas } from './client.js';

function respond(status: number, body: unknown, contentType = 'application/json') {
  return vi.fn((_request: Request) =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } }),
    ),
  );
}

describe('createApiClient', () => {
  it('calls the versioned path on the configured base URL and types the response', async () => {
    const fetch = respond(200, { status: 'ok' });
    const client = createApiClient({ baseUrl: 'http://api.test', fetch });

    const { data, error } = await client.GET('/api/v1/health/live');

    expect(fetch.mock.calls[0]?.[0].url).toBe('http://api.test/api/v1/health/live');
    expect(error).toBeUndefined();
    expect(data).toEqual({ status: 'ok' });
    expectTypeOf(data).toEqualTypeOf<ApiSchemas['Liveness'] | undefined>();
  });

  it('exposes problem responses as the typed error', async () => {
    const problem = {
      type: problemTypeUri('service-unavailable'),
      title: 'Service unavailable',
      status: 503,
      request_id: 'r-1',
      checks: { redis: { status: 'down' } },
    };
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetch: respond(503, problem, 'application/problem+json'),
    });

    const { data, error, response } = await client.GET('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(data).toBeUndefined();
    expect(problemDetailsSchema.parse(error)).toEqual(problem);
  });
});
