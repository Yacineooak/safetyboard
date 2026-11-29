import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { TenantContext } from './tenant-context.js';
import { TenantTransactionInterceptor } from './tenant-transaction.interceptor.js';
import { TenantTransactions } from './tenant-transactions.js';

/** Per-tenant transactions for requests (interceptor) and jobs (`TenantTransactions.run`). */
@Global()
@Module({
  providers: [
    TenantTransactions,
    TenantContext,
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
  exports: [TenantTransactions, TenantContext],
})
export class TenancyModule {}
