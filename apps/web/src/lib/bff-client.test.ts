import type { MiddlewareCallbackParams } from 'openapi-fetch';
import { describe, expect, it, vi } from 'vitest';

import { bffMiddleware, readCookie } from './bff-client';

describe('readCookie', () => {
  it('finds a cookie among others, decoding its value', () => {
    expect(readCookie('a=1; __Host-sb-csrf=tok%3Den; b=2', '__Host-sb-csrf')).toBe('tok=en');
    expect(readCookie('__Host-sb-csrf=a=b', '__Host-sb-csrf')).toBe('a=b');
    expect(readCookie('a=1', '__Host-sb-csrf')).toBeUndefined();
    expect(readCookie('', '__Host-sb-csrf')).toBeUndefined();
  });
});

function params(request: Request) {
  return { request } as MiddlewareCallbackParams & { request: Request };
}

describe('bffMiddleware', () => {
  const environment = (cookies = '__Host-sb-csrf=token-1') => ({
    cookies: () => cookies,
    signIn: vi.fn<(returnTo: string) => void>(),
    currentPath: () => '/incidents?status=reported',
  });

  it('sends the CSRF token on state changes only', async () => {
    const middleware = bffMiddleware(environment());
    const post = (await middleware.onRequest?.(
      params(new Request('http://localhost:3000/api/v1/incidents', { method: 'POST' })),
    )) as Request;
    const get = (await middleware.onRequest?.(
      params(new Request('http://localhost:3000/api/v1/incidents')),
    )) as Request;
    expect(post.headers.get('x-csrf-token')).toBe('token-1');
    expect(get.headers.has('x-csrf-token')).toBe(false);
  });

  it('sends no header when the cookie is missing', async () => {
    const middleware = bffMiddleware(environment('other=1'));
    const request = (await middleware.onRequest?.(
      params(new Request('http://localhost:3000/api/v1/sites', { method: 'DELETE' })),
    )) as Request;
    expect(request.headers.has('x-csrf-token')).toBe(false);
  });

  it('takes the user to sign in on 401, back to where they were', async () => {
    const env = environment();
    const middleware = bffMiddleware(env);
    const base = params(new Request('http://localhost:3000/api/v1/me'));
    await middleware.onResponse?.({
      ...base,
      response: new Response(null, { status: 401 }),
    });
    await middleware.onResponse?.({
      ...base,
      response: new Response(null, { status: 403 }),
    });
    expect(env.signIn).toHaveBeenCalledTimes(1);
    expect(env.signIn).toHaveBeenCalledWith('/incidents?status=reported');
  });
});
