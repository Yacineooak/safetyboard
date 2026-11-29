import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { defer, lastValueFrom, type Observable } from 'rxjs';

import { bindTenantScope, requestTenantOf, unbindTenantScope } from './request-tenant.js';
import { TenantTransactions } from './tenant-transactions.js';

/**
 * Wraps every request that has an authenticated tenant in one transaction scoped to that
 * tenant. Guards run first, so the tenant is known; the handler, its pipes and every query it
 * makes through {@link TenantContext} run inside the transaction, which commits before the
 * response is sent. A handler that throws rolls everything back. Requests without a tenant
 * (health probes, API docs) pass through, and any repository use there fails.
 *
 * The handler's result is awaited as a single value, so a streaming handler (server-sent
 * events, M7) would hold its connection for the whole stream. Such routes need an opt-out from
 * this interceptor and short `TenantTransactions.run` calls per event; add both with them.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly transactions: TenantTransactions) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const request = context.switchToHttp().getRequest<object>();
    const tenantId = requestTenantOf(request);
    if (tenantId === undefined) return next.handle();

    return defer(() =>
      this.transactions.run(tenantId, async (scope) => {
        bindTenantScope(request, scope);
        try {
          return await lastValueFrom(next.handle(), { defaultValue: undefined });
        } finally {
          unbindTenantScope(request);
        }
      }),
    );
  }
}
