import { isRole, roleSchema } from '@safetyboard/shared';
import { z } from '@/lib/zod';

/**
 * What the sealed session cookie holds. The tokens stay on the server: the cookie is
 * encrypted and httpOnly, and only `SessionUser` (no token) is ever handed to rendering.
 */
export const sessionUserSchema = z.object({
  /** Keycloak's subject: the `sub` of every token. */
  sub: z.string().min(1),
  tenantId: z.uuid(),
  roles: z.array(roleSchema),
  name: z.string().min(1),
  email: z.string().optional(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const sessionDataSchema = z.object({
  /** Bumped when the shape changes, so older cookies read as signed out. */
  version: z.literal(1),
  user: sessionUserSchema,
  accessToken: z.string().min(1),
  /** Epoch milliseconds (iron-session seals plain JSON: no Date objects). */
  accessTokenExpiresAt: z.number().int(),
  refreshToken: z.string().min(1),
  /** When Keycloak stops accepting the refresh token (its idle timeout), if it said. */
  refreshTokenExpiresAt: z.number().int().optional(),
  /** Kept for RP-initiated logout (`id_token_hint`). */
  idToken: z.string().min(1),
  csrfToken: z.string().min(1),
  signedInAt: z.number().int(),
});
export type SessionData = z.infer<typeof sessionDataSchema>;

/** The parts of a token endpoint response the session uses. */
export interface TokenResponse {
  readonly access_token: string;
  readonly refresh_token?: string;
  readonly id_token?: string;
  readonly expires_in?: number;
  readonly [parameter: string]: unknown;
}

/** Claims of the verified ID token. */
export interface IdTokenClaims {
  readonly sub: string;
  readonly [claim: string]: unknown;
}

/** Without `expires_in`, assume a minute: the session refreshes early rather than late. */
const DEFAULT_LIFETIME_SECONDS = 60;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * The user as the session shows them, from the ID token's claims. The tenant and roles come
 * from the same Keycloak mappers as the access token's; the API checks the access token
 * itself, so these only decide what the UI offers. A token without a valid tenant is refused.
 */
export function userFromClaims(claims: IdTokenClaims): SessionUser | undefined {
  const tenantId = z.uuid().safeParse(claims.tenant_id);
  if (!tenantId.success) return undefined;
  const roles = Array.isArray(claims.roles) ? claims.roles.filter(isRole) : [];
  const email = text(claims.email);
  return {
    sub: claims.sub,
    tenantId: tenantId.data,
    roles: [...new Set(roles)].sort(),
    name: text(claims.name) ?? text(claims.preferred_username) ?? email ?? 'Signed-in user',
    ...(email === undefined ? {} : { email }),
  };
}

function expiryOf(tokens: TokenResponse, now: number) {
  const lifetime = tokens.expires_in ?? DEFAULT_LIFETIME_SECONDS;
  // Keycloak's own parameter; 0 means the refresh token does not idle out (offline tokens).
  const refreshLifetime = tokens.refresh_expires_in;
  return {
    accessTokenExpiresAt: now + lifetime * 1_000,
    ...(typeof refreshLifetime === 'number' && refreshLifetime > 0
      ? { refreshTokenExpiresAt: now + refreshLifetime * 1_000 }
      : {}),
  };
}

/** A fresh session after sign-in, or undefined if the response lacks what a session needs. */
export function newSession(
  tokens: TokenResponse,
  claims: IdTokenClaims,
  csrfToken: string,
  now: number,
): SessionData | undefined {
  const user = userFromClaims(claims);
  if (user === undefined || tokens.refresh_token === undefined || tokens.id_token === undefined) {
    return undefined;
  }
  return {
    version: 1,
    user,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    idToken: tokens.id_token,
    csrfToken,
    signedInAt: now,
    ...expiryOf(tokens, now),
  };
}

/**
 * The session after a refresh. Keycloak rotates the refresh token and usually sends a new ID
 * token; anything it leaves out is kept. The user's tenant and roles are re-read when a new ID
 * token arrives, so a role change applies at the next refresh.
 */
export function refreshedSession(
  session: SessionData,
  tokens: TokenResponse,
  claims: IdTokenClaims | undefined,
  now: number,
): SessionData {
  const user = claims === undefined ? undefined : userFromClaims(claims);
  const { refreshTokenExpiresAt: _previous, ...rest } = session;
  return {
    ...rest,
    user: user ?? session.user,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? session.refreshToken,
    idToken: tokens.id_token ?? session.idToken,
    ...expiryOf(tokens, now),
  };
}

/** Refresh when the access token has less than `leewayMs` left. */
export function needsRefresh(session: SessionData, now: number, leewayMs = 60_000): boolean {
  return session.accessTokenExpiresAt - leewayMs <= now;
}

/** Keycloak would refuse the refresh token: the session is over. */
export function refreshTokenExpired(session: SessionData, now: number): boolean {
  return session.refreshTokenExpiresAt !== undefined && session.refreshTokenExpiresAt <= now;
}

/** The session in a cookie, if it has the current shape; anything else reads as signed out. */
export function parseSession(value: unknown): SessionData | undefined {
  const parsed = sessionDataSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
