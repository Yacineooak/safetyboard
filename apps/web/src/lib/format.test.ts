import { describe, expect, it } from 'vitest';

import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatRelative,
  localDateTimeToIso,
  nowForDateTimeInput,
  utcToday,
} from './format';

const NOW = Date.parse('2026-11-29T12:00:00Z');

describe('format', () => {
  it('writes dates and times the same way on every server', () => {
    expect(formatDate('2026-11-29')).toBe('29 Nov 2026');
    expect(formatDate('2026-11-29T23:30:00Z')).toBe('29 Nov 2026');
    expect(formatDateTime('2026-11-29T14:05:00Z')).toBe('29 Nov 2026, 14:05 UTC');
  });

  it('says how long ago, or how soon', () => {
    expect(formatRelative('2026-11-29T11:59:30Z', NOW)).toBe('just now');
    expect(formatRelative('2026-11-29T11:00:00Z', NOW)).toBe('1 hour ago');
    expect(formatRelative('2026-11-27T12:00:00Z', NOW)).toBe('2 days ago');
    expect(formatRelative('2026-12-01T12:00:00Z', NOW)).toBe('in 2 days');
    expect(formatRelative('2026-11-28T12:00:00Z', NOW)).toBe('yesterday');
  });

  it('sizes files in B, KB and MB', () => {
    expect(formatBytes(12)).toBe('12 B');
    expect(formatBytes(839_680)).toBe('820 KB');
    expect(formatBytes(10 * 1_024 * 1_024)).toBe('10.0 MB');
  });

  it('turns a local date-time input into an ISO timestamp, and back', () => {
    expect(localDateTimeToIso('not a date')).toBeUndefined();
    const iso = localDateTimeToIso('2026-11-29T14:05');
    expect(iso).toMatch(/^2026-11-29T\d\d:05:00\.000Z$/);
    expect(nowForDateTimeInput(new Date(iso ?? ''))).toBe('2026-11-29T14:05');
    expect(utcToday(NOW)).toBe('2026-11-29');
  });
});
