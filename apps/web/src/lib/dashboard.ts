import type { Severity } from '@safetyboard/shared';

/** The dashboard's trend window. */
export const WEEKS = 12;
const DAY_MS = 24 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;

/** The Monday (UTC) of the week holding `time`, as `YYYY-MM-DD`. */
export function weekStart(time: number): string {
  const date = new Date(time);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - sinceMonday),
  )
    .toISOString()
    .slice(0, 10);
}

/** The first moment of the trend window: the Monday `WEEKS - 1` weeks before this one. */
export function trendStart(now: number): string {
  return `${weekStart(now - (WEEKS - 1) * WEEK_MS)}T00:00:00.000Z`;
}

export type WeekCounts = { readonly week: string } & Readonly<Record<Severity, number>>;

/** Incidents per week and severity, by when they occurred, oldest week first (12 rows). */
export function severityByWeek(
  incidents: readonly { readonly occurred_at: string; readonly severity: Severity }[],
  now: number,
): WeekCounts[] {
  const first = Date.parse(trendStart(now));
  const weeks = Array.from({ length: WEEKS }, (_, index) => weekStart(first + index * WEEK_MS));
  const rows = weeks.map((week) => ({ week, low: 0, medium: 0, high: 0, critical: 0 }));
  const byWeek = new Map(rows.map((row) => [row.week, row]));
  for (const incident of incidents) {
    const row = byWeek.get(weekStart(Date.parse(incident.occurred_at)));
    if (row !== undefined) row[incident.severity] += 1;
  }
  return rows;
}

/** Incidents per site, busiest first, the rest grouped once there are more than `top`. */
export function incidentsBySite(
  incidents: readonly { readonly site_id: string }[],
  sites: readonly { readonly id: string; readonly name: string }[],
  top = 6,
): { readonly site: string; readonly count: number }[] {
  const names = new Map(sites.map((site) => [site.id, site.name]));
  const counts = new Map<string, number>();
  for (const incident of incidents) {
    const name = names.get(incident.site_id) ?? 'Unknown site';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const sorted = [...counts]
    .map(([site, count]) => ({ site, count }))
    .sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  if (sorted.length <= top) return sorted;
  const rest = sorted.slice(top - 1).reduce((sum, entry) => sum + entry.count, 0);
  return [...sorted.slice(0, top - 1), { site: 'Other sites', count: rest }];
}
