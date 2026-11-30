// @vitest-environment node
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Freshness } from '@/lib/server/fresh-session';
import { HSTS } from '@/lib/server/security-headers';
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
const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? '')?.[1];
/** What the proxy forwards to the render, as Next.js reads it. */
const forwarded = (response: Response, name: string) =>
  response.headers.get(`x-middleware-request-${name}`);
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

  it('lets a signed-out visit to the sign-in page through', async () => {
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
    const response = await visit('/incidents', session);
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
  });

  it('sends pages to sign in when the token cannot be renewed', async () => {
    ensureFresh.mockResolvedValue({ status: 'unavailable' });
    const page = await visit('/', sessionData());
    expect(page.headers.get('location')).toBe(`${APP}/login?returnTo=%2F&error=unavailable`);
  });

  it('takes a signed-in user away from the sign-in page', async () => {
    const session = sessionData();
    ensureFresh.mockResolvedValue({ status: 'current', data: session, changed: false });
    const response = await visit('/login', session);
    expect(response.headers.get('location')).toBe(`${APP}/`);
  });

  it('gives every page response a CSP with a fresh nonce, and the render the same one', async () => {
    const first = await visit('/login');
    const policy = first.headers.get('content-security-policy');
    const nonce = nonceOf(policy);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(policy).toContain("script-src 'self' 'nonce-");
    // Next.js reads the nonce from the request's CSP; the root layout from x-nonce.
    expect(forwarded(first, 'content-security-policy')).toBe(policy);
    expect(forwarded(first, 'x-nonce')).toBe(nonce);

    const second = await visit('/login');
    expect(nonceOf(second.headers.get('content-security-policy'))).not.toBe(nonce);
  });

  it('puts the policy on redirects too', async () => {
    const response = await visit('/incidents');
    expect(response.status).toBe(303);
    expect(nonceOf(response.headers.get('content-security-policy'))).toBeDefined();
  });

  it('keeps a refreshed session for the render alongside the forwarded policy', async () => {
    const session = sessionData();
    ensureFresh.mockResolvedValue({
      status: 'current',
      data: { ...session, accessToken: 'access-token-2' },
      changed: true,
    });
    const response = await visit('/incidents', session);
    expect(passesThrough(response)).toBe(true);
    expect(forwarded(response, 'x-nonce')).toBeDefined();
    // Next.js merges these into the request's cookies, over the forwarded Cookie header.
    expect(response.headers.get('x-middleware-set-cookie')).toContain('__Host-sb-session');
  });

  it('sends HSTS only over HTTPS', async () => {
    expect((await visit('/login')).headers.get('strict-transport-security')).toBeNull();

    vi.resetModules();
    process.env.APP_ORIGIN = 'https://board.example';
    try {
      const { proxy: secureProxy } = await import('./proxy');
      const response = await secureProxy(new NextRequest('https://board.example/login'));
      expect(response.headers.get('strict-transport-security')).toBe(HSTS);
      expect(response.headers.get('content-security-policy')).toMatch(/upgrade-insecure-requests$/);
    } finally {
      process.env.APP_ORIGIN = TEST_ENV.APP_ORIGIN;
      vi.resetModules();
    }
  });

  it('runs on pages only, never on assets or a route handler under /api/', () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    // Look-alikes of the excluded files are pages (the not-found page): they get the policy.
    for (const url of ['/', '/incidents/abc', '/login', '/icon.svgx', '/robots.txt.bak']) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of [
      '/_next/static/chunks/app.js',
      '/_next/image?url=x',
      '/favicon.ico',
      '/icon.svg',
      '/robots.txt',
      '/api/auth/login',
      '/api/auth/callback',
      '/api/health',
      // Next.js would buffer the body of any request the proxy sees, before the BFF checks
      // the session: uploads must stream straight to the route handler.
      '/api/v1/me',
      '/api/v1/incidents/abc/attachments',
      '/api/v1/events',
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});
