import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import type { Actor } from '@safetyboard/shared';

import { requirePrincipal, type Principal } from '../auth/principal.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { TenantContext } from '../tenancy/tenant-context.js';

/** The caller's profile in the tenant: their `users` row. */
export interface Profile {
  readonly id: string;
  readonly displayName: string;
}

/** Row-level security limits the lookup to the request's tenant. */
export const PROFILE_SQL = `SELECT id, display_name FROM users WHERE keycloak_sub = $1`;

/**
 * Resolves the authenticated caller to their `users` row (by the token's `sub`), once per
 * request. Resource rules compare `users.id` (incidents' `reported_by`, actions' `owner_id`),
 * and audit entries name it as the actor. Roles still come from the token, the source of truth
 * for authorization (ADR-0005).
 *
 * The lookup runs in the request's tenant transaction, so a user of another tenant is never
 * found. A verified token without a matching row (an account provisioned in Keycloak but not
 * in this tenant) gets 403 where a profile is needed: the caller is known, but has no profile
 * to act as.
 */
@Injectable({ scope: Scope.REQUEST })
export class CurrentActor {
  private profile: Promise<Profile | null> | undefined;

  constructor(
    @Inject(REQUEST) private readonly request: object,
    private readonly tenant: TenantContext,
  ) {}

  /** The caller as an actor; 403 when they have no profile in this tenant. */
  async get(): Promise<Actor> {
    const principal = this.principal();
    const profile = await this.find(principal);
    if (profile === null) {
      throw new ProblemException('forbidden', 'Your account has no profile in this tenant.');
    }
    return { userId: profile.id, roles: principal.roles };
  }

  /** The caller's profile, or null when they have none in this tenant. */
  async profileOrNull(): Promise<Profile | null> {
    return this.find(this.principal());
  }

  /**
   * The caller for read-side permission decisions (which moves to offer). Without a profile
   * every write is refused, so such a caller is offered nothing, whatever their roles.
   */
  async forDecisions(): Promise<Actor> {
    const principal = this.principal();
    const profile = await this.find(principal);
    return profile === null
      ? { userId: '', roles: [] }
      : { userId: profile.id, roles: principal.roles };
  }

  private principal(): Principal {
    return requirePrincipal(this.request);
  }

  private find(principal: Principal): Promise<Profile | null> {
    this.profile ??= this.tenant.manager
      .query<{ id: string; display_name: string }[]>(PROFILE_SQL, [principal.subject])
      .then(([row]) => (row === undefined ? null : { id: row.id, displayName: row.display_name }));
    return this.profile;
  }
}
