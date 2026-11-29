import { randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * CSRF protection for the BFF's state-changing routes, in two independent layers:
 *
 * 1. Fetch metadata and origin: the browser says where a request comes from
 *    (`Sec-Fetch-Site`, else `Origin`), and only same-origin requests may change state.
 * 2. A double-submit token: a random value kept in the sealed session and mirrored in a
 *    cookie that page scripts can read (`CSRF_COOKIE`). Scripts send it back in
 *    `CSRF_HEADER`, forms in `CSRF_FIELD`. A cross-site page can neither read the cookie nor
 *    forge the sealed session it must match.
 *
 * Plus the session cookie itself is `SameSite=Lax`, so other sites' POSTs arrive without it.
 */
export { CSRF_COOKIE, CSRF_FIELD, CSRF_HEADER } from '../auth/constants';

/** 256 random bits, URL-safe. */
export function newCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Constant-time comparison; a missing or empty token never matches. */
export function csrfTokensMatch(provided: string | null | undefined, expected: string): boolean {
  if (provided === null || provided === undefined || provided === '' || expected === '') {
    return false;
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type OriginVerdict = 'same-origin' | 'cross-origin' | 'unknown';

/**
 * Where a request comes from, by fetch metadata first: every current browser sends
 * `Sec-Fetch-Site`, and `same-origin` is the only value a state change may carry. Without it
 * (an older browser), the `Origin` header must equal the app's origin. Without either, the
 * origin is unknown, and state-changing routes refuse it.
 */
export function requestOrigin(headers: Headers, appOrigin: string): OriginVerdict {
  const site = headers.get('sec-fetch-site');
  if (site !== null) return site === 'same-origin' ? 'same-origin' : 'cross-origin';
  const origin = headers.get('origin');
  if (origin === null || origin === 'null') return origin === 'null' ? 'cross-origin' : 'unknown';
  return origin === appOrigin ? 'same-origin' : 'cross-origin';
}

/**
 * Reads may come from anywhere a user can type a URL (`Sec-Fetch-Site: none`), but never be
 * embedded by another site: a `cross-site` or `same-site` request for BFF data is refused, so
 * no other origin can load it with credentials.
 */
export function isCrossSiteRead(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  return site === 'cross-site' || site === 'same-site';
}
