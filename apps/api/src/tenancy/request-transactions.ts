import { Injectable, SetMetadata } from '@nestjs/common';

import { bindTenantScope, requestTenantOf, unbindTenantScope } from './request-tenant.js';
import { TenantTransactions } from './tenant-transactions.js';

export const OUTSIDE_TENANT_TRANSACTION = 'safetyboard:outside-tenant-transaction';

/**
 * The route runs without the per-request tenant transaction, and opens short ones itself with
 * {@link RequestTransactions.run}. For work that must not hold a database connection: an
 * upload being received (seconds, under a slow client's control), or a stream (M7).
 */
export const OutsideTenantTransaction = () => SetMetadata(OUTSIDE_TENANT_TRANSACTION, true);

/**
 * Opens a tenant transaction for an authenticated request and binds it to the request, exactly
 * as the interceptor does: `TenantContext`, `CurrentActor` and `AuditTrail` work inside `work`.
 * The tenant comes from the verified token, as always.
 */
@Injectable()
export class RequestTransactions {
  constructor(private readonly transactions: TenantTransactions) {}

  run<T>(request: object, work: () => Promise<T>): Promise<T> {
    const tenantId = requestTenantOf(request);
    if (tenantId === undefined) {
      throw new Error('A tenant transaction was requested for a request without a tenant');
    }
    return this.transactions.run(tenantId, async (scope) => {
      bindTenantScope(request, scope);
      try {
        return await work();
      } finally {
        unbindTenantScope(request);
      }
    });
  }
}
