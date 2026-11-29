import { QueryFailedError } from 'typeorm';
import { describe, expect, it } from 'vitest';

import { translateViolation, violatedConstraint } from './errors.js';

function failure(code: string, constraint?: string): QueryFailedError {
  return new QueryFailedError(
    'INSERT ...',
    [],
    Object.assign(new Error('violation'), { code, constraint }),
  );
}

describe('constraint violations', () => {
  it('name the unique or foreign key constraint that failed', () => {
    expect(violatedConstraint(failure('23505', 'sites_tenant_name_key'))).toBe(
      'sites_tenant_name_key',
    );
    expect(violatedConstraint(failure('23503', 'incidents_site_fk'))).toBe('incidents_site_fk');
  });

  it('ignore other errors, other codes and missing constraint names', () => {
    expect(violatedConstraint(new Error('boom'))).toBeUndefined();
    expect(violatedConstraint(failure('40001', 'x'))).toBeUndefined();
    expect(violatedConstraint(failure('23505'))).toBeUndefined();
  });

  it('become the mapped problem, and leave every other error unchanged', () => {
    const duplicate = new Error('duplicate');
    const problems = { sites_tenant_name_key: () => duplicate };
    const unmapped = failure('23505', 'users_tenant_email_key');
    const other = new Error('connection lost');

    expect(translateViolation(failure('23505', 'sites_tenant_name_key'), problems)).toBe(duplicate);
    expect(translateViolation(unmapped, problems)).toBe(unmapped);
    expect(translateViolation(other, problems)).toBe(other);
  });
});
