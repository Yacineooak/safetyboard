import { Logger } from '@nestjs/common';
import { DataSource, type DataSourceOptions } from 'typeorm';

import type { AppConfig } from '../config/env.js';
import { ENTITIES } from './entities/index.js';
import { MIGRATIONS } from './migrations/index.js';

export type PostgresOptions = Extract<DataSourceOptions, { type: 'postgres' }>;

/** TypeORM's bookkeeping table, owned by safetyboard_owner; the runtime role cannot read it. */
export const MIGRATIONS_TABLE = 'schema_migrations';

/** A transaction left idle this long is ended by the server, releasing its locks. */
const IDLE_IN_TRANSACTION_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 2_000;

const logger = new Logger('Database');

const common = {
  type: 'postgres',
  entities: [...ENTITIES],
  connectTimeoutMS: CONNECT_TIMEOUT_MS,
  // The schema comes from migrations only, and neither role may create extensions.
  synchronize: false,
  migrationsRun: false,
  installExtensions: false,
  // Queries and their parameters can contain personal data: never log them.
  logging: false,
  // Without a handler, an idle client that loses its connection would crash the process.
  poolErrorHandler: (error: unknown) => {
    logger.warn(`Idle database connection failed: ${error instanceof Error ? error.message : ''}`);
  },
} as const satisfies Partial<PostgresOptions>;

/** The API's connection pool, as the runtime role. Connects on first use (`DatabaseConnection`). */
export function runtimeDataSourceOptions(config: AppConfig['database']): PostgresOptions {
  return {
    ...common,
    url: config.url,
    applicationName: 'safetyboard-api',
    poolSize: config.poolMax,
    extra: {
      statement_timeout: config.statementTimeoutMs,
      idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
    },
  };
}

/** A single-connection data source as the schema owner, for migrations and the seed. */
export function createAdminDataSource(ownerUrl: string): DataSource {
  return new DataSource({
    ...common,
    url: ownerUrl,
    applicationName: 'safetyboard-db-admin',
    poolSize: 1,
    migrations: [...MIGRATIONS],
    migrationsTableName: MIGRATIONS_TABLE,
    // One transaction for the whole run: a failed migration leaves the schema untouched.
    migrationsTransactionMode: 'all',
  });
}
