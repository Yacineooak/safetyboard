// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { TEST_ENV } from '@/test/cookie-jar';

/*
 * Discovery against a stubbed issuer: proves the server's own requests go to the internal
 * origin while the URLs a browser follows keep the issuer's, like the compose stack's
 * localhost:8080 / keycloak:8080 split. The code and refresh grants (which need Keycloak's
 * signed tokens) are exercised end to end by `pnpm stack:verify`.
 */
const ISSUER = TEST_ENV.OIDC_ISSUER;
const INTERNAL = 'http://keycloak-internal.test:8080';
const metadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${INTERNAL}/realms/safetyboard/protocol/openid-connect/token`,
  jwks_uri: `${INTERNAL}/realms/safetyboard/protocol/openid-connect/certs`,
  end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
  code_challenge_methods_supported: ['S256'],
};
const requested: string[] = [];

beforeAll(() => {
  Object.assign(process.env, TEST_ENV, { OIDC_INTERNAL_URL: INTERNAL });
  vi.stubGlobal('fetch', (url: string) => {
    requested.push(url);
    return Promise.resolve(Response.json(metadata));
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the OIDC client', () => {
  it('discovers the issuer over the back channel', async () => {
    const { oidcConfiguration } = await import('./oidc');
    const config = await oidcConfiguration();
    expect(requested).toEqual([`${INTERNAL}/realms/safetyboard/.well-known/openid-configuration`]);
    expect(config.serverMetadata().issuer).toBe(ISSUER);
    // Discovered once per process.
    await oidcConfiguration();
    expect(requested).toHaveLength(1);
  });

  it('builds the authorization URL on the browser-facing issuer, with PKCE S256', async () => {
    const { authorizationUrl, newLoginTransaction } = await import('./oidc');
    const transaction = newLoginTransaction('/incidents');
    const url = await authorizationUrl(transaction);

    expect(`${url.origin}${url.pathname}`).toBe(metadata.authorization_endpoint);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'safetyboard-web',
      response_type: 'code',
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      scope: 'openid profile email',
      state: transaction.state,
      nonce: transaction.nonce,
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('code_challenge')).not.toBe(transaction.codeVerifier);
  });

  it('makes every attempt unique', async () => {
    const { newLoginTransaction } = await import('./oidc');
    const [a, b] = [newLoginTransaction('/'), newLoginTransaction('/')];
    expect(a.state).not.toBe(b.state);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });

  it('ends the session at Keycloak with the ID token as a hint, then comes back home', async () => {
    const { endSessionUrl } = await import('./oidc');
    const url = await endSessionUrl('id-token-1');
    expect(`${url.origin}${url.pathname}`).toBe(metadata.end_session_endpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      id_token_hint: 'id-token-1',
      post_logout_redirect_uri: 'http://localhost:3000/',
      client_id: 'safetyboard-web',
    });
    expect((await endSessionUrl(undefined)).searchParams.has('id_token_hint')).toBe(false);
  });
});
