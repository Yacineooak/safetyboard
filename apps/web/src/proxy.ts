import { nextProxyCookies } from 'iron-session';
import { type NextRequest, NextResponse } from 'next/server';

import { type ServerEnv, serverEnv } from '@/lib/server/env';
import { ensureFresh } from '@/lib/server/fresh-session';
import { problemResponse } from '@/lib/server/problem';
import { clearCsrfCookie, redirectWithCookies } from '@/lib/server/responses';
import {
  contentSecurityPolicy,
  createNonce,
  HSTS,
  NONCE_HEADER,
} from '@/lib/server/security-headers';
import { loadSession, saveSession } from '@/lib/server/session';

/** A page request's policy: a fresh nonce, and the CSP that names it. */
function pagePolicy(env: ServerEnv) {
  const nonce = createNonce();
  return {
    nonce,
    csp: contentSecurityPolicy({
      nonce,
      development: process.env.NODE_ENV === 'development',
      secure: env.APP_ORIGIN.startsWith('https://'),
      identityProvider: new URL(env.OIDC_ISSUER).origin,
    }),
  };
}

/**
 * Runs before every page and BFF request. It keeps the session's access token fresh (the
 * refresh happens here because only a proxy, a route handler or a server action may set
 * cookies, and Server Components may not), and sends signed-out page visits to the sign-in
 * page. Pages and handlers still check the session themselves: this is not the access check.
 *
 * It also gives every page request its Content-Security-Policy with a fresh nonce (ADR-0011).
 * Next.js reads the nonce from the request's CSP header and puts it on its own scripts; the
 * root layout reads it from `x-nonce` for the theme script.
 */
export async function proxy(request: NextRequest) {
  const env = serverEnv();
  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const isSignInPage = pathname === '/login';
  const policy = isApi ? undefined : pagePolicy(env);
  let response: NextResponse;
  if (policy === undefined) {
    response = NextResponse.next();
  } else {
    // Cookies the proxy writes still reach the render: Next.js merges them into the request.
    const forwarded = new Headers(request.headers);
    forwarded.set('content-security-policy', policy.csp);
    forwarded.set(NONCE_HEADER, policy.nonce);
    response = NextResponse.next({ request: { headers: forwarded } });
  }
  const { iron, data } = await loadSession(nextProxyCookies(request, response));
  const signIn = (reason?: string) => {
    const params = new URLSearchParams({ returnTo: `${pathname}${search}` });
    if (reason !== undefined) params.set('error', reason);
    return `/login?${params.toString()}`;
  };
  // Every answer carries the policy (pages) and, over HTTPS, HSTS.
  const secured = (answer: NextResponse | Response) => {
    if (policy !== undefined) answer.headers.set('content-security-policy', policy.csp);
    if (env.APP_ORIGIN.startsWith('https://'))
      answer.headers.set('strict-transport-security', HSTS);
    return answer;
  };

  if (data === undefined) {
    return secured(
      isApi || isSignInPage ? response : redirectWithCookies(response, signIn(), env.APP_ORIGIN),
    );
  }

  const fresh = await ensureFresh(data);
  switch (fresh.status) {
    case 'signed-out':
      iron.destroy();
      clearCsrfCookie(response);
      // The handler sees no session and answers 401; pages go to sign in again.
      if (isApi || isSignInPage) return secured(response);
      return secured(redirectWithCookies(response, signIn('session_ended'), env.APP_ORIGIN));
    case 'unavailable':
      if (isApi) {
        return secured(
          problemResponse('service-unavailable', 'Sign-in is temporarily unavailable.', {
            headers: { 'retry-after': '5' },
          }),
        );
      }
      return secured(
        isSignInPage
          ? response
          : redirectWithCookies(response, signIn('unavailable'), env.APP_ORIGIN),
      );
    case 'current':
      if (fresh.changed) await saveSession(iron, fresh.data);
      return secured(isSignInPage ? redirectWithCookies(response, '/', env.APP_ORIGIN) : response);
  }
}

export const config = {
  // Everything but static assets (the icon and robots.txt included), the sign-in flow itself
  // and the health check.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt|api/auth/|api/health).*)',
  ],
};
