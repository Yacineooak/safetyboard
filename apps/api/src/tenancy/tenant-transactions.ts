import { Injectable, Logger } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';

import { ProblemException } from '../common/problem/problem.exception.js';
import { DatabaseConnection } from '../db/database-connection.js';
import type { TenantScope } from './request-tenant.js';
import { setTransactionTenant } from './set-tenant.js';
import type { TenantId } from './tenant-id.js';

/**
 * Runs units of work inside a database transaction scoped to one tenant. HTTP requests go
 * through the tenant transaction interceptor; background jobs call {@link run} directly with
 * the tenant id from their payload.
 */
@Injectable()
export class TenantTransactions {
  private readonly logger = new Logger(TenantTransactions.name);

  constructor(private readonly connection: DatabaseConnection) {}

  /**
   * Opens a transaction, sets `app.tenant_id` before any other statement and passes the scope
   * to `work`. Commits when `work` resolves and rolls back when it throws. Fails with a
   * service-unavailable problem when no connection or transaction can be obtained.
   */
  async run<T>(tenantId: TenantId, work: (scope: TenantScope) => Promise<T>): Promise<T> {
    const queryRunner = await this.begin();
    const committed: (() => Promise<void> | void)[] = [];
    try {
      await setTransactionTenant(queryRunner.manager, tenantId);
      const result = await work({
        tenantId,
        manager: queryRunner.manager,
        afterCommit: (callback) => committed.push(callback),
      });
      await queryRunner.commitTransaction();
      await this.runAfterCommit(committed);
      return result;
    } catch (error) {
      // If the connection is gone the server has already aborted the transaction; the
      // original error is the one worth reporting.
      await queryRunner.rollbackTransaction().catch(() => undefined);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /** The change is durable by now: a failing callback is logged, never turned into an error. */
  private async runAfterCommit(callbacks: readonly (() => Promise<void> | void)[]): Promise<void> {
    for (const callback of callbacks) {
      try {
        await callback();
      } catch (error) {
        this.logger.warn({ err: error }, 'An after-commit callback failed');
      }
    }
  }

  /** A pooled connection with an open transaction, or a 503 problem. */
  private async begin(): Promise<QueryRunner> {
    let queryRunner: QueryRunner | undefined;
    try {
      const dataSource = await this.connection.ready();
      queryRunner = dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();
      return queryRunner;
    } catch (cause) {
      await queryRunner?.release().catch(() => undefined);
      this.logger.warn({ err: cause }, 'Database unavailable: could not start a transaction');
      throw new ProblemException('service-unavailable', undefined, {}, { cause });
    }
  }
}
