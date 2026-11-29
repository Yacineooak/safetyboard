/** Where a signed-in user lands when no (valid) return path was given. */
export const DEFAULT_RETURN_TO = '/';

/**
 * The path to send a user back to after signing in, from untrusted input (a query parameter
 * that survives the round trip to Keycloak). Only an absolute path on this origin is kept:
 * `https://evil.example`, `//evil.example` and `/\evil.example` would all leave the site
 * (browsers read a backslash as a slash), so they fall back to the dashboard. So do paths
 * into the auth routes themselves, which would loop.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length > 2_048) return DEFAULT_RETURN_TO;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return DEFAULT_RETURN_TO;
  }
  // Control characters (including CR/LF) never belong in a path and could split headers.
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return DEFAULT_RETURN_TO;
  }
  const url = new URL(value, 'http://return-to.invalid');
  if (url.origin !== 'http://return-to.invalid') return DEFAULT_RETURN_TO;
  if (url.pathname.startsWith('/api/auth/') || url.pathname === '/login') return DEFAULT_RETURN_TO;
  return `${url.pathname}${url.search}${url.hash}`;
}
