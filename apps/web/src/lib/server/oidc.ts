import 'server-only';

import * as client from 'openid-client';

import { backChannelUrl } from './back-channel';
import { serverEnv } from './env';
import type { LoginTransaction } from './login-transaction';
import type { IdTokenClaims, TokenResponse } from './session-data';

/** The path Keycloak redirects back to; registered exactly in the realm export. */
export const CALLBACK_PATH = '/api/auth/callback';
const SCOPE = 'openid profile email';

let configuration: Promise<client.Configuration> | undefined;

/**
 * The client configuration, discovered once per process from the issuer's metadata. Discovery
 * and every later server-to-server call (token, JWKS) go through `backChannelUrl`; the URLs
 * browsers follow (authorization, end session) keep the issuer's origin. A failed discovery is
 * retried by the next request.
 */
export function oidcConfiguration(): Promise<client.Configuration> {
  configuration ??= discover().catch((error: unknown) => {
    configuration = undefined;
    throw error;
  });
  return configuration;
}

async function discover(): Promise<client.Configuration> {
  const env = serverEnv();
  const issuer = new URL(env.OIDC_ISSUER);
  const config = await client.discovery(
    issuer,
    env.OIDC_CLIENT_ID,
    env.OIDC_CLIENT_SECRET,
    client.ClientSecretBasic(env.OIDC_CLIENT_SECRET),
    {
      [client.customFetch]: (url, { body, duplex, headers, method, redirect, signal }) =>
        fetch(backChannelUrl(url, issuer.origin, env.OIDC_INTERNAL_URL), {
          headers,
          method,
          redirect,
          ...(body === undefined ? {} : { body }),
          ...(duplex === undefined ? {} : { duplex }),
          ...(signal === undefined ? {} : { signal }),
        } as RequestInit),
      // Local Keycloak speaks plain HTTP; anything deployed is HTTPS and keeps the default.
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- deprecated only as a warning sign; needed for http:// issuers
      execute: issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [],
    },
  );
  config.timeout = 10;
  return config;
}

export function callbackUrl(): string {
  return `${serverEnv().APP_ORIGIN}${CALLBACK_PATH}`;
}

/** A new sign-in attempt: fresh PKCE verifier, state and nonce. */
export function newLoginTransaction(returnTo: string): LoginTransaction {
  return {
    state: client.randomState(),
    nonce: client.randomNonce(),
    codeVerifier: client.randomPKCECodeVerifier(),
    returnTo,
  };
}

/** Keycloak's authorization URL for the attempt (Authorization Code with PKCE S256). */
export async function authorizationUrl(transaction: LoginTransaction): Promise<URL> {
  return client.buildAuthorizationUrl(await oidcConfiguration(), {
    redirect_uri: callbackUrl(),
    scope: SCOPE,
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: await client.calculatePKCECodeChallenge(transaction.codeVerifier),
    code_challenge_method: 'S256',
  });
}

/**
 * Redeems the authorization code. openid-client checks `state`, the `iss` response parameter,
 * the PKCE verifier, and the ID token (signature, issuer, audience, expiry and `nonce`).
 */
export async function redeemCode(
  search: string,
  transaction: LoginTransaction,
): Promise<{ readonly tokens: TokenResponse; readonly claims: IdTokenClaims }> {
  const config = await oidcConfiguration();
  // The registered redirect URI plus the response parameters: never the Host header.
  const tokens = await client.authorizationCodeGrant(config, new URL(`${callbackUrl()}${search}`), {
    pkceCodeVerifier: transaction.codeVerifier,
    expectedState: transaction.state,
    expectedNonce: transaction.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (claims === undefined) throw new Error('The token response has no ID token');
  return { tokens, claims };
}

/** New tokens for a refresh token; Keycloak rotates it, so the old one is spent. */
export async function refreshTokens(
  refreshToken: string,
): Promise<{ readonly tokens: TokenResponse; readonly claims: IdTokenClaims | undefined }> {
  const tokens = await client.refreshTokenGrant(await oidcConfiguration(), refreshToken);
  return { tokens, claims: tokens.claims() };
}

/** Where to send the browser to end its Keycloak session (RP-initiated logout). */
export async function endSessionUrl(idToken: string | undefined): Promise<URL> {
  const env = serverEnv();
  return client.buildEndSessionUrl(await oidcConfiguration(), {
    post_logout_redirect_uri: `${env.APP_ORIGIN}/`,
    client_id: env.OIDC_CLIENT_ID,
    ...(idToken === undefined ? {} : { id_token_hint: idToken }),
  });
}
