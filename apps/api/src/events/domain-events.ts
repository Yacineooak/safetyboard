import { Injectable, Scope } from '@nestjs/common';

import type { CorrectiveAction, Incident } from '../db/entities/index.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { EventBus, type EventType } from './event-bus.js';

/**
 * Announces changes to the tenant's live event stream once the request's transaction has
 * committed: a rolled-back change is never announced. Events carry ids and a little state for
 * display; clients fetch the full resource through the API, where access is checked.
 */
@Injectable({ scope: Scope.REQUEST })
export class DomainEvents {
  constructor(
    private readonly tenant: TenantContext,
    private readonly bus: EventBus,
  ) {}

  incident(type: Extract<EventType, `incident.${string}`>, incident: Incident): void {
    this.announce(type, {
      incident_id: incident.id,
      reference: incident.reference,
      status: incident.status,
      severity: incident.severity,
      version: incident.version,
    });
  }

  action(action: CorrectiveAction): void {
    this.announce('action.updated', {
      action_id: action.id,
      incident_id: action.incidentId,
      status: action.status,
      version: action.version,
    });
  }

  private announce(type: EventType, data: Record<string, unknown>): void {
    const tenantId = this.tenant.tenantId;
    this.tenant.afterCommit(async () => {
      await this.bus.publish(tenantId, type, data);
    });
  }
}
