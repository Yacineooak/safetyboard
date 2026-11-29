import type { EntityManager } from 'typeorm';

import type { TenantId } from './tenant-id.js';

/**
 * Transaction-local (`is_local = true`): the value disappears at COMMIT or ROLLBACK, so a pooled
 * connection never carries one tenant's id into the next transaction. Bound as a parameter.
 */
export const SET_TENANT_SQL = `SELECT set_config('app.tenant_id', $1, true)`;

/** Scopes the rest of the current transaction to `tenantId`. Call it before any other query. */
export async function setTransactionTenant(
  manager: EntityManager,
  tenantId: TenantId,
): Promise<void> {
  if (manager.queryRunner?.isTransactionActive !== true) {
    // Outside a transaction the setting would apply to a single autocommitted statement.
    throw new Error('setTransactionTenant must run inside a transaction');
  }
  await manager.query(SET_TENANT_SQL, [tenantId]);
}
