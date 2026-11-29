import { nextProxyCookies } from 'iron-session';
import { type NextRequest, NextResponse } from 'next/server';

import { serverEnv } from '@/lib/server/env';
import { ensureFresh } from '@/lib/server/fresh-session';
import { problemResponse } from '@/lib/server/problem';
import { clearCsrfCookie, redirectWithCookies } from '@/lib/server/responses';
import { loadSession, saveSession } from '@/lib/server/session';

/**
 * Runs before every page and BFF request. It keeps the session's access token fresh (the
 * refresh happens here because only a proxy, a route handler or a server action may set
 * cookies, and Server Components may not), and sends signed-out page visits to the sign-in
 * page. Pages and handlers still check the session themselves: this is not the access check.
 */
export async function proxy(request: NextRequest) {
  const env = serverEnv();
  const response = NextResponse.next();
  const { iron, data } = await loadSession(nextProxyCookies(request, response));
  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const isSignInPage = pathname === '/login';
  const signIn = (reason?: string) => {
    const params = new URLSearchParams({ returnTo: `${pathname}${search}` });
    if (reason !== undefined) params.set('error', reason);
    return `/login?${params.toString()}`;
  };

  if (data === undefined) {
    return isApi || isSignInPage
      ? response
      : redirectWithCookies(response, signIn(), env.APP_ORIGIN);
  }

  const fresh = await ensureFresh(data);
  switch (fresh.status) {
    case 'signed-out':
      iron.destroy();
      clearCsrfCookie(response);
      // The handler sees no session and answers 401; pages go to sign in again.
      if (isApi || isSignInPage) return response;
      return redirectWithCookies(response, signIn('session_ended'), env.APP_ORIGIN);
    case 'unavailable':
      if (isApi) {
        return problemResponse('service-unavailable', 'Sign-in is temporarily unavailable.', {
          headers: { 'retry-after': '5' },
        });
      }
      return isSignInPage
        ? response
        : redirectWithCookies(response, signIn('unavailable'), env.APP_ORIGIN);
    case 'current':
      if (fresh.changed) await saveSession(iron, fresh.data);
      return isSignInPage ? redirectWithCookies(response, '/', env.APP_ORIGIN) : response;
  }
}

export const config = {
  // Everything but static assets, the sign-in flow itself and the health check.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/auth/|api/health).*)'],
};
