import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  createLocalJWKSet,
  decodeJwt,
  exportSPKI,
  generateKeyPair,
  SignJWT,
  UnsecuredJWT,
  type JSONWebKeySet,
  type JWTVerifyGetKey,
} from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  AccessTokenVerifier,
  createAccessTokenKeySet,
  InvalidTokenError,
  KEY_SET_CACHE,
  KeySetUnavailableError,
} from '../../src/auth/access-token-verifier.js';
import type { AuthenticationFailure } from '../../src/auth/principal.js';
import { parseEnv } from '../../src/config/env.js';
import {
  ALDER,
  createSigningKey,
  signAccessToken,
  TEST_AUDIENCE,
  TEST_ISSUER,
  testKeySet,
  testSigningKey,
  type TokenOptions,
} from '../support/tokens.js';

const config = parseEnv({
  DATABASE_URL: 'postgres://app@127.0.0.1:5439/safetyboard',
  REDIS_URL: 'redis://127.0.0.1:6390',
  AUTH_ISSUER: TEST_ISSUER,
  S3_ENDPOINT: 'http://127.0.0.1:9009',
  S3_ACCESS_KEY_ID: 'unused',
  S3_SECRET_ACCESS_KEY: 'unused',
});

function verifierWith(keySet: JWTVerifyGetKey = testKeySet): AccessTokenVerifier {
  return new AccessTokenVerifier(config, keySet);
}

async function failureOf(token: string, verifier = verifierWith()): Promise<unknown> {
  try {
    await verifier.verify(token);
  } catch (error) {
    return error;
  }
  throw new Error('expected the token to be rejected');
}

async function reasonFor(options: TokenOptions): Promise<AuthenticationFailure> {
  const error = await failureOf(await signAccessToken(options));
  if (!(error instanceof InvalidTokenError)) throw error;
  return error.reason;
}

describe('AccessTokenVerifier', () => {
  const sub = '48c3e366-adf9-41dd-86d9-73cd31f7bb0c';

  it('accepts a valid token and reads sub, tenant_id and roles', async () => {
    const token = await signAccessToken({ sub, tenantId: ALDER, roles: ['reporter'] });

    const { exp } = decodeJwt(token);
    await expect(verifierWith().verify(token)).resolves.toEqual({
      subject: sub,
      tenantId: ALDER,
      roles: ['reporter'],
      expiresAt: new Date((exp ?? 0) * 1000),
    });
  });

  it('keeps only application roles, once each', async () => {
    const token = await signAccessToken({
      roles: ['offline_access', 'manager', 'default-roles-safetyboard', 'manager', 'viewer'],
    });
    expect((await verifierWith().verify(token)).roles).toEqual(['manager', 'viewer']);
  });

  it('authenticates a token without roles, which then grants nothing', async () => {
    const token = await signAccessToken({ claims: { roles: undefined } });
    expect((await verifierWith().verify(token)).roles).toEqual([]);
  });

  it('accepts a single-string audience', async () => {
    const token = await signAccessToken({ claims: { aud: TEST_AUDIENCE } });
    await expect(verifierWith().verify(token)).resolves.toMatchObject({ tenantId: ALDER });
  });

  it('tolerates a few seconds of clock skew, and no more', async () => {
    const tolerance = config.auth.clockToleranceSeconds;
    await expect(
      verifierWith().verify(await signAccessToken({ expiresIn: -(tolerance - 2) })),
    ).resolves.toBeDefined();
    await expect(
      verifierWith().verify(await signAccessToken({ notBefore: tolerance - 2 })),
    ).resolves.toBeDefined();
    expect(await reasonFor({ expiresIn: -(tolerance + 2) })).toBe('expired');
    expect(await reasonFor({ notBefore: tolerance + 2 })).toBe('not-yet-valid');
  });

  it.each<[string, TokenOptions, AuthenticationFailure]>([
    ['an expired token', { expiresIn: -60 }, 'expired'],
    ['a token that is not valid yet', { notBefore: 60 }, 'not-yet-valid'],
    ['a token without exp', { claims: { exp: undefined } }, 'claims'],
    ['another audience', { claims: { aud: ['account', 'other-api'] } }, 'audience'],
    ['no audience', { claims: { aud: undefined } }, 'audience'],
    ['another issuer', { claims: { iss: 'http://localhost:8080/realms/master' } }, 'issuer'],
    ['an issuer with a trailing slash', { claims: { iss: `${TEST_ISSUER}/` } }, 'issuer'],
    ['no issuer', { claims: { iss: undefined } }, 'issuer'],
    ['no tenant_id', { tenantId: null }, 'tenant'],
    ['an empty tenant_id', { tenantId: '' }, 'tenant'],
    ['a tenant slug instead of an id', { tenantId: 'alder-works' }, 'tenant'],
    ['several tenants', { claims: { tenant_id: [ALDER] } }, 'tenant'],
    ['an ID token', { claims: { typ: 'ID' } }, 'claims'],
    ['a token without typ', { claims: { typ: undefined } }, 'claims'],
    ['no sub', { claims: { sub: undefined } }, 'claims'],
    ['an empty sub', { claims: { sub: '' } }, 'claims'],
    ['roles that are not a list', { claims: { roles: 'admin' } }, 'claims'],
    ['an unknown signing key', { kid: 'rotated-away' }, 'unknown-key'],
  ])('rejects %s', async (_label, options, reason) => {
    expect(await reasonFor(options)).toBe(reason);
  });

  it('rejects a token signed by another key under the same kid', async () => {
    const impostor = await createSigningKey(testSigningKey.kid);
    expect(await reasonFor({ key: impostor })).toBe('signature');
  });

  it('rejects a token whose claims were changed after signing', async () => {
    const [header = '', , signature = ''] = (await signAccessToken({ roles: ['viewer'] })).split(
      '.',
    );
    const forged = Buffer.from(
      JSON.stringify({ iss: TEST_ISSUER, aud: TEST_AUDIENCE, roles: ['admin'] }),
    ).toString('base64url');

    const error = await failureOf(`${header}.${forged}.${signature}`);
    expect(error).toBeInstanceOf(InvalidTokenError);
    expect((error as InvalidTokenError).reason).toBe('signature');
  });

  describe('algorithms', () => {
    const claims = {
      iss: TEST_ISSUER,
      aud: TEST_AUDIENCE,
      sub,
      typ: 'Bearer',
      tenant_id: ALDER,
      roles: ['admin'],
    };

    it('rejects unsecured tokens (alg "none")', async () => {
      const token = new UnsecuredJWT(claims).setExpirationTime('5m').encode();
      expect(await failureOf(token)).toMatchObject({ reason: 'algorithm' });
    });

    it('rejects HMAC tokens keyed with the public key (algorithm confusion)', async () => {
      const { publicKey } = await generateKeyPair('RS256', { extractable: true });
      const secret = new TextEncoder().encode(await exportSPKI(publicKey));
      const token = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256', kid: testSigningKey.kid })
        .setExpirationTime('5m')
        .sign(secret);
      expect(await failureOf(token)).toMatchObject({ reason: 'algorithm' });
    });

    it.each(['PS256', 'RS512', 'ES256'] as const)(
      'rejects %s before looking up a key',
      async (alg) => {
        const { privateKey } = await generateKeyPair(alg);
        const token = await new SignJWT(claims)
          .setProtectedHeader({ alg, kid: testSigningKey.kid })
          .setExpirationTime('5m')
          .sign(privateKey);
        expect(await failureOf(token)).toMatchObject({ reason: 'algorithm' });
      },
    );
  });

  it.each([
    ['garbage', 'not-a-token'],
    ['three empty parts', '..'],
    ['a JWE-shaped token', 'a.b.c.d.e'],
    ['a header that is not JSON', 'bm90LWpzb24.e30.c2ln'],
  ])('rejects %s as malformed', async (_label, token) => {
    expect(await failureOf(token)).toMatchObject({ reason: 'malformed' });
  });

  it('reports an unreachable key set as unavailable, not as an invalid token', async () => {
    const unreachable: JWTVerifyGetKey = () => Promise.reject(new TypeError('fetch failed'));

    const error = await failureOf(await signAccessToken(), verifierWith(unreachable));

    expect(error).toBeInstanceOf(KeySetUnavailableError);
    expect((error as KeySetUnavailableError).cause).toBeInstanceOf(TypeError);
  });

  it('lets unexpected errors through unchanged', async () => {
    const bug = new RangeError('programming error');
    const verifier = verifierWith(testKeySet);
    vi.spyOn(verifier as unknown as { keys: JWTVerifyGetKey }, 'keys').mockRejectedValue(bug);

    expect(await failureOf(await signAccessToken(), verifier)).toBe(bug);
  });
});

describe('createAccessTokenKeySet (remote JWKS)', () => {
  let server: Server;
  let url: string;
  let jwks: JSONWebKeySet;
  let status = 200;
  let fetches = 0;

  beforeAll(async () => {
    server = createServer((_request, response) => {
      fetches += 1;
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(status === 200 ? JSON.stringify(jwks) : '{"error":"unavailable"}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/certs`;
  });

  afterEach(() => {
    vi.useRealTimers();
    status = 200;
    fetches = 0;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('fetches the key set once and verifies tokens from the cache afterwards', async () => {
    jwks = testSigningKey.jwks;
    const verifier = verifierWith(createAccessTokenKeySet(url));

    await verifier.verify(await signAccessToken());
    await verifier.verify(await signAccessToken());

    expect(fetches).toBe(1);
  });

  it('picks up a rotated key once the cooldown has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    jwks = testSigningKey.jwks;
    const verifier = verifierWith(createAccessTokenKeySet(url));
    await verifier.verify(await signAccessToken());

    const rotated = await createSigningKey('rotated-key');
    jwks = { keys: [...testSigningKey.jwks.keys, ...rotated.jwks.keys] };
    const fresh = await signAccessToken({ key: rotated });

    // Within the cooldown an unknown kid does not trigger a refetch.
    await expect(verifier.verify(fresh)).rejects.toMatchObject({ reason: 'unknown-key' });
    vi.advanceTimersByTime(KEY_SET_CACHE.cooldownMs + 1);
    await expect(verifier.verify(fresh)).resolves.toMatchObject({ tenantId: ALDER });
    expect(fetches).toBe(2);
  });

  it.each([
    ['answers with an error status', () => (status = 503)],
    ['serves something that is not a key set', () => (jwks = { keys: 'none' } as never)],
  ])('reports a key set that %s as unavailable', async (_label, breakIt) => {
    breakIt();
    const error = await failureOf(
      await signAccessToken(),
      verifierWith(createAccessTokenKeySet(url)),
    );
    expect(error).toBeInstanceOf(KeySetUnavailableError);
  });

  it('stops trusting cached keys once they are stale and the issuer is down', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    jwks = testSigningKey.jwks;
    const verifier = verifierWith(createAccessTokenKeySet(url));
    await verifier.verify(await signAccessToken());

    status = 503;
    vi.advanceTimersByTime(KEY_SET_CACHE.maxAgeMs + 1);

    expect(await failureOf(await signAccessToken(), verifier)).toBeInstanceOf(
      KeySetUnavailableError,
    );
  });

  it('reports a key set that cannot be reached as unavailable', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));

    const verifier = verifierWith(createAccessTokenKeySet(`http://127.0.0.1:${String(port)}/c`));
    expect(await failureOf(await signAccessToken(), verifier)).toBeInstanceOf(
      KeySetUnavailableError,
    );
  });

  it('works with a key set built from a JWKS document', async () => {
    const verifier = verifierWith(createLocalJWKSet(testSigningKey.jwks));
    await expect(verifier.verify(await signAccessToken())).resolves.toBeDefined();
  });
});
