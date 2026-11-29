import { NextResponse } from 'next/server';

import { CSRF_COOKIE } from '../auth/constants';
import { READABLE_COOKIE } from './cookies';

/** A 303 to a path on this app (or an absolute URL), never cached. */
export function seeOther(target: string | URL, appOrigin: string): NextResponse {
  const response = NextResponse.redirect(new URL(target, appOrigin), 303);
  response.headers.set('cache-control', 'no-store');
  return response;
}

/**
 * A redirect that carries the cookies already set on `from`: a session refreshed or destroyed
 * in the proxy must reach the browser even when the proxy answers with a redirect.
 */
export function redirectWithCookies(
  from: NextResponse,
  target: string | URL,
  appOrigin: string,
): NextResponse {
  const response = seeOther(target, appOrigin);
  for (const cookie of from.cookies.getAll()) response.cookies.set(cookie);
  return response;
}

/** Expires the readable CSRF cookie, with the attributes its `__Host-` prefix requires. */
export function clearCsrfCookie(response: NextResponse): void {
  response.cookies.set(CSRF_COOKIE, '', { ...READABLE_COOKIE, maxAge: 0 });
}
