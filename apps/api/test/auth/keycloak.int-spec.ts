import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AccessTokenVerifier,
  createAccessTokenKeySet,
  InvalidTokenError,
} from '../../src/auth/access-token-verifier.js';
import { parseEnv } from '../../src/config/env.js';
import { FakeDataSource } from '../support/fake-data-source.js';
import { KEYCLOAK_IMAGE } from '../support/images.js';
import {
  KEYCLOAK_ISSUER,
  KEYCLOAK_STARTUP_TIMEOUT_MS,
  masterAdminToken,
  REALM_EXPORT,
  signIn,
  startKeycloak,
  type KeycloakFixture,
  type TokenSet,
} from '../support/keycloak.js';
import { createTestApp } from '../support/test-app.js';

/*
 * Tokens issued by a real Keycloak (the compose image and realm export), signed in through the
 * Authorization Code + PKCE flow of the web client, verified against the realm's JWKS fetched
 * from another address than the issuer: the setup of the compose stack.
 */

interface RealmUser {
  readonly id: string;
  readonly username: string;
  readonly attributes: { readonly tenant_id: readonly string[] };
  readonly realmRoles: readonly string[];
}

let keycloak: KeycloakFixture;
let users: readonly RealmUser[];
const sessions = new Map<string, TokenSet>();
let app: NestExpressApplication;

const tokensOf = (username: string): TokenSet => {
  const tokens = sessions.get(username);
  if (tokens === undefined) throw new Error(`no session for ${username}`);
  return tokens;
};

beforeAll(async () => {
  const realm = JSON.parse(await readFile(REALM_EXPORT, 'utf8')) as { users: RealmUser[] };
  users = realm.users;
  keycloak = await startKeycloak();
  for (const user of users) sessions.set(user.username, await signIn(keycloak, user.username));

  app = await createTestApp({
    keySet: 'remote',
    database: new FakeDataSource(),
    env: { AUTH_ISSUER: KEYCLOAK_ISSUER, AUTH_JWKS_URL: keycloak.jwksUrl },
  });
  // Longer than the container's own startup timeout, plus a minute for the sign-ins, so a slow
  // start fails with Testcontainers' reason instead of a bare hook timeout.
}, KEYCLOAK_STARTUP_TIMEOUT_MS + 60_000);

afterAll(async () => {
  await app.close();
  await keycloak.container.stop().catch(() => undefined);
});

describe('the Keycloak test container', () => {
  it('runs the image pinned in docker-compose.yml', async () => {
    const compose = await readFile(
      path.resolve(import.meta.dirname, '../../../../docker-compose.yml'),
      'utf8',
    );
    expect(compose).toContain(`image: ${KEYCLOAK_IMAGE}`);
  });

  it('issues localhost:8080 tokens while serving keys on another address', async () => {
    const discovery = (await (
      await fetch(`${keycloak.baseUrl}/realms/safetyboard/.well-known/openid-configuration`)
    ).json()) as { issuer: string; jwks_uri: string };

    expect(discovery.issuer).toBe(KEYCLOAK_ISSUER);
    expect(discovery.jwks_uri).toBe(keycloak.jwksUrl);
    expect(decodeJwt(tokensOf('admin@alder.example').access_token).iss).toBe(KEYCLOAK_ISSUER);
  });
});

describe('AccessTokenVerifier with real Keycloak tokens', () => {
  const verifier = () =>
    new AccessTokenVerifier(
      parseEnv({
        DATABASE_URL: 'postgres://app@127.0.0.1:5439/safetyboard',
        REDIS_URL: 'redis://127.0.0.1:6390',
        AUTH_ISSUER: KEYCLOAK_ISSUER,
        AUTH_JWKS_URL: keycloak.jwksUrl,
        S3_ENDPOINT: 'http://127.0.0.1:9009',
        S3_ACCESS_KEY_ID: 'unused',
        S3_SECRET_ACCESS_KEY: 'unused',
      }),
      createAccessTokenKeySet(keycloak.jwksUrl),
    );

  it('reads sub, tenant and roles for every demo user, as the realm export defines them', async () => {
    const check = verifier();
    for (const user of users) {
      const token = tokensOf(user.username).access_token;
      await expect(check.verify(token)).resolves.toEqual({
        subject: user.id,
        tenantId: user.attributes.tenant_id[0],
        roles: user.realmRoles,
        expiresAt: new Date((decodeJwt(token).exp ?? 0) * 1000),
      });
    }
  });

  it('accepts only RS256 access tokens: ID and refresh tokens are rejected', async () => {
    const { access_token, id_token, refresh_token } = tokensOf('reporter@birch.example');
    expect(decodeProtectedHeader(access_token).alg).toBe('RS256');

    const reasons = await Promise.all(
      [id_token, refresh_token].map((token) =>
        verifier()
          .verify(token)
          .then(
            () => 'accepted',
            (error: unknown) => (error instanceof InvalidTokenError ? error.reason : error),
          ),
      ),
    );
    // The ID token is for the web client, not the API; the refresh token is HMAC-signed.
    expect(reasons).toEqual(['audience', 'algorithm']);
  });

  it("rejects the master realm's tokens: their key is not in this realm's set", async () => {
    // The signature is checked before any claim, so the issuer is never even read.
    await expect(verifier().verify(await masterAdminToken(keycloak))).rejects.toMatchObject({
      reason: 'unknown-key',
    });
  });
});

describe('the API with real Keycloak tokens', () => {
  const me = (authorization?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/me');
    return authorization === undefined ? call : call.set('Authorization', authorization);
  };

  it('authenticates a demo user through the JWKS back-channel', async () => {
    const user = users.find((u) => u.username === 'manager@birch.example');
    const response = await me(`Bearer ${tokensOf('manager@birch.example').access_token}`).expect(
      200,
    );

    expect(response.body).toEqual({
      sub: user?.id,
      tenant_id: '5de35dab-80d5-4903-85bc-3be5d3c93421',
      roles: ['manager'],
      // This suite runs without PostgreSQL, so there is no profile to find.
      user_id: null,
    });
  });

  it('answers 401 to ID tokens, refresh tokens and other realms', async () => {
    const { id_token, refresh_token } = tokensOf('viewer@alder.example');
    for (const token of [id_token, refresh_token, await masterAdminToken(keycloak)]) {
      const response = await me(`Bearer ${token}`).expect(401);
      expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
    }
  });

  it('answers 401 to a token whose claims were edited', async () => {
    const [header, payload = '', signature] =
      tokensOf('viewer@alder.example').access_token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const forged = Buffer.from(JSON.stringify({ ...claims, roles: ['admin'] })).toString(
      'base64url',
    );

    await me(`Bearer ${String(header)}.${forged}.${String(signature)}`).expect(401);
  });
});
