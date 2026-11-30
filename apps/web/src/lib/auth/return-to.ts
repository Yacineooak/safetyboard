/** Where a signed-in user lands when no (valid) return path was given. */
export const DEFAULT_RETURN_TO = '/';

/** Base for resolving a candidate path; never a real host. */
const PROBE_ORIGIN = 'http://return-to.invalid';

/**
 * Whether a string is a plain path on this origin. A path that starts with `//` (or `/\`,
 * which browsers read the same way) names another host, and a backslash or a control
 * character never belongs in one (CR/LF could split a header).
 */
function isLocalPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

/**
 * The path to send a user back to after signing in, from untrusted input (a query parameter
 * that survives the round trip to Keycloak). Only an absolute path on this origin is kept:
 * `https://evil.example`, `//evil.example` and `/\evil.example` would all leave the site, so
 * they fall back to the dashboard. So do paths into the auth routes themselves, which would
 * loop.
 *
 * The check runs twice, on the input and on the normalized path that is returned: URL parsing
 * removes dot segments, so `/.//evil.example` passes the first check but becomes
 * `//evil.example`, which a browser resolves to another host.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length > 2_048) return DEFAULT_RETURN_TO;
  if (!isLocalPath(value)) return DEFAULT_RETURN_TO;
  const url = new URL(value, PROBE_ORIGIN);
  if (url.origin !== PROBE_ORIGIN) return DEFAULT_RETURN_TO;
  if (url.pathname.startsWith('/api/auth/') || url.pathname === '/login') return DEFAULT_RETURN_TO;
  const result = `${url.pathname}${url.search}${url.hash}`;
  return isLocalPath(result) ? result : DEFAULT_RETURN_TO;
}

/** Whether a value is exactly what `safeReturnTo` keeps: a normalized path on this origin. */
export function isSafeReturnTo(value: string): boolean {
  return safeReturnTo(value) === value;
}
