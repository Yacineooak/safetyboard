import { describe, expect, it } from 'vitest';

import { requestTenantOf, setRequestTenant } from './request-tenant.js';
import { parseTenantId } from './tenant-id.js';

describe('parseTenantId', () => {
  it('accepts a UUID', () => {
    expect(parseTenantId('8c670997-b241-4217-b1b9-0f25fffe5ec1')).toBe(
      '8c670997-b241-4217-b1b9-0f25fffe5ec1',
    );
  });

  it.each([
    ['an empty string', ''],
    ['a slug', 'alder-works'],
    ['SQL', "x' OR '1'='1"],
    ['a number', 42],
    ['an array', ['8c670997-b241-4217-b1b9-0f25fffe5ec1']],
    ['undefined', undefined],
  ])('rejects %s', (_label, value) => {
    expect(parseTenantId(value)).toBeUndefined();
  });
});

describe('request tenant', () => {
  it('is bound to the request object it was set on', () => {
    const first = {};
    const second = {};
    const tenantId = parseTenantId('5de35dab-80d5-4903-85bc-3be5d3c93421');
    if (tenantId === undefined) throw new Error('fixture must be valid');

    setRequestTenant(first, tenantId);

    expect(requestTenantOf(first)).toBe(tenantId);
    expect(requestTenantOf(second)).toBeUndefined();
  });

  it('cannot be set through a property a client could control', () => {
    const request = { tenantId: '5de35dab-80d5-4903-85bc-3be5d3c93421' };
    expect(requestTenantOf(request)).toBeUndefined();
  });
});
