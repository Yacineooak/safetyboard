// @vitest-environment node
import type * as NextServer from 'next/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Freshness } from '@/lib/server/fresh-session';
import type { SessionData } from '@/lib/server/session-data';
import { jar, sealSession, sessionData, TEST_ENV, useTestEnv } from '@/test/cookie-jar';

import { GET, POST } from './route';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  connection: () => Promise.resolve(),
}));
vi.mock('next/headers', async () => {
  const { jar: store } = await import('@/test/cookie-jar');
  return { cookies: () => Promise.resolve(store) };
});

const ensureFresh = vi.hoisted(() =>
  vi.fn<(data: SessionData, now?: number) => Promise<Freshness>>(),
);
vi.mock('@/lib/server/fresh-session', () => ({ ensureFresh }));

const APP = TEST_ENV.APP_ORIGIN;
const upstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeAll(() => {
  useTestEnv();
});

beforeEach(async () => {
  jar.reset();
  upstream.mockReset();
  ensureFresh.mockReset();
  ensureFresh.mockImplementation((data) =>
    Promise.resolve({ status: 'current', data, changed: false }),
  );
  vi.stubGlobal('fetch', upstream);
  jar.values.set('__Host-sb-session', await sealSession(sessionData()));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const context = (...path: string[]) => ({ params: Promise.resolve({ path }) });
const request = (path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) =>
  new NextRequest(`${APP}/api/v1/${path}`, init);
const problem = async (response: Response) =>
  (await response.json()) as { type: string; status: number; detail: string };

describe('the BFF proxy', () => {
  it('calls the API with the bearer token, never the cookie, and streams the answer back', async () => {
    upstream.mockResolvedValue(
      new Response('{"items":[]}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'req-9',
          'set-cookie': 'x=1',
        },
      }),
    );
    const response = await GET(
      request('incidents?status=reported', {
        headers: {
          cookie: 'ignored=1',
          accept: 'application/json',
          authorization: 'Bearer forged',
        },
      }),
      context('incidents'),
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"items":[]}');
    expect(response.headers.get('x-request-id')).toBe('req-9');
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    const [url, init] = upstream.mock.calls[0] ?? [];
    expect(url).toBe('http://api.test:4000/api/v1/incidents?status=reported');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer access-token-1');
    expect(headers.has('cookie')).toBe(false);
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
  });

  it('passes API errors through as they are', async () => {
    upstream.mockResolvedValue(
      new Response('{"type":"x#not-found"}', {
        status: 404,
        headers: { 'content-type': 'application/problem+json' },
      }),
    );
    const response = await GET(request('incidents/missing'), context('incidents', 'missing'));
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
  });

  it('answers 401 without a session, before calling the API', async () => {
    jar.reset();
    const response = await GET(request('me'), context('me'));
    expect(response.status).toBe(401);
    expect((await problem(response)).type).toMatch(/#unauthorized$/);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses reads embedded by another site', async () => {
    const response = await GET(
      request('me', { headers: { 'sec-fetch-site': 'cross-site' } }),
      context('me'),
    );
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards a state change only from this origin and with the CSRF token', async () => {
    upstream.mockResolvedValue(new Response('{}', { status: 201 }));
    const post = (headers: Record<string, string>) =>
      POST(
        request('incidents', { method: 'POST', headers, body: '{"title":"x"}' }),
        context('incidents'),
      );

    for (const headers of [
      { 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-site': 'same-origin', 'x-csrf-token': 'wrong' },
      { 'sec-fetch-site': 'cross-site', 'x-csrf-token': 'csrf-token-1' },
      { origin: 'http://evil.example', 'x-csrf-token': 'csrf-token-1' },
      { 'x-csrf-token': 'csrf-token-1' },
    ]) {
      const response = await post(headers);
      expect(response.status).toBe(403);
      expect((await problem(response)).type).toMatch(/#forbidden$/);
    }
    expect(upstream).not.toHaveBeenCalled();

    const accepted = await post({
      origin: APP,
      'x-csrf-token': 'csrf-token-1',
      'content-type': 'application/json',
      'idempotency-key': 'key-1',
    });
    expect(accepted.status).toBe(201);
    const [, init] = upstream.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(headers.get('idempotency-key')).toBe('key-1');
    expect(headers.has('x-csrf-token')).toBe(false);
    expect(init?.body).toBeInstanceOf(ReadableStream);
  });

  it('refuses paths that would leave /api/v1', async () => {
    const response = await GET(request('x'), context('..', 'health'));
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('checks the session before reading a byte of the body', async () => {
    jar.reset();
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const response = await POST(
      request('incidents/x/attachments', {
        method: 'POST',
        headers: { origin: APP, 'content-type': 'multipart/form-data; boundary=b' },
        body,
        duplex: 'half',
      }),
      context('incidents', 'x', 'attachments'),
    );
    expect(response.status).toBe(401);
    expect(pulled).toBe(false);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refreshes an expiring access token first, and keeps the new session', async () => {
    ensureFresh.mockImplementation((data) =>
      Promise.resolve({
        status: 'current',
        data: { ...data, accessToken: 'access-token-2' },
        changed: true,
      }),
    );
    upstream.mockResolvedValue(new Response('{}', { status: 200 }));
    const response = await GET(request('me'), context('me'));
    expect(response.status).toBe(200);
    const [, init] = upstream.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-token-2');
    expect(
      jar.writes.some((write) => write.name.startsWith('__Host-sb-session') && write.value !== ''),
    ).toBe(true);
  });

  it('ends a session Keycloak refused, and answers 401', async () => {
    ensureFresh.mockResolvedValue({ status: 'signed-out' });
    const response = await GET(request('me'), context('me'));
    expect(response.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
    expect(jar.written('__Host-sb-csrf')).toMatchObject({ value: '', options: { maxAge: 0 } });
    expect(
      jar.writes.some((write) => write.name.startsWith('__Host-sb-session') && write.value === ''),
    ).toBe(true);
  });

  it('answers 503 when the token cannot be renewed', async () => {
    ensureFresh.mockResolvedValue({ status: 'unavailable' });
    const response = await GET(request('me'), context('me'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers 503 when the API cannot be reached', async () => {
    upstream.mockRejectedValue(new TypeError('fetch failed'));
    const response = await GET(request('me'), context('me'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect((await problem(response)).type).toMatch(/#service-unavailable$/);
  });
});
