import { Inject, Injectable } from '@nestjs/common';
import { isRole } from '@safetyboard/shared';
import {
  createRemoteJWKSet,
  errors,
  jwtVerify,
  type JWSAlgorithm,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { z } from 'zod';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { parseTenantId } from '../tenancy/tenant-id.js';
import type { AuthenticationFailure, Principal } from './principal.js';

/** Injection token for the signing keys of the issuer (a remote JWKS in production). */
export const ACCESS_TOKEN_KEY_SET = Symbol('ACCESS_TOKEN_KEY_SET');

/**
 * Keycloak signs access tokens with the realm's RSA key (the `rsa-generated` provider, RS256).
 * Pinning the algorithm rules out `none` and HMAC algorithm-confusion tokens before any key is
 * looked up.
 */
export const ACCESS_TOKEN_ALGORITHMS: readonly JWSAlgorithm[] = ['RS256'];

/** How long fetched keys are trusted, and how often an unknown `kid` may trigger a refetch. */
export const KEY_SET_CACHE = {
  timeoutMs: 5_000,
  cooldownMs: 30_000,
  maxAgeMs: 10 * 60_000,
} as const;

/**
 * The issuer's JSON Web Key Set, fetched over `url` and cached by jose: refetched when older
 * than {@link KEY_SET_CACHE.maxAgeMs}, or when a token names an unknown key (Keycloak key
 * rotation), at most once per cooldown. When the cache is stale and the refetch fails,
 * verification fails rather than trusting keys that may have been revoked.
 */
export function createAccessTokenKeySet(url: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(url), {
    timeoutDuration: KEY_SET_CACHE.timeoutMs,
    cooldownDuration: KEY_SET_CACHE.cooldownMs,
    cacheMaxAge: KEY_SET_CACHE.maxAgeMs,
  });
}

/** The token cannot authenticate the caller. `reason` is logged, never sent verbatim. */
export class InvalidTokenError extends Error {
  constructor(
    readonly reason: Exclude<AuthenticationFailure, 'missing' | 'key-set-unavailable'>,
    options?: { cause?: unknown },
  ) {
    super(`Invalid access token: ${reason}`, options);
    this.name = 'InvalidTokenError';
  }
}

/** The issuer's keys cannot be fetched, so no token can be verified right now. */
export class KeySetUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('The signing keys of the token issuer are unavailable', options);
    this.name = 'KeySetUnavailableError';
  }
}

// Keycloak marks access tokens with `typ: "Bearer"`; ID tokens say "ID", refresh tokens "Refresh".
const claimsSchema = z.object({
  sub: z.string().min(1).max(255),
  typ: z.literal('Bearer'),
  roles: z.array(z.string()).optional(),
  // Required and checked by jose already; read here for its value.
  exp: z.number(),
});

function classify(error: unknown): unknown {
  if (error instanceof KeySetUnavailableError) return error;
  if (error instanceof errors.JWTExpired) return new InvalidTokenError('expired', { cause: error });
  if (error instanceof errors.JWTClaimValidationFailed) {
    const reason =
      error.claim === 'iss'
        ? 'issuer'
        : error.claim === 'aud'
          ? 'audience'
          : error.claim === 'nbf'
            ? 'not-yet-valid'
            : 'claims';
    return new InvalidTokenError(reason, { cause: error });
  }
  if (error instanceof errors.JWSSignatureVerificationFailed) {
    return new InvalidTokenError('signature', { cause: error });
  }
  if (error instanceof errors.JOSEAlgNotAllowed) {
    return new InvalidTokenError('algorithm', { cause: error });
  }
  if (
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys
  ) {
    return new InvalidTokenError('unknown-key', { cause: error });
  }
  // JWSInvalid, JWTInvalid, JOSENotSupported...: not a well-formed signed JWT.
  if (error instanceof errors.JOSEError)
    return new InvalidTokenError('malformed', { cause: error });
  return error;
}

/**
 * Verifies Keycloak access tokens: RS256 signature against the issuer's key set, `iss`, `aud`
 * (must include the API's audience), `exp` (required) and `nbf` (when present) with a small
 * clock tolerance. Then it reads `sub`, `tenant_id` and `roles`. A token without a valid
 * tenant is rejected: every request must run inside exactly one tenant.
 */
@Injectable()
export class AccessTokenVerifier {
  private readonly keys: JWTVerifyGetKey;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ACCESS_TOKEN_KEY_SET) keySet: JWTVerifyGetKey,
  ) {
    // A failing key lookup that is not about the token itself means the key set is unreachable
    // or broken. That is an outage (503), not a reason to tell the caller to sign in again.
    this.keys = async (header, token) => {
      try {
        return await keySet(header, token);
      } catch (error) {
        if (
          error instanceof errors.JWKSNoMatchingKey ||
          error instanceof errors.JWKSMultipleMatchingKeys
        ) {
          throw error;
        }
        throw new KeySetUnavailableError({ cause: error });
      }
    };
  }

  /** Throws {@link InvalidTokenError} or {@link KeySetUnavailableError}. */
  async verify(token: string): Promise<Principal> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        issuer: this.config.auth.issuer,
        audience: this.config.auth.audience,
        algorithms: [...ACCESS_TOKEN_ALGORITHMS],
        clockTolerance: this.config.auth.clockToleranceSeconds,
        requiredClaims: ['exp'],
      }));
    } catch (error) {
      throw classify(error);
    }

    const tenantId = parseTenantId(payload.tenant_id);
    if (tenantId === undefined) throw new InvalidTokenError('tenant');
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) throw new InvalidTokenError('claims');

    return {
      subject: claims.data.sub,
      tenantId,
      roles: [...new Set((claims.data.roles ?? []).filter(isRole))],
      expiresAt: new Date(claims.data.exp * 1000),
    };
  }
}
