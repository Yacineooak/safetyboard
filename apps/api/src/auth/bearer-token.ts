/**
 * Upper bound for a token, far above what Keycloak issues (about 1.5 kB for the demo users).
 * Anything longer is rejected before any parsing or cryptography.
 */
export const MAX_TOKEN_LENGTH = 8192;

// RFC 6750 §2.1: `Bearer` (case-insensitive), one or more spaces, then a token68.
const BEARER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;
const SCHEME = /^Bearer(?:\s|$)/i;

export type BearerCredential =
  | { readonly token: string }
  /** No bearer credential at all: no header, or another scheme. */
  | { readonly failure: 'missing' }
  /** The header says Bearer but carries no well-formed token. */
  | { readonly failure: 'malformed' };

/**
 * Reads the access token from an `Authorization` header. Tokens are only ever read from this
 * header, never from a query string, a cookie or a body.
 */
export function bearerTokenOf(header: string | undefined): BearerCredential {
  if (header === undefined || !SCHEME.test(header)) return { failure: 'missing' };
  const token = BEARER.exec(header.trimEnd())?.[1];
  if (token === undefined || token.length > MAX_TOKEN_LENGTH) return { failure: 'malformed' };
  return { token };
}
