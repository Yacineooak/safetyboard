import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { SET_TENANT_SQL, setTransactionTenant } from './set-tenant.js';
import { tenantIdSchema } from './tenant-id.js';

const tenantId = tenantIdSchema.parse('8c670997-b241-4217-b1b9-0f25fffe5ec1');

function managerWith(isTransactionActive: boolean | undefined) {
  const query = vi.fn(() => Promise.resolve([]));
  const manager = {
    query,
    queryRunner: isTransactionActive === undefined ? undefined : { isTransactionActive },
  } as unknown as EntityManager;
  return { manager, query };
}

describe('setTransactionTenant', () => {
  it('sets app.tenant_id transaction-locally, as a bound parameter', async () => {
    const { manager, query } = managerWith(true);

    await setTransactionTenant(manager, tenantId);

    expect(SET_TENANT_SQL).toBe(`SELECT set_config('app.tenant_id', $1, true)`);
    expect(query).toHaveBeenCalledExactlyOnceWith(SET_TENANT_SQL, [tenantId]);
  });

  it.each([
    ['no query runner', undefined],
    ['no active transaction', false],
  ])('refuses to run with %s, where the setting would not hold', async (_label, active) => {
    const { manager, query } = managerWith(active);

    await expect(setTransactionTenant(manager, tenantId)).rejects.toThrow(/inside a transaction/);
    expect(query).not.toHaveBeenCalled();
  });
});
