import type { EntityManager } from 'typeorm';

/**
 * Hands out the next reference of the tenant for the current year (UTC) with one atomic
 * upsert on `incident_reference_counters`. Concurrent creates queue on the counter row until
 * the holder commits, so numbers are never reused; a rolled-back create leaves a gap, which is
 * harmless. The first number of a year continues after the highest reference already stored.
 * Runs in the tenant transaction: row-level security scopes both tables.
 */
export const NEXT_REFERENCE_SQL = `
  WITH current_year AS (
    SELECT extract(year FROM now() AT TIME ZONE 'UTC')::integer AS year
  )
  INSERT INTO incident_reference_counters AS counter (tenant_id, year, last_number)
  SELECT $1, current_year.year, 1 + coalesce((
      SELECT max(substring(i.reference FROM 10)::integer)
        FROM incidents i
       WHERE i.reference LIKE 'INC-' || current_year.year || '-%'
    ), 0)
    FROM current_year
  ON CONFLICT (tenant_id, year) DO UPDATE SET last_number = counter.last_number + 1
  RETURNING year, last_number`;

/** `INC-<year>-<number>`, the number zero-padded to at least four digits. */
export function formatReference(year: number, number: number): string {
  return `INC-${String(year)}-${String(number).padStart(4, '0')}`;
}

export async function nextReference(manager: EntityManager, tenantId: string): Promise<string> {
  const [row] = await manager.query<{ year: number; last_number: number }[]>(NEXT_REFERENCE_SQL, [
    tenantId,
  ]);
  if (row === undefined) throw new Error('The reference counter returned no row');
  return formatReference(row.year, row.last_number);
}
