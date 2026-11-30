/**
 * The pure parts of the BFF's API proxy (`/api/v1/*`): which URL it calls and which headers
 * cross in each direction. Everything not listed stays behind, most importantly the browser's
 * cookies (they never reach the API) and any `Authorization` header a page might try to send
 * (the BFF sets its own from the session).
 */

import { isIP } from 'node:net';

/**
 * Request headers the API needs from the browser. The browser's address and the request id
 * are not among them: the BFF sets both itself (see `forwardedRequestHeaders`).
 */
const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'idempotency-key',
  'last-event-id',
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

/**
 * The browser's address as the outermost trusted proxy saw it, or undefined when there is no
 * trustworthy one. Next.js fills `x-forwarded-for` from the connection only when the request
 * has none, so a browser that connects directly can write any address there. Each trusted
 * proxy in front appends the address it saw, so with `trustedProxyHops` of them the entry
 * that many places from the right is the one the outermost proxy recorded.
 */
export function clientAddress(incoming: Headers, trustedProxyHops: number): string | undefined {
  if (trustedProxyHops < 1) return undefined;
  const entries = (incoming.get('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const entry = entries.length >= trustedProxyHops ? entries.at(-trustedProxyHops) : undefined;
  return entry !== undefined && isIP(entry) !== 0 ? entry : undefined;
}

/**
 * The headers for an API call made for a browser: the allowlisted ones, the session's access
 * token, a fresh request id (the API records it in the audit trail, so a browser must not pick
 * it) and the browser's address when a trusted proxy recorded one, so the API's per-IP limit
 * counts each client rather than the BFF as one (the API trusts this hop: `TRUST_PROXY`).
 */
export function forwardedRequestHeaders(
  incoming: Headers,
  accessToken: string,
  trustedProxyHops: number,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('authorization', `Bearer ${accessToken}`);
  headers.set('x-request-id', crypto.randomUUID());
  const client = clientAddress(incoming, trustedProxyHops);
  if (client !== undefined) headers.set('x-forwarded-for', client);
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
