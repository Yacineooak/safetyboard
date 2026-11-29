import { Attachment } from './attachment.entity.js';
import { AuditLogEntry } from './audit-log-entry.entity.js';
import { CorrectiveAction } from './corrective-action.entity.js';
import { IdempotencyKey } from './idempotency-key.entity.js';
import { Incident } from './incident.entity.js';
import { IncidentReferenceCounter } from './incident-reference-counter.entity.js';
import { KpiDaily } from './kpi-daily.entity.js';
import { Site } from './site.entity.js';
import { Tenant } from './tenant.entity.js';
import { User } from './user.entity.js';

export {
  Attachment,
  AuditLogEntry,
  CorrectiveAction,
  IdempotencyKey,
  Incident,
  IncidentReferenceCounter,
  KpiDaily,
  Site,
  Tenant,
  User,
};

/**
 * Every mapped table. The schema itself is defined by the migrations, never synchronized from
 * these classes; an integration test checks that both describe the same columns.
 */
export const ENTITIES = [
  Tenant,
  User,
  Site,
  Incident,
  CorrectiveAction,
  Attachment,
  AuditLogEntry,
  KpiDaily,
  IdempotencyKey,
  IncidentReferenceCounter,
] as const;
