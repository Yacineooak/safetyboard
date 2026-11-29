import { describe, expect, it } from 'vitest';

import {
  actionFormSchema,
  formValues,
  incidentFormSchema,
  issuesByField,
  siteFormSchema,
} from './forms';

const SITE = '11111111-1111-4111-8111-111111111111';

describe('form schemas', () => {
  it('accept a complete incident and send the time with an offset', () => {
    const parsed = incidentFormSchema.parse({
      title: '  Pallet fell  ',
      description: 'No one hurt.',
      severity: 'high',
      site_id: SITE,
      occurred_at: '2026-11-29T09:30',
    });
    expect(parsed.title).toBe('Pallet fell');
    expect(parsed.occurred_at).toMatch(/^2026-11-29T\d\d:30:00\.000Z$/);
  });

  it('explain every missing or wrong incident field', () => {
    const result = incidentFormSchema.safeParse({
      title: ' ',
      description: '',
      severity: 'catastrophic',
      site_id: '',
      occurred_at: '2999-01-01T00:00',
    });
    expect(result.success).toBe(false);
    const errors = result.success ? {} : issuesByField(result.error);
    expect(errors).toMatchObject({
      title: 'A title is required.',
      description: 'A description is required.',
      site_id: 'Choose a site.',
      occurred_at: 'It cannot have happened in the future.',
    });
    expect(errors).toHaveProperty('severity');
    const blank = incidentFormSchema.safeParse({ occurred_at: '' });
    expect(blank.success ? {} : issuesByField(blank.error)).toHaveProperty(
      'occurred_at',
      'Enter when it happened.',
    );
  });

  it('keep the API limits', () => {
    const long = incidentFormSchema.safeParse({ title: 'x'.repeat(201) });
    expect(long.success ? {} : issuesByField(long.error)).toHaveProperty(
      'title',
      'A title must be at most 200 characters.',
    );
  });

  it('allow an unassigned corrective action, and need a due date', () => {
    expect(
      actionFormSchema.safeParse({
        title: 'Fix it',
        description: '',
        owner_id: '',
        due_date: '2026-12-01',
      }).success,
    ).toBe(true);
    const missing = actionFormSchema.safeParse({
      title: 'Fix it',
      description: '',
      owner_id: '',
      due_date: '',
    });
    expect(missing.success ? {} : issuesByField(missing.error)).toHaveProperty(
      'due_date',
      'Choose a due date.',
    );
  });

  it('need a site name', () => {
    expect(siteFormSchema.safeParse({ name: 'Depot', address: '' }).success).toBe(true);
    expect(siteFormSchema.safeParse({ name: '', address: '' }).success).toBe(false);
  });

  it('read string values from a form', () => {
    const form = new FormData();
    form.set('title', 'x');
    form.set('file', new Blob(['a']));
    expect(formValues(form)).toEqual({ title: 'x' });
  });
});
