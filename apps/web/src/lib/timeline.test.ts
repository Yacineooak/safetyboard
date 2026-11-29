import { describe, expect, it } from 'vitest';

import { describeEntry } from './timeline';

describe('describeEntry', () => {
  it('describes the incident lifecycle', () => {
    expect(
      describeEntry({ action: 'incident.created', changes: { created: { title: 'x' } } }),
    ).toBe('reported the incident');
    expect(
      describeEntry({
        action: 'incident.transitioned',
        changes: { status: { from: 'reported', to: 'investigating' } },
      }),
    ).toBe('moved it to Investigating');
    expect(describeEntry({ action: 'incident.transitioned', changes: {} })).toBe('moved it');
  });

  it('names the fields an edit changed', () => {
    expect(
      describeEntry({
        action: 'incident.updated',
        changes: { severity: { from: 'low', to: 'high' } },
      }),
    ).toBe('changed the severity');
    expect(
      describeEntry({
        action: 'incident.updated',
        changes: { title: {}, site_id: {}, assigned_to: {} },
      }),
    ).toBe('changed the title, site and assignee');
    expect(describeEntry({ action: 'incident.updated', changes: {} })).toBe(
      'made no visible change',
    );
  });

  it('describes corrective actions', () => {
    expect(
      describeEntry({
        action: 'action.created',
        changes: { created: { title: 'Re-strap the rack' } },
      }),
    ).toBe('added a corrective action: Re-strap the rack');
    expect(describeEntry({ action: 'action.created', changes: {} })).toBe(
      'added a corrective action',
    );
    expect(describeEntry({ action: 'action.completed', changes: { status: { to: 'done' } } })).toBe(
      'completed a corrective action',
    );
    expect(
      describeEntry({
        action: 'action.updated',
        changes: { status: { from: 'open', to: 'in_progress' } },
      }),
    ).toBe('set a corrective action to In progress');
    expect(
      describeEntry({ action: 'action.updated', changes: { due_date: {}, owner_id: {} } }),
    ).toBe('updated a corrective action (due date and owner)');
  });

  it('names an attached file, and falls back for anything new', () => {
    expect(
      describeEntry({
        action: 'attachment.created',
        changes: { created: { filename: 'rack.jpg' } },
      }),
    ).toBe('attached rack.jpg');
    expect(describeEntry({ action: 'attachment.created', changes: {} })).toBe('attached a file');
    expect(describeEntry({ action: 'site.renamed_twice', changes: {} })).toBe('site renamed twice');
  });
});
