import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { defer, lastValueFrom, type Observable } from 'rxjs';

import { requestTenantOf } from './request-tenant.js';
import { OUTSIDE_TENANT_TRANSACTION, RequestTransactions } from './request-transactions.js';

/**
 * Wraps every request that has an authenticated tenant in one transaction scoped to that
 * tenant. Guards run first, so the tenant is known; the handler, its pipes and every query it
 * makes through {@link TenantContext} run inside the transaction, which commits before the
 * response is sent. A handler that throws rolls everything back. Requests without a tenant
 * (health probes, API docs) pass through, and any repository use there fails.
 *
 * The handler's result is awaited as a single value. Routes that must not hold a connection
 * for their whole duration (uploads, streams) opt out with `@OutsideTenantTransaction()` and
 * open short transactions with `RequestTransactions.run`.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly transactions: RequestTransactions,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const request = context.switchToHttp().getRequest<object>();
    if (requestTenantOf(request) === undefined) return next.handle();
    const outside = this.reflector.getAllAndOverride<boolean | undefined>(
      OUTSIDE_TENANT_TRANSACTION,
      [context.getHandler(), context.getClass()],
    );
    if (outside === true) return next.handle();

    return defer(() =>
      this.transactions.run(request, () =>
        lastValueFrom(next.handle(), { defaultValue: undefined }),
      ),
    );
  }
}
