import { randomUUID } from 'node:crypto';

import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type CryptoKey,
  type JSONWebKeySet,
} from 'jose';

/*
 * Locally generated signing keys and Keycloak-shaped access tokens for HTTP and unit tests.
 * The issuer and audience are the compose stack's, so tokens look like the real ones; the key is
 * created per test run and never leaves the process.
 */

export const TEST_ISSUER = 'http://localhost:8080/realms/safetyboard';
export const TEST_AUDIENCE = 'safetyboard-api';
export const TEST_KID = 'test-signing-key';

export const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
export const BIRCH = '5de35dab-80d5-4903-85bc-3be5d3c93421';

export interface SigningKey {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly jwks: JSONWebKeySet;
}

/** A fresh RS256 key pair, its private half for signing and its public half as a JWKS. */
export async function createSigningKey(kid: string = TEST_KID): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  return { kid, privateKey, jwks: { keys: [jwk] } };
}

/** The key the test application trusts by default (see `createTestApp`). */
export const testSigningKey = await createSigningKey();
export const testKeySet = createLocalJWKSet(testSigningKey.jwks);

export interface TokenOptions {
  readonly sub?: string;
  /** `null` leaves the claim out. */
  readonly tenantId?: string | null;
  readonly roles?: readonly string[];
  /** Overrides or removes (`undefined`) standard claims. */
  readonly claims?: Readonly<Record<string, unknown>>;
  /** Seconds from now; negative is in the past. */
  readonly expiresIn?: number;
  readonly notBefore?: number;
  readonly key?: SigningKey;
  /** Overrides the `kid` header, for unknown-key tests. */
  readonly kid?: string;
}

/** Signs an access token shaped like Keycloak's for the `safetyboard-web` client. */
export async function signAccessToken(options: TokenOptions = {}): Promise<string> {
  const key = options.key ?? testSigningKey;
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    iss: TEST_ISSUER,
    aud: [TEST_AUDIENCE, 'account'],
    sub: options.sub ?? randomUUID(),
    typ: 'Bearer',
    azp: 'safetyboard-web',
    iat: now,
    exp: now + (options.expiresIn ?? 300),
    jti: randomUUID(),
    roles: options.roles ?? ['viewer'],
    ...(options.tenantId === null ? {} : { tenant_id: options.tenantId ?? ALDER }),
    ...(options.notBefore === undefined ? {} : { nbf: now + options.notBefore }),
  };
  for (const [name, value] of Object.entries(options.claims ?? {})) {
    if (value === undefined) Reflect.deleteProperty(payload, name);
    else payload[name] = value;
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: options.kid ?? key.kid })
    .sign(key.privateKey);
}

/** `Authorization` header value for a token signed with {@link signAccessToken}. */
export async function bearer(options: TokenOptions = {}): Promise<string> {
  return `Bearer ${await signAccessToken(options)}`;
}
