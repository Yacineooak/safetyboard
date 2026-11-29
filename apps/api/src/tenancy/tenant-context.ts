import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import type { EntityManager, EntityTarget, ObjectLiteral, Repository } from 'typeorm';

import { tenantScopeOf, type TenantScope } from './request-tenant.js';
import type { TenantId } from './tenant-id.js';

/** Thrown when tenant data is accessed outside a tenant transaction: a programming error. */
export class TenantScopeMissingError extends Error {
  constructor() {
    super('Tenant data was accessed outside a tenant transaction');
    this.name = 'TenantScopeMissingError';
  }
}

/**
 * The request's tenant and its transaction, injected into repositories and services. It is
 * request-scoped, and resolves the transaction lazily on each call: Nest builds request-scoped
 * providers before guards and interceptors run, so the transaction does not exist yet at
 * construction time. Repositories obtained here run every query on the request's transaction,
 * where `app.tenant_id` is set; there is no way to get a repository on another connection.
 */
@Injectable({ scope: Scope.REQUEST })
export class TenantContext {
  constructor(@Inject(REQUEST) private readonly request: object) {}

  get tenantId(): TenantId {
    return this.scope().tenantId;
  }

  get manager(): EntityManager {
    return this.scope().manager;
  }

  getRepository<Entity extends ObjectLiteral>(target: EntityTarget<Entity>): Repository<Entity> {
    return this.manager.getRepository(target);
  }

  /** See {@link TenantScope.afterCommit}. */
  afterCommit(callback: () => Promise<void> | void): void {
    this.scope().afterCommit(callback);
  }

  private scope(): TenantScope {
    const scope = tenantScopeOf(this.request);
    if (scope === undefined) throw new TenantScopeMissingError();
    return scope;
  }
}
