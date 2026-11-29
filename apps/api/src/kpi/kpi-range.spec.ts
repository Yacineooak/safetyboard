import { describe, expect, it } from 'vitest';

import { kpiQuerySchema, kpiRange } from './kpi-range.js';

const now = new Date('2026-11-29T12:00:00Z');

describe('kpiRange', () => {
  it('defaults to the twelve weeks up to today', () => {
    expect(kpiRange({}, now)).toEqual({ from: '2026-09-07', to: '2026-11-29' });
  });

  it('keeps an explicit range, and bounds it to a year ending at `to`', () => {
    expect(kpiRange({ from: '2026-11-01', to: '2026-11-15' }, now)).toEqual({
      from: '2026-11-01',
      to: '2026-11-15',
    });
    expect(kpiRange({ from: '2020-01-01', to: '2026-11-29' }, now)).toEqual({
      from: '2025-11-29',
      to: '2026-11-29',
    });
  });

  it('rejects a range that ends before it starts, and unknown parameters', () => {
    expect(kpiQuerySchema.safeParse({ from: '2026-11-15', to: '2026-11-01' }).success).toBe(false);
    expect(kpiQuerySchema.safeParse({ tenant_id: 'x' }).success).toBe(false);
    expect(kpiQuerySchema.safeParse({ from: '29/11/2026' }).success).toBe(false);
  });
});
