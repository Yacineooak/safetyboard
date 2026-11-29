import type { Role } from '@safetyboard/shared';

import type { TenantId } from '../tenancy/tenant-id.js';

/** The verified caller of a request, built from the claims of their access token. */
export interface Principal {
  /** The Keycloak user id (`sub`), stored as `users.keycloak_sub`. */
  readonly subject: string;
  /** The `tenant_id` claim. Every query of the request runs in this tenant. */
  readonly tenantId: TenantId;
  /** Application roles from the `roles` claim. Values that are not application roles are dropped. */
  readonly roles: readonly Role[];
  /** The token's `exp`: long-lived responses (event streams) end here. */
  readonly expiresAt: Date;
}

/** Why a request has no principal. Only the authorization guard turns this into a response. */
export type AuthenticationFailure =
  /** No `Authorization: Bearer` header. */
  | 'missing'
  /** The header or the token is not well-formed. */
  | 'malformed'
  | 'expired'
  | 'not-yet-valid'
  | 'signature'
  | 'algorithm'
  /** No key in the issuer's key set matches the token's `kid`. */
  | 'unknown-key'
  | 'issuer'
  | 'audience'
  /** Not an access token (for example an ID token), or a required claim is missing or invalid. */
  | 'claims'
  /** No `tenant_id` claim, or one that is not a UUID. */
  | 'tenant'
  /** The issuer's key set cannot be fetched: not the caller's fault. */
  | 'key-set-unavailable';

// Keyed by the request object, like the request tenant: nothing a client sends can set them.
const principals = new WeakMap<object, Principal>();
const failures = new WeakMap<object, AuthenticationFailure>();

/** Called by the authentication guard, and only with a principal from a verified token. */
export function setRequestPrincipal(request: object, principal: Principal): void {
  principals.set(request, principal);
}

export function principalOf(request: object): Principal | undefined {
  return principals.get(request);
}

/**
 * The principal of a request that must have one. Reachable without one only from a route that
 * does not authenticate its caller (`@Public()`), where asking for the caller is a bug: 500.
 */
export function requirePrincipal(request: object): Principal {
  const principal = principals.get(request);
  if (principal === undefined) {
    throw new Error('The caller was asked for on a route that does not authenticate them');
  }
  return principal;
}

export function setAuthenticationFailure(request: object, failure: AuthenticationFailure): void {
  failures.set(request, failure);
}

export function authenticationFailureOf(request: object): AuthenticationFailure | undefined {
  return failures.get(request);
}
