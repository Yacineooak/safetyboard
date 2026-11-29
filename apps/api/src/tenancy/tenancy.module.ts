import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { RequestTransactions } from './request-transactions.js';
import { TenantContext } from './tenant-context.js';
import { TenantTransactionInterceptor } from './tenant-transaction.interceptor.js';
import { TenantTransactions } from './tenant-transactions.js';

/** Per-tenant transactions for requests (interceptor) and jobs (`TenantTransactions.run`). */
@Global()
@Module({
  providers: [
    TenantTransactions,
    RequestTransactions,
    TenantContext,
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
  exports: [TenantTransactions, RequestTransactions, TenantContext],
})
export class TenancyModule {}
