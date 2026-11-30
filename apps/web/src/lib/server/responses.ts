import { NextResponse } from 'next/server';

import { CSRF_COOKIE } from '../auth/constants';
import { READABLE_COOKIE } from './cookies';

/**
 * A 303, never cached. A string target is a path on this app: if it resolves to any other
 * origin (`//host`, an absolute URL), the redirect goes to the dashboard instead. Only a `URL`
 * the server built itself, such as Keycloak's authorization or logout endpoint, may leave.
 */
export function seeOther(target: string | URL, appOrigin: string): NextResponse {
  let location = new URL(target, appOrigin);
  if (typeof target === 'string' && location.origin !== new URL(appOrigin).origin) {
    location = new URL('/', appOrigin);
  }
  const response = NextResponse.redirect(location, 303);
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
