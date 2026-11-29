// @vitest-environment node
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Freshness } from '@/lib/server/fresh-session';
import type { SessionData } from '@/lib/server/session-data';
import { sealSession, sessionData, TEST_ENV, useTestEnv } from '@/test/cookie-jar';

import { config, proxy } from './proxy';

const ensureFresh = vi.hoisted(() =>
  vi.fn<(data: SessionData, now?: number) => Promise<Freshness>>(),
);
vi.mock('@/lib/server/fresh-session', () => ({ ensureFresh }));

const APP = TEST_ENV.APP_ORIGIN;

beforeAll(() => {
  useTestEnv();
});

beforeEach(() => {
  ensureFresh.mockReset();
});

async function visit(path: string, session?: SessionData) {
  const headers = new Headers();
  if (session !== undefined)
    headers.set('cookie', `__Host-sb-session=${await sealSession(session)}`);
  return proxy(new NextRequest(`${APP}${path}`, { headers }));
}

const passesThrough = (response: Response) => response.headers.get('x-middleware-next') === '1';
const setCookies = (response: Response) => response.headers.getSetCookie();

describe('proxy', () => {
  it('sends a signed-out page visit to sign in, remembering where it was going', async () => {
    const response = await visit('/incidents?status=reported');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      `${APP}/login?returnTo=%2Fincidents%3Fstatus%3Dreported`,
    );
    expect(ensureFresh).not.toHaveBeenCalled();
  });

  it('lets signed-out API calls and the sign-in page through (the handlers answer)', async () => {
    expect(passesThrough(await visit('/api/v1/me'))).toBe(true);
    expect(passesThrough(await visit('/login'))).toBe(true);
  });

  it('passes a current session through without touching the cookie', async () => {
    const session = sessionData();
    ensureFresh.mockResolvedValue({ status: 'current', data: session, changed: false });
    const response = await visit('/', session);
    expect(passesThrough(response)).toBe(true);
    expect(setCookies(response)).toEqual([]);
  });

  it('writes the refreshed session for this request and the browser', async () => {
    const session = sessionData();
    ensureFresh.mockResolvedValue({
      status: 'current',
      data: { ...session, accessToken: 'access-token-2' },
      changed: true,
    });
    const response = await visit('/api/v1/me', session);
    expect(passesThrough(response)).toBe(true);
    const written = setCookies(response).find((c) => c.startsWith('__Host-sb-session'));
    expect(written).toMatch(/; Secure; HttpOnly; SameSite=lax$/);
    expect(ensureFresh).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'access-token-1' }),
    );
  });

  it('ends a session Keycloak refused: cookies cleared, pages back to sign in', async () => {
    ensureFresh.mockResolvedValue({ status: 'signed-out' });
    const page = await visit('/incidents', sessionData());
    expect(page.headers.get('location')).toBe(
      `${APP}/login?returnTo=%2Fincidents&error=session_ended`,
    );
    const cleared = setCookies(page);
    expect(cleared.some((c) => c.startsWith('__Host-sb-session=;'))).toBe(true);
    expect(cleared.some((c) => /^__Host-sb-csrf=;.*Max-Age=0/.test(c))).toBe(true);

    const api = await visit('/api/v1/me', sessionData());
    expect(passesThrough(api)).toBe(true);
    expect(setCookies(api).some((c) => c.startsWith('__Host-sb-session=;'))).toBe(true);
  });

  it('answers 503 for API calls when the token cannot be renewed', async () => {
    ensureFresh.mockResolvedValue({ status: 'unavailable' });
    const api = await visit('/api/v1/me', sessionData());
    expect(api.status).toBe(503);
    expect(api.headers.get('content-type')).toBe('application/problem+json');
    const page = await visit('/', sessionData());
    expect(page.headers.get('location')).toBe(`${APP}/login?returnTo=%2F&error=unavailable`);
  });

  it('takes a signed-in user away from the sign-in page', async () => {
    const session = sessionData();
    ensureFresh.mockResolvedValue({ status: 'current', data: session, changed: false });
    const response = await visit('/login', session);
    expect(response.headers.get('location')).toBe(`${APP}/`);
  });

  it('runs on pages and the BFF, never on assets, the sign-in flow or the health check', () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    for (const url of ['/', '/incidents/abc', '/login', '/api/v1/me']) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of [
      '/_next/static/chunks/app.js',
      '/_next/image?url=x',
      '/favicon.ico',
      '/api/auth/login',
      '/api/auth/callback',
      '/api/health',
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});
