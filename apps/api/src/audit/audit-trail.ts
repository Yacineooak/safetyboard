import type { IncomingMessage } from 'node:http';

import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';

import { requestIdOf } from '../common/http/request-id.js';
import { AuditLogEntry } from '../db/entities/index.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';

export { changesBetween, snapshotOf, type AuditedFields } from './audit-diff.js';

export type AuditEntityType = 'site' | 'incident' | 'corrective_action' | 'attachment' | 'export';

export type AuditAction =
  | 'site.created'
  | 'site.updated'
  | 'site.deleted'
  | 'incident.created'
  | 'incident.updated'
  | 'incident.transitioned'
  | 'action.created'
  | 'action.updated'
  | 'action.completed'
  | 'attachment.created'
  | 'export.created';

/**
 * Writes audit entries in the request's tenant transaction, so an entry exists exactly when
 * the change it describes was committed: a failed request rolls both back. The table is
 * append-only for every role (migration 1795824000002); this class only ever inserts.
 */
@Injectable({ scope: Scope.REQUEST })
export class AuditTrail {
  constructor(
    @Inject(REQUEST) private readonly request: IncomingMessage,
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
  ) {}

  async record(entry: {
    readonly action: AuditAction;
    readonly entityType: AuditEntityType;
    readonly entityId: string;
    readonly diff: Record<string, unknown>;
  }): Promise<void> {
    const actor = await this.actor.get();
    const repository = this.tenant.getRepository(AuditLogEntry);
    await repository.save(
      repository.create({
        tenantId: this.tenant.tenantId,
        actorId: actor.userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        diff: entry.diff,
        requestId: requestIdOf(this.request),
      }),
    );
  }
}
