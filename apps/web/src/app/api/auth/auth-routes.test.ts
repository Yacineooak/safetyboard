// @vitest-environment node
import type * as NextServer from 'next/server';
import { NextRequest } from 'next/server';
import { ResponseBodyError } from 'openid-client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { unsealLoginTransaction } from '@/lib/server/login-transaction';
import type * as Oidc from '@/lib/server/oidc';
import { parseSession } from '@/lib/server/session-data';
import { jar, sealSession, sessionData, TEST_ENV, useTestEnv } from '@/test/cookie-jar';

import { GET as callback } from './callback/route';
import { GET as login } from './login/route';
import { POST as logout } from './logout/route';

// Outside Next's server there is no request scope; the handlers' `connection()` is a no-op here.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  connection: () => Promise.resolve(),
}));
vi.mock('next/headers', async () => {
  const { jar: store } = await import('@/test/cookie-jar');
  return { cookies: () => Promise.resolve(store) };
});

const oidc = vi.hoisted(() => ({
  authorizationUrl: vi.fn<(transaction: unknown) => Promise<URL>>(),
  redeemCode: vi.fn<(search: string, transaction: unknown) => Promise<unknown>>(),
  endSessionUrl: vi.fn<(idToken: string | undefined) => Promise<URL>>(),
}));
vi.mock('@/lib/server/oidc', async (importOriginal) => ({
  ...(await importOriginal<typeof Oidc>()),
  ...oidc,
}));

const APP = TEST_ENV.APP_ORIGIN;
const TENANT = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const AUTHORIZE = new URL('http://keycloak.test:8080/realms/safetyboard/auth?client_id=web');

beforeAll(() => {
  useTestEnv();
});

beforeEach(() => {
  jar.reset();
  vi.clearAllMocks();
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

const location = (response: Response) => response.headers.get('location') ?? '';

describe('GET /api/auth/login', () => {
  it('redirects to Keycloak and seals the attempt into a short-lived httpOnly cookie', async () => {
    oidc.authorizationUrl.mockResolvedValue(AUTHORIZE);
    const response = await login(new NextRequest(`${APP}/api/auth/login?returnTo=%2Fincidents`));

    expect(response.status).toBe(303);
    expect(location(response)).toBe(AUTHORIZE.href);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const cookie = response.headers.getSetCookie().find((c) => c.startsWith('__Host-sb-login='));
    expect(cookie).toMatch(/; Path=\/; .*Max-Age=600; Secure; HttpOnly; SameSite=lax$/);

    const seal = cookie?.slice('__Host-sb-login='.length).split(';')[0];
    const transaction = await unsealLoginTransaction(seal, TEST_ENV.SESSION_SECRET);
    expect(transaction).toMatchObject({ returnTo: '/incidents' });
    expect(transaction?.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(oidc.authorizationUrl).toHaveBeenCalledWith(transaction);
  });

  it('never keeps a return path that leaves the site', async () => {
    oidc.authorizationUrl.mockResolvedValue(AUTHORIZE);
    await login(new NextRequest(`${APP}/api/auth/login?returnTo=//evil.example`));
    expect(oidc.authorizationUrl).toHaveBeenCalledWith(expect.objectContaining({ returnTo: '/' }));
    // A dot segment that normalizes to `//evil.example` (found in the security audit).
    oidc.authorizationUrl.mockClear();
    await login(new NextRequest(`${APP}/api/auth/login?returnTo=%2F.%2F%2Fevil.example%2F`));
    expect(oidc.authorizationUrl).toHaveBeenCalledWith(expect.objectContaining({ returnTo: '/' }));
  });

  it('says sign-in is unavailable when Keycloak cannot be reached', async () => {
    oidc.authorizationUrl.mockRejectedValue(new TypeError('fetch failed'));
    const response = await login(new NextRequest(`${APP}/api/auth/login`));
    expect(location(response)).toBe(`${APP}/login?error=unavailable`);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe('GET /api/auth/callback', () => {
  const transaction = {
    state: 'state-1',
    nonce: 'nonce-1',
    codeVerifier: 'v'.repeat(43),
    returnTo: '/incidents?status=reported',
  };
  async function startedSignIn() {
    const { sealLoginTransaction } = await import('@/lib/server/login-transaction');
    jar.values.set(
      '__Host-sb-login',
      await sealLoginTransaction(transaction, TEST_ENV.SESSION_SECRET),
    );
  }
  const request = (query: string) => new NextRequest(`${APP}/api/auth/callback?${query}`);
  const redeemed = {
    tokens: {
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      id_token: 'id-1',
      expires_in: 300,
    },
    claims: { sub: 'sub-1', tenant_id: TENANT, roles: ['viewer'], name: 'Mara Ilic' },
  };

  it('redeems the code, seals the tokens into the session, and returns where the user was', async () => {
    await startedSignIn();
    oidc.redeemCode.mockResolvedValue(redeemed);
    const response = await callback(request('code=abc&state=state-1&iss=x'));

    expect(oidc.redeemCode).toHaveBeenCalledWith('?code=abc&state=state-1&iss=x', transaction);
    expect(response.status).toBe(303);
    expect(location(response)).toBe(`${APP}/incidents?status=reported`);

    // The sign-in cookie is spent, with the attributes its prefix requires.
    expect(jar.written('__Host-sb-login')).toMatchObject({
      value: '',
      options: { maxAge: 0, secure: true, httpOnly: true, path: '/' },
    });
    const { unsealData } = await import('iron-session');
    const session = parseSession(
      await unsealData(jar.values.get('__Host-sb-session') ?? '', {
        password: TEST_ENV.SESSION_SECRET,
      }),
    );
    expect(session).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      idToken: 'id-1',
      user: { tenantId: TENANT, roles: ['viewer'], name: 'Mara Ilic' },
    });
    // The readable twin of the CSRF token, and nothing else readable.
    expect(jar.written('__Host-sb-csrf')).toMatchObject({
      value: session?.csrfToken,
      options: { httpOnly: false, secure: true, sameSite: 'strict', path: '/' },
    });
    expect(jar.written('__Host-sb-session')?.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
    });
  });

  it('refuses a callback without its sign-in cookie (expired, another tab, or forged)', async () => {
    const response = await callback(request('code=abc&state=state-1'));
    expect(location(response)).toBe(`${APP}/login?error=expired`);
    expect(oidc.redeemCode).not.toHaveBeenCalled();
    expect(jar.values.has('__Host-sb-session')).toBe(false);
  });

  it('reports a cancelled sign-in, and any other error from Keycloak', async () => {
    await startedSignIn();
    expect(location(await callback(request('error=access_denied&state=state-1')))).toBe(
      `${APP}/login?error=denied`,
    );
    await startedSignIn();
    expect(location(await callback(request('error=server_error')))).toBe(
      `${APP}/login?error=failed`,
    );
    expect(oidc.redeemCode).not.toHaveBeenCalled();
  });

  it('fails closed when the code cannot be redeemed', async () => {
    await startedSignIn();
    oidc.redeemCode.mockRejectedValue(
      new ResponseBodyError('invalid_grant', {
        cause: { error: 'invalid_grant' },
        response: new Response(null, { status: 400 }),
      }),
    );
    expect(location(await callback(request('code=reused&state=state-1')))).toBe(
      `${APP}/login?error=failed`,
    );
    await startedSignIn();
    oidc.redeemCode.mockRejectedValue(new Error('state mismatch'));
    expect(location(await callback(request('code=abc&state=other')))).toBe(
      `${APP}/login?error=failed`,
    );
    expect(jar.values.has('__Host-sb-session')).toBe(false);
  });

  it('refuses an account without a tenant', async () => {
    await startedSignIn();
    oidc.redeemCode.mockResolvedValue({ ...redeemed, claims: { sub: 'sub-1' } });
    expect(location(await callback(request('code=abc&state=state-1')))).toBe(
      `${APP}/login?error=no_tenant`,
    );
    expect(jar.values.has('__Host-sb-session')).toBe(false);
  });
});

describe('POST /api/auth/logout', () => {
  const END_SESSION = new URL(
    'http://keycloak.test:8080/realms/safetyboard/logout?id_token_hint=x',
  );
  const form = (token: string, headers: Record<string, string> = { origin: APP }) =>
    new NextRequest(`${APP}/api/auth/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({ csrf_token: token }).toString(),
    });

  async function signedIn() {
    jar.values.set('__Host-sb-session', await sealSession(sessionData()));
    jar.values.set('__Host-sb-csrf', 'csrf-token-1');
  }

  it('ends the session at Keycloak and deletes every session cookie', async () => {
    await signedIn();
    oidc.endSessionUrl.mockResolvedValue(END_SESSION);
    const response = await logout(form('csrf-token-1'));

    expect(response.status).toBe(303);
    expect(location(response)).toBe(END_SESSION.href);
    expect(oidc.endSessionUrl).toHaveBeenCalledWith('id-token-1');
    expect(jar.values.size).toBe(0);
    expect(jar.written('__Host-sb-csrf')?.options).toMatchObject({ maxAge: 0, secure: true });
  });

  it('accepts the token in a header too, from scripts', async () => {
    await signedIn();
    oidc.endSessionUrl.mockResolvedValue(END_SESSION);
    const response = await logout(
      new NextRequest(`${APP}/api/auth/logout`, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', 'x-csrf-token': 'csrf-token-1' },
      }),
    );
    expect(location(response)).toBe(END_SESSION.href);
  });

  it('refuses a wrong or missing token, and another origin, keeping the session', async () => {
    await signedIn();
    for (const request of [
      form('wrong'),
      form(''),
      form('csrf-token-1', { origin: 'http://evil.example' }),
      form('csrf-token-1', { 'sec-fetch-site': 'cross-site', origin: APP }),
      form('csrf-token-1', {}),
    ]) {
      const response = await logout(request);
      expect(response.status).toBe(403);
      expect(response.headers.get('content-type')).toBe('application/problem+json');
    }
    expect(jar.values.has('__Host-sb-session')).toBe(true);
    expect(oidc.endSessionUrl).not.toHaveBeenCalled();
  });

  it('just goes to sign-in when there is no session', async () => {
    expect(location(await logout(form('anything')))).toBe(`${APP}/login`);
  });

  it('still signs out locally when Keycloak cannot be reached', async () => {
    await signedIn();
    oidc.endSessionUrl.mockRejectedValue(new TypeError('fetch failed'));
    expect(location(await logout(form('csrf-token-1')))).toBe(`${APP}/login?error=session_ended`);
    expect(jar.values.size).toBe(0);
  });
});
