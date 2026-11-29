/**
 * Every cookie the BFF sets. The `__Host-` prefix makes the browser insist on `Secure`,
 * `Path=/` and no `Domain`, so no other host (a sibling subdomain, say) can set or shadow
 * them. Browsers treat `http://localhost` as a secure context, so this works in local
 * development too.
 */
export const SESSION_COOKIE = '__Host-sb-session';
export const LOGIN_COOKIE = '__Host-sb-login';

export interface CookieAttributes {
  readonly httpOnly: boolean;
  readonly secure: true;
  readonly sameSite: 'lax' | 'strict';
  readonly path: '/';
  readonly maxAge?: number;
}

/**
 * The session (tokens) and the sign-in transaction: never readable by scripts, and sent on
 * top-level navigations from Keycloak back to the callback (`Lax`), but not on other sites'
 * subrequests or POSTs.
 */
export const PRIVATE_COOKIE: CookieAttributes = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};

/**
 * The CSRF token's readable twin: page scripts read it to send it back in a header. It
 * authorizes nothing on its own, so being readable is the point; `Strict` keeps it off every
 * cross-site request.
 */
export const READABLE_COOKIE: CookieAttributes = {
  httpOnly: false,
  secure: true,
  sameSite: 'strict',
  path: '/',
};
