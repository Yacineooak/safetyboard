import { SEVERITIES } from '@safetyboard/shared';
import { z } from 'zod';

/** Twelve weeks, what the dashboard's trend shows. */
export const DEFAULT_KPI_DAYS = 84;
export const MAX_KPI_DAYS = 366;

const DAY_MS = 86_400_000;

export const kpiQuerySchema = z
  .strictObject({
    from: z.iso
      .date()
      .optional()
      .meta({ description: 'First day (UTC); defaults to 84 days ago.' }),
    to: z.iso.date().optional().meta({ description: 'Last day (UTC); defaults to today.' }),
  })
  .refine(
    ({ from, to }) => from === undefined || to === undefined || from <= to,
    'from must not be after to',
  );
export type KpiQuery = z.infer<typeof kpiQuerySchema>;

export const kpiDaySchema = z
  .object({
    day: z.iso.date(),
    open_incidents: z.number().int(),
    overdue_actions: z.number().int(),
    mean_hours_to_close: z
      .number()
      .nullable()
      .meta({ description: 'Over incidents closed in the 30 days up to the day; null if none.' }),
    severity_counts: z.object(Object.fromEntries(SEVERITIES.map((s) => [s, z.number().int()]))),
  })
  .meta({ id: 'KpiDay' });
export const kpiListSchema = z.object({ items: z.array(kpiDaySchema) }).meta({ id: 'KpiList' });
export type KpiList = z.infer<typeof kpiListSchema>;

/** The range asked for, bounded to {@link MAX_KPI_DAYS} ending at `to`. */
export function kpiRange(query: KpiQuery, now: Date = new Date()): { from: string; to: string } {
  const to = query.to ?? now.toISOString().slice(0, 10);
  const earliest = new Date(Date.parse(to) - (MAX_KPI_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const fallback = new Date(Date.parse(to) - (DEFAULT_KPI_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const from = query.from ?? fallback;
  return { from: from < earliest ? earliest : from, to };
}
