import { Injectable } from '@nestjs/common';
import {
  HealthIndicatorService,
  TypeOrmHealthIndicator,
  type HealthIndicatorResult,
} from '@nestjs/terminus';

import { DatabaseConnection } from '../db/database-connection.js';

/** How long `SELECT 1` may take before the database counts as down. */
export const POSTGRES_PING_TIMEOUT_MS = 1_000;

@Injectable()
export class PostgresHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly typeOrm: TypeOrmHealthIndicator,
    private readonly connection: DatabaseConnection,
  ) {}

  /**
   * Up when Postgres answers `SELECT 1` through the API's own pool (as the runtime role).
   * Connects first if the pool has not been used yet. Failure messages stay generic: no
   * hosts, driver messages or error codes.
   */
  async check<const Key extends string>(key: Key): Promise<HealthIndicatorResult<Key>> {
    let dataSource;
    try {
      dataSource = await this.connection.ready();
    } catch {
      return this.indicator.check(key).down({ message: 'unreachable' });
    }
    return this.typeOrm
      .pingCheck(key, { connection: dataSource })
      .withTimeout(POSTGRES_PING_TIMEOUT_MS)
      .withFailureData({ message: 'unreachable', code: undefined });
  }
}
