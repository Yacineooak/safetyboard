import type { EntityManager } from 'typeorm';

/** Mean time to close covers incidents closed in the 30 days up to the aggregated day. */
export const CLOSE_WINDOW_DAYS = 30;

/**
 * The tenant's figures for `day`, upserted into `kpi_daily`, in the tenant transaction (RLS
 * scopes every subquery). Running it again for the same day replaces the row, so retries and
 * re-runs are harmless.
 *
 * - open_incidents: incidents that are not closed;
 * - overdue_actions: open or in-progress actions due before `day`;
 * - mean_hours_to_close: average hours from report to closure, over the window, or null;
 * - severity_counts: open incidents per severity.
 */
export const AGGREGATE_KPIS_SQL = `
  INSERT INTO kpi_daily (tenant_id, day, open_incidents, overdue_actions, mean_hours_to_close,
                         severity_counts)
  SELECT $1::uuid, $2::date,
         (SELECT count(*) FROM incidents WHERE status <> 'closed'),
         (SELECT count(*) FROM corrective_actions
           WHERE status IN ('open', 'in_progress') AND due_date < $2::date),
         (SELECT round((avg(extract(epoch FROM closed_at - created_at)) / 3600)::numeric, 2)
            FROM incidents
           WHERE closed_at >= $2::date - ${String(CLOSE_WINDOW_DAYS)} AND closed_at < $2::date + 1),
         coalesce((SELECT jsonb_object_agg(severity, open) FROM (
                     SELECT severity, count(*)::int AS open FROM incidents
                      WHERE status <> 'closed' GROUP BY severity) per_severity), '{}'::jsonb)
  ON CONFLICT (tenant_id, day) DO UPDATE SET
    open_incidents = EXCLUDED.open_incidents,
    overdue_actions = EXCLUDED.overdue_actions,
    mean_hours_to_close = EXCLUDED.mean_hours_to_close,
    severity_counts = EXCLUDED.severity_counts
  RETURNING open_incidents, overdue_actions`;

export async function aggregateKpis(
  manager: EntityManager,
  tenantId: string,
  day: string,
): Promise<{ open_incidents: number; overdue_actions: number } | undefined> {
  // The upsert returns exactly the stored row; it becomes the job's result, for inspection.
  const [row] = await manager.query<{ open_incidents: number; overdue_actions: number }[]>(
    AGGREGATE_KPIS_SQL,
    [tenantId, day],
  );
  return row;
}

/** Idempotency keys older than this are deleted: retries happen within minutes, not days. */
export const IDEMPOTENCY_KEY_RETENTION_HOURS = 24;

export async function purgeIdempotencyKeys(manager: EntityManager): Promise<number> {
  const result = await manager.query<[unknown[], number]>(
    `DELETE FROM idempotency_keys
      WHERE created_at < now() - make_interval(hours => ${String(IDEMPOTENCY_KEY_RETENTION_HOURS)})`,
  );
  return result[1];
}
