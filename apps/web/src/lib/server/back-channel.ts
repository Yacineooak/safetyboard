/**
 * The URL the server itself should call for an identity-provider URL. Browsers reach Keycloak
 * at the issuer's origin (`http://localhost:8080`); inside the compose network the web server
 * reaches it at another one (`http://keycloak:8080`). Tokens keep the browser-facing issuer, so
 * only the server's own requests (discovery, token, JWKS) are redirected, exactly like the
 * API's `AUTH_JWKS_URL`. URLs on any other origin are left alone.
 */
export function backChannelUrl(
  url: string,
  issuerOrigin: string,
  internalOrigin: string | undefined,
): string {
  if (internalOrigin === undefined) return url;
  const parsed = new URL(url);
  if (parsed.origin !== issuerOrigin) return url;
  const internal = new URL(internalOrigin);
  parsed.protocol = internal.protocol;
  parsed.host = internal.host;
  return parsed.toString();
}
