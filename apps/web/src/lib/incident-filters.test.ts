import { describe, expect, it } from 'vitest';

import {
  incidentsHref,
  isFiltered,
  OPEN_STATUSES,
  PAGE_SIZE,
  parseIncidentFilters,
  toExportBody,
  toIncidentQuery,
} from './incident-filters';

const SITE = '11111111-1111-4111-8111-111111111111';

describe('incident filters', () => {
  it('read a view from the URL', () => {
    expect(
      parseIncidentFilters({
        status: 'open',
        severity: 'high',
        site_id: SITE,
        q: '  pallet ',
        sort: '-severity',
        cursor: 'abc',
      }),
    ).toEqual({
      status: 'open',
      severity: 'high',
      siteId: SITE,
      q: 'pallet',
      sort: '-severity',
      cursor: 'abc',
    });
  });

  it('drop anything unknown or malformed, and default the sort', () => {
    expect(
      parseIncidentFilters({
        status: 'deleted',
        severity: ['critical', 'low'],
        site_id: 'alder',
        q: '',
        sort: 'password',
        cursor: 'x'.repeat(1_001),
      }),
    ).toEqual({ severity: 'critical', sort: '-created_at' });
    expect(parseIncidentFilters({ q: 'x'.repeat(300) }).q).toHaveLength(100);
  });

  it('turn into the API query, "open" meaning every status but closed', () => {
    expect(toIncidentQuery(parseIncidentFilters({ status: 'open', site_id: SITE }))).toEqual({
      limit: PAGE_SIZE,
      sort: '-created_at',
      status: OPEN_STATUSES.join(','),
      site_id: SITE,
    });
    expect(OPEN_STATUSES).not.toContain('closed');
    expect(toIncidentQuery(parseIncidentFilters({ status: 'closed', q: 'rack' }))).toMatchObject({
      status: 'closed',
      q: 'rack',
    });
  });

  it('turn into an export request without paging or sorting', () => {
    expect(
      toExportBody(parseIncidentFilters({ status: 'reported', severity: 'low', cursor: 'c' })),
    ).toEqual({ status: ['reported'], severity: ['low'] });
    expect(toExportBody(parseIncidentFilters({}))).toEqual({});
  });

  it('write short URLs that read back the same', () => {
    expect(incidentsHref({})).toBe('/incidents');
    expect(incidentsHref({ sort: '-created_at', q: '' })).toBe('/incidents');
    const href = incidentsHref({
      status: 'open',
      severity: 'high',
      siteId: SITE,
      q: 'a b',
      sort: 'severity',
    });
    expect(href).toBe(`/incidents?status=open&severity=high&site_id=${SITE}&q=a+b&sort=severity`);
    const params = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseIncidentFilters(params)).toEqual({
      status: 'open',
      severity: 'high',
      siteId: SITE,
      q: 'a b',
      sort: 'severity',
    });
  });

  it('know when the view is narrowed', () => {
    expect(isFiltered(parseIncidentFilters({ sort: 'severity', cursor: 'c' }))).toBe(false);
    expect(isFiltered(parseIncidentFilters({ q: 'x' }))).toBe(true);
  });
});
