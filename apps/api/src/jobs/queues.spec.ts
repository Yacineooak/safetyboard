import { describe, expect, it } from 'vitest';

import {
  DEFAULT_JOB_OPTIONS,
  EXPORT_JOB_OPTIONS,
  exportJobSchema,
  jobId,
  kpiJobSchema,
  reminderJobSchema,
  utcDay,
} from './queues.js';

const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const USER = '55c3b478-763e-492a-ac82-35c7a7358c25';

describe('job payloads', () => {
  it('accept a fan-out, and a tenant job only with a valid tenant and day', () => {
    expect(kpiJobSchema.parse({ kind: 'fan-out' })).toEqual({ kind: 'fan-out' });
    expect(kpiJobSchema.parse({ kind: 'tenant', tenantId: ALDER, day: '2026-11-29' })).toEqual({
      kind: 'tenant',
      tenantId: ALDER,
      day: '2026-11-29',
    });
    for (const bad of [
      { kind: 'tenant', tenantId: 'alder-works', day: '2026-11-29' },
      { kind: 'tenant', tenantId: ALDER, day: 'yesterday' },
      { kind: 'tenant', tenantId: ALDER, day: '2026-11-29', extra: true },
      { kind: 'everything' },
    ]) {
      expect(kpiJobSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('carry the owner for reminder emails, and the requester for exports', () => {
    expect(
      reminderJobSchema.safeParse({
        kind: 'email',
        tenantId: ALDER,
        ownerId: USER,
        day: '2026-11-29',
      }).success,
    ).toBe(true);
    expect(
      exportJobSchema.safeParse({
        tenantId: ALDER,
        exportId: USER,
        requestedBy: USER,
        requestId: 'req-1',
        filters: { status: ['closed'] },
      }).success,
    ).toBe(true);
    expect(
      exportJobSchema.safeParse({
        tenantId: ALDER,
        exportId: USER,
        requestedBy: USER,
        requestId: 'req-1',
        filters: { tenant_id: ALDER },
      }).success,
    ).toBe(false);
  });
});

describe('job options and ids', () => {
  it('retry with exponential backoff and keep finished jobs bounded', () => {
    expect(DEFAULT_JOB_OPTIONS).toMatchObject({
      attempts: 5,
      backoff: { type: 'exponential', delay: 2_000 },
    });
    expect(EXPORT_JOB_OPTIONS).toMatchObject({ attempts: 3, removeOnComplete: { age: 86_400 } });
  });

  it("join id parts with dots, since BullMQ reserves ':'", () => {
    expect(jobId('kpi', ALDER, '2026-11-29')).toBe(`kpi.${ALDER}.2026-11-29`);
    expect(jobId('kpi', ALDER)).not.toContain(':');
  });

  it('name days in UTC', () => {
    expect(utcDay(new Date('2026-11-29T23:30:00-05:00'))).toBe('2026-11-30');
  });
});
