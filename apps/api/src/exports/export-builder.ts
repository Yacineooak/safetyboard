import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { insertAuditEntry } from '../audit/audit-trail.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { toCsv } from './csv.js';
import { MAX_EXPORT_ROWS, type ExportIncidents } from './exports.schemas.js';

interface IncidentRow {
  readonly reference: string;
  readonly title: string;
  readonly severity: string;
  readonly status: string;
  readonly site: string;
  readonly occurred_at: Date;
  readonly reported_by: string;
  readonly assigned_to: string | null;
  readonly created_at: Date;
  readonly closed_at: Date | null;
}

/**
 * Row-level security scopes every table in the query, and the joins also match on tenant_id,
 * as the composite foreign keys do. Filters are bound parameters; a NULL one matches all.
 */
export const EXPORT_INCIDENTS_SQL = `
  SELECT i.reference, i.title, i.severity, i.status, s.name AS site, i.occurred_at,
         r.display_name AS reported_by, a.display_name AS assigned_to, i.created_at, i.closed_at
    FROM incidents i
    JOIN sites s ON s.tenant_id = i.tenant_id AND s.id = i.site_id
    JOIN users r ON r.tenant_id = i.tenant_id AND r.id = i.reported_by
    LEFT JOIN users a ON a.tenant_id = i.tenant_id AND a.id = i.assigned_to
   WHERE ($1::text[] IS NULL OR i.status = ANY($1::text[]))
     AND ($2::text[] IS NULL OR i.severity = ANY($2::text[]))
     AND ($3::uuid IS NULL OR i.site_id = $3::uuid)
     AND ($4::timestamptz IS NULL OR i.occurred_at >= $4::timestamptz)
     AND ($5::timestamptz IS NULL OR i.occurred_at < $5::timestamptz)
   ORDER BY i.created_at, i.id
   LIMIT $6`;

const COLUMNS: Parameters<typeof toCsv<IncidentRow>>[0] = [
  { header: 'reference', value: (row) => row.reference },
  { header: 'title', value: (row) => row.title },
  { header: 'severity', value: (row) => row.severity },
  { header: 'status', value: (row) => row.status },
  { header: 'site', value: (row) => row.site },
  { header: 'occurred_at', value: (row) => row.occurred_at },
  { header: 'reported_by', value: (row) => row.reported_by },
  { header: 'assigned_to', value: (row) => row.assigned_to },
  { header: 'created_at', value: (row) => row.created_at },
  { header: 'closed_at', value: (row) => row.closed_at },
];

export const EXPORT_CONTENT_TYPE = 'text/csv; charset=utf-8';

/** Where an export's file lives, by tenant and id: the API presigns it on request. */
export function exportKey(tenantId: string, exportId: string): string {
  return `${tenantId}/exports/${exportId}.csv`;
}

export interface BuiltExport {
  readonly key: string;
  readonly rows: number;
  readonly filename: string;
  /** Set when more incidents matched than an export holds; the file has the first ones. */
  readonly truncated: boolean;
}

/**
 * Builds the CSV of the tenant's matching incidents and stores it in the exports bucket, whose
 * lifecycle rule deletes it after a day. Runs in the job's tenant transaction; the audit entry
 * commits only with a stored file.
 */
@Injectable()
export class ExportBuilder {
  constructor(private readonly storage: ObjectStorage) {}

  async build(
    manager: EntityManager,
    job: {
      readonly tenantId: string;
      readonly exportId: string;
      readonly requestedBy: string;
      readonly requestId: string;
      readonly filters: ExportIncidents;
    },
    progress: (percent: number) => Promise<void>,
  ): Promise<BuiltExport> {
    const { filters } = job;
    const matched = await manager.query<IncidentRow[]>(EXPORT_INCIDENTS_SQL, [
      filters.status ?? null,
      filters.severity ?? null,
      filters.site_id ?? null,
      filters.occurred_after ?? null,
      filters.occurred_before ?? null,
      MAX_EXPORT_ROWS + 1,
    ]);
    await progress(40);
    const rows = matched.slice(0, MAX_EXPORT_ROWS);
    const csv = toCsv(COLUMNS, rows);
    await progress(70);

    const key = exportKey(job.tenantId, job.exportId);
    await this.storage.put(this.storage.exportsBucket, key, csv, EXPORT_CONTENT_TYPE);
    await progress(90);

    const built: BuiltExport = {
      key,
      rows: rows.length,
      filename: `incidents-${new Date().toISOString().slice(0, 10)}.csv`,
      truncated: matched.length > MAX_EXPORT_ROWS,
    };
    await insertAuditEntry(manager, {
      tenantId: job.tenantId,
      actorId: job.requestedBy,
      requestId: job.requestId,
      action: 'export.created',
      entityType: 'export',
      entityId: job.exportId,
      diff: { kind: 'incidents', rows: built.rows, truncated: built.truncated, filters },
    });
    return built;
  }
}
