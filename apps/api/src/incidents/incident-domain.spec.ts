import { describe, expect, it } from 'vitest';

import { todayUtc, toActionDto, updateActionSchema } from '../actions/actions.schemas.js';
import { CorrectiveAction } from '../db/entities/index.js';
import { formatReference } from './incident-references.js';
import {
  createIncidentSchema,
  FUTURE_TOLERANCE_MS,
  listIncidentsQuerySchema,
  updateIncidentSchema,
} from './incidents.schemas.js';

describe('incident references', () => {
  it('zero-pads to four digits and grows beyond them', () => {
    expect(formatReference(2026, 1)).toBe('INC-2026-0001');
    expect(formatReference(2026, 42)).toBe('INC-2026-0042');
    expect(formatReference(2027, 12345)).toBe('INC-2027-12345');
  });
});

describe('incident schemas', () => {
  const valid = {
    site_id: '8c670997-b241-4217-b1b9-0f25fffe5ec1',
    title: 'Spill',
    description: 'Oil on the floor.',
    severity: 'low',
    occurred_at: '2026-11-20T08:00:00+01:00',
  };

  it('accepts a report up to a few minutes in the future, to allow for clock skew', () => {
    const soon = new Date(Date.now() + FUTURE_TOLERANCE_MS - 30_000).toISOString();
    const later = new Date(Date.now() + FUTURE_TOLERANCE_MS + 30_000).toISOString();
    expect(createIncidentSchema.safeParse({ ...valid, occurred_at: soon }).success).toBe(true);
    expect(createIncidentSchema.safeParse({ ...valid, occurred_at: later }).success).toBe(false);
  });

  it('requires an offset on timestamps, so their instant is unambiguous', () => {
    expect(
      createIncidentSchema.safeParse({ ...valid, occurred_at: '2026-11-20T08:00:00' }).success,
    ).toBe(false);
  });

  it('requires a version and at least one change to update', () => {
    expect(updateIncidentSchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(updateIncidentSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(updateIncidentSchema.safeParse({ version: 3, title: 'x' }).success).toBe(true);
  });

  it('parses comma-separated filters and rejects unknown values', () => {
    expect(listIncidentsQuerySchema.parse({ status: 'reported, closed' }).status).toEqual([
      'reported',
      'closed',
    ]);
    expect(listIncidentsQuerySchema.safeParse({ status: 'reported,archived' }).success).toBe(false);
    expect(listIncidentsQuerySchema.safeParse({ severity: '' }).success).toBe(false);
  });
});

describe('corrective action schemas', () => {
  const action = (status: CorrectiveAction['status'], dueDate: string) =>
    Object.assign(new CorrectiveAction(), {
      id: '8c670997-b241-4217-b1b9-0f25fffe5ec1',
      incidentId: '5de35dab-80d5-4903-85bc-3be5d3c93421',
      title: 'Refit the guard',
      description: null,
      ownerId: null,
      dueDate,
      status,
      version: 1,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      completedAt: null,
    });

  it('flags open actions past their due date as overdue, in UTC', () => {
    const today = todayUtc(new Date('2026-11-29T23:30:00-05:00'));
    expect(today).toBe('2026-11-30');
    expect(toActionDto(action('open', '2026-11-29'), today).overdue).toBe(true);
    expect(toActionDto(action('in_progress', '2026-11-29'), today).overdue).toBe(true);
    expect(toActionDto(action('open', '2026-11-30'), today).overdue).toBe(false);
    expect(toActionDto(action('done', '2026-01-01'), today).overdue).toBe(false);
    expect(toActionDto(action('cancelled', '2026-01-01'), today).overdue).toBe(false);
  });

  it('never sets done through an update', () => {
    expect(updateActionSchema.safeParse({ version: 1, status: 'done' }).success).toBe(false);
    expect(updateActionSchema.safeParse({ version: 1, status: 'cancelled' }).success).toBe(true);
  });
});
