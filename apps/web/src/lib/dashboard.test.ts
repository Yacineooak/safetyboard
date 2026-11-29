import { describe, expect, it } from 'vitest';

import { incidentsBySite, severityByWeek, trendStart, weekStart, WEEKS } from './dashboard';

// A Sunday.
const NOW = Date.parse('2026-11-29T18:00:00Z');

describe('weeks', () => {
  it('start on Monday, in UTC', () => {
    expect(weekStart(NOW)).toBe('2026-11-23');
    expect(weekStart(Date.parse('2026-11-23T00:00:00Z'))).toBe('2026-11-23');
    expect(weekStart(Date.parse('2026-11-22T23:59:59Z'))).toBe('2026-11-16');
  });

  it('span twelve weeks up to this one', () => {
    expect(trendStart(NOW)).toBe('2026-09-07T00:00:00.000Z');
  });
});

describe('severityByWeek', () => {
  it('counts incidents per week and severity, and keeps empty weeks', () => {
    const rows = severityByWeek(
      [
        { occurred_at: '2026-11-24T10:00:00Z', severity: 'high' },
        { occurred_at: '2026-11-25T10:00:00Z', severity: 'high' },
        { occurred_at: '2026-11-29T17:00:00Z', severity: 'low' },
        { occurred_at: '2026-09-07T00:00:00Z', severity: 'critical' },
        // Outside the window: ignored.
        { occurred_at: '2026-09-06T23:00:00Z', severity: 'medium' },
      ],
      NOW,
    );
    expect(rows).toHaveLength(WEEKS);
    expect(rows[0]).toEqual({ week: '2026-09-07', low: 0, medium: 0, high: 0, critical: 1 });
    expect(rows.at(-1)).toEqual({ week: '2026-11-23', low: 1, medium: 0, high: 2, critical: 0 });
    expect(
      rows.slice(1, -1).every((row) => row.low + row.medium + row.high + row.critical === 0),
    ).toBe(true);
  });
});

describe('incidentsBySite', () => {
  const sites = ['A', 'B', 'C', 'D'].map((name) => ({
    id: name.toLowerCase(),
    name: `Site ${name}`,
  }));

  it('counts per site, busiest first, ties by name', () => {
    expect(
      incidentsBySite(
        [{ site_id: 'b' }, { site_id: 'a' }, { site_id: 'b' }, { site_id: 'x' }],
        sites,
      ),
    ).toEqual([
      { site: 'Site B', count: 2 },
      { site: 'Site A', count: 1 },
      { site: 'Unknown site', count: 1 },
    ]);
  });

  it('groups the long tail', () => {
    const incidents = ['a', 'a', 'a', 'b', 'b', 'c', 'd'].map((site_id) => ({ site_id }));
    expect(incidentsBySite(incidents, sites, 3)).toEqual([
      { site: 'Site A', count: 3 },
      { site: 'Site B', count: 2 },
      { site: 'Other sites', count: 2 },
    ]);
  });
});
