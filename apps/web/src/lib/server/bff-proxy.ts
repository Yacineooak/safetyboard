/**
 * The pure parts of the BFF's API proxy (`/api/v1/*`): which URL it calls and which headers
 * cross in each direction. Everything not listed stays behind, most importantly the browser's
 * cookies (they never reach the API) and any `Authorization` header a page might try to send
 * (the BFF sets its own from the session).
 */

/**
 * Request headers the API needs from the browser. `x-forwarded-for` carries the browser's
 * address (Next sets it from the connection), so the API's per-IP rate limit counts each
 * client rather than the BFF as one: the API trusts this hop (`TRUST_PROXY`).
 */
const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'idempotency-key',
  'last-event-id',
  'x-forwarded-for',
  'x-request-id',
] as const;

/** Response headers the browser needs from the API. */
const FORWARDED_RESPONSE_HEADERS = [
  'cache-control',
  'content-disposition',
  'content-type',
  'idempotent-replayed',
  'retry-after',
  'x-accel-buffering',
  'x-request-id',
] as const;

/** The API's rate-limit headers (`x-ratelimit-limit-ip`, `x-ratelimit-remaining-user`, ...). */
const RATE_LIMIT_PREFIX = 'x-ratelimit-';

/**
 * The API URL for a proxied path, or undefined for a path that must not be forwarded. Segments
 * arrive decoded from the router; each is encoded again, so `%2F` stays inside its segment and
 * `.`/`..` (which URL parsing would resolve) are refused outright.
 */
export function upstreamUrl(
  apiBase: string,
  segments: readonly string[],
  search: string,
): string | undefined {
  if (segments.length === 0) return undefined;
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return undefined;
  }
  const path = segments.map((segment) => encodeURIComponent(segment)).join('/');
  return `${apiBase}/api/v1/${path}${search}`;
}

export function forwardedRequestHeaders(incoming: Headers, accessToken: string): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('authorization', `Bearer ${accessToken}`);
  return headers;
}

export function forwardedResponseHeaders(upstream: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of upstream) {
    if (
      (FORWARDED_RESPONSE_HEADERS as readonly string[]).includes(name) ||
      name.startsWith(RATE_LIMIT_PREFIX)
    ) {
      headers.set(name, value);
    }
  }
  // Responses carry per-user data: never store them in a shared cache.
  if (!headers.has('cache-control')) headers.set('cache-control', 'private, no-store');
  return headers;
}

/** Methods that change state, and so need the CSRF checks. */
export function isStateChanging(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}
