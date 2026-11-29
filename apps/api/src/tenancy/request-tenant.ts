import type { EntityManager } from 'typeorm';

import type { TenantId } from './tenant-id.js';

/** The tenant a unit of work runs for, and the transaction every query must go through. */
export interface TenantScope {
  readonly tenantId: TenantId;
  readonly manager: EntityManager;
  /**
   * Runs `callback` once the transaction has committed, never if it rolls back: for side
   * effects others observe (live events), which must not announce a change that did not happen.
   */
  readonly afterCommit: (callback: () => Promise<void> | void) => void;
}

// Keyed by the request object, so nothing a client sends (headers, body, query) can reach them.
const tenants = new WeakMap<object, TenantId>();
const scopes = new WeakMap<object, TenantScope>();

/**
 * Records the tenant a request was authenticated for. Only the authentication guard calls it,
 * with the `tenant_id` claim of a verified token; the tenant is never read from client input.
 */
export function setRequestTenant(request: object, tenantId: TenantId): void {
  tenants.set(request, tenantId);
}

export function requestTenantOf(request: object): TenantId | undefined {
  return tenants.get(request);
}

/** Set by the tenant transaction interceptor for exactly as long as the transaction is open. */
export function bindTenantScope(request: object, scope: TenantScope): void {
  scopes.set(request, scope);
}

export function unbindTenantScope(request: object): void {
  scopes.delete(request);
}

export function tenantScopeOf(request: object): TenantScope | undefined {
  return scopes.get(request);
}
