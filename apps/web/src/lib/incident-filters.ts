import {
  INCIDENT_STATUSES,
  type IncidentStatus,
  SEVERITIES,
  type Severity,
} from '@safetyboard/shared';
import { z } from '@/lib/zod';

/**
 * The incidents list's view lives in the URL (`/incidents?status=open&severity=high`), so it
 * can be bookmarked, shared and restored with the back button.
 */
export const INCIDENT_SORTS = [
  '-created_at',
  'created_at',
  '-occurred_at',
  'occurred_at',
  '-updated_at',
  '-severity',
  'severity',
] as const;
export type IncidentSort = (typeof INCIDENT_SORTS)[number];

/** "open" is shorthand for every status but closed. */
export const OPEN = 'open';
export const OPEN_STATUSES: readonly IncidentStatus[] = INCIDENT_STATUSES.filter(
  (status) => status !== 'closed',
);

export interface IncidentFilters {
  readonly status?: IncidentStatus | typeof OPEN;
  readonly severity?: Severity;
  readonly siteId?: string;
  readonly q?: string;
  readonly sort: IncidentSort;
  readonly cursor?: string;
}

export const PAGE_SIZE = 25;

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  const single = Array.isArray(value) ? value[0] : value;
  return single === undefined || single.trim() === '' ? undefined : single.trim();
}

const oneOf = <T extends string>(values: readonly T[], value: string | undefined): T | undefined =>
  values.find((candidate) => candidate === value);

/** Reads the view from the URL; anything unknown or malformed is dropped, never sent on. */
export function parseIncidentFilters(params: SearchParams): IncidentFilters {
  const status = first(params.status);
  const siteId = z.uuid().safeParse(first(params.site_id));
  const q = first(params.q)?.slice(0, 100);
  const cursor = first(params.cursor);
  const severity = oneOf(SEVERITIES, first(params.severity));
  return {
    sort: oneOf(INCIDENT_SORTS, first(params.sort)) ?? '-created_at',
    ...(status === OPEN || oneOf(INCIDENT_STATUSES, status) !== undefined
      ? { status: status as IncidentStatus | typeof OPEN }
      : {}),
    ...(severity === undefined ? {} : { severity }),
    ...(siteId.success ? { siteId: siteId.data } : {}),
    ...(q === undefined ? {} : { q }),
    ...(cursor === undefined || cursor.length > 1_000 ? {} : { cursor }),
  };
}

function statuses(filters: IncidentFilters): readonly IncidentStatus[] | undefined {
  if (filters.status === undefined) return undefined;
  return filters.status === OPEN ? OPEN_STATUSES : [filters.status];
}

/** The `GET /api/v1/incidents` query for the view. */
export function toIncidentQuery(filters: IncidentFilters) {
  const status = statuses(filters);
  return {
    limit: PAGE_SIZE,
    sort: filters.sort,
    ...(status === undefined ? {} : { status: status.join(',') }),
    ...(filters.severity === undefined ? {} : { severity: filters.severity }),
    ...(filters.siteId === undefined ? {} : { site_id: filters.siteId }),
    ...(filters.q === undefined ? {} : { q: filters.q }),
    ...(filters.cursor === undefined ? {} : { cursor: filters.cursor }),
  };
}

/** The same view as a CSV export request (exports ignore paging and sorting). */
export function toExportBody(filters: IncidentFilters) {
  const status = statuses(filters);
  return {
    ...(status === undefined ? {} : { status: [...status] }),
    ...(filters.severity === undefined ? {} : { severity: [filters.severity] }),
    ...(filters.siteId === undefined ? {} : { site_id: filters.siteId }),
  };
}

/** The URL of a view, defaults left out so the address stays short. */
export function incidentsHref(filters: Partial<IncidentFilters>): string {
  const params = new URLSearchParams();
  if (filters.status !== undefined) params.set('status', filters.status);
  if (filters.severity !== undefined) params.set('severity', filters.severity);
  if (filters.siteId !== undefined) params.set('site_id', filters.siteId);
  if (filters.q !== undefined && filters.q !== '') params.set('q', filters.q);
  if (filters.sort !== undefined && filters.sort !== '-created_at')
    params.set('sort', filters.sort);
  if (filters.cursor !== undefined) params.set('cursor', filters.cursor);
  const search = params.toString();
  return search === '' ? '/incidents' : `/incidents?${search}`;
}

/** Whether any filter narrows the list (for the empty state's wording). */
export function isFiltered(filters: IncidentFilters): boolean {
  return (
    filters.status !== undefined ||
    filters.severity !== undefined ||
    filters.siteId !== undefined ||
    filters.q !== undefined
  );
}
