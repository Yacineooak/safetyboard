import { describe, expect, it } from 'vitest';

import { changesBetween, snapshotOf, type AuditedFields } from './audit-diff.js';

interface Thing {
  title: string;
  dueDate: string;
  ownerId: string | null;
  occurredAt: Date;
  internal: string;
}

const FIELDS: AuditedFields<Thing> = {
  title: 'title',
  dueDate: 'due_date',
  ownerId: 'owner_id',
  occurredAt: 'occurred_at',
};

const before: Thing = {
  title: 'Refit the guard',
  dueDate: '2026-12-10',
  ownerId: null,
  occurredAt: new Date('2026-11-20T08:00:00Z'),
  internal: 'never recorded',
};

describe('audit diffs', () => {
  it('record only changed fields, under their API names, with dates as ISO strings', () => {
    const after = {
      ...before,
      ownerId: 'f4bb00cf-64f8-4535-b9a2-71149ec141f7',
      occurredAt: new Date('2026-11-21T08:00:00Z'),
      internal: 'changed but not audited',
    };
    expect(changesBetween(before, after, FIELDS)).toEqual({
      owner_id: { from: null, to: 'f4bb00cf-64f8-4535-b9a2-71149ec141f7' },
      occurred_at: { from: '2026-11-20T08:00:00.000Z', to: '2026-11-21T08:00:00.000Z' },
    });
  });

  it('are empty when nothing audited changed, even for new Date objects', () => {
    const after = { ...before, occurredAt: new Date(before.occurredAt), internal: 'x' };
    expect(changesBetween(before, after, FIELDS)).toEqual({});
  });

  it('snapshot the audited fields only', () => {
    expect(snapshotOf(before, FIELDS)).toEqual({
      title: 'Refit the guard',
      due_date: '2026-12-10',
      owner_id: null,
      occurred_at: '2026-11-20T08:00:00.000Z',
    });
  });
});
