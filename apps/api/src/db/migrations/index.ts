import { CreateSchema1795824000000 } from './1795824000000-create-schema.js';
import { TenantIsolation1795824000001 } from './1795824000001-tenant-isolation.js';
import { AppendOnlyAuditLog1795824000002 } from './1795824000002-append-only-audit-log.js';
import { IncidentReferenceCounters1795824000003 } from './1795824000003-incident-reference-counters.js';
import { TenantDirectory1795824000004 } from './1795824000004-tenant-directory.js';
import { AuditLogPublicId1795824000005 } from './1795824000005-audit-log-public-id.js';

/** Every migration, oldest first. Listed explicitly so the build needs no file globbing. */
export const MIGRATIONS = [
  CreateSchema1795824000000,
  TenantIsolation1795824000001,
  AppendOnlyAuditLog1795824000002,
  IncidentReferenceCounters1795824000003,
  TenantDirectory1795824000004,
  AuditLogPublicId1795824000005,
] as const;
