import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createAdminDataSource,
  MIGRATIONS_TABLE,
  runtimeDataSourceOptions,
} from './data-source.js';
import { ENTITIES } from './entities/index.js';
import { MIGRATIONS } from './migrations/index.js';

const database = {
  url: 'postgres://safetyboard_app:pw@localhost:5433/safetyboard',
  poolMax: 7,
  statementTimeoutMs: 4_000,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runtime data source options', () => {
  const options = runtimeDataSourceOptions(database);

  it('uses the configured pool and server-side timeouts', () => {
    expect(options).toMatchObject({
      type: 'postgres',
      url: database.url,
      poolSize: 7,
      applicationName: 'safetyboard-api',
      connectTimeoutMS: 2_000,
      extra: { statement_timeout: 4_000, idle_in_transaction_session_timeout: 30_000 },
    });
    expect(options.entities).toEqual([...ENTITIES]);
  });

  it('never changes the schema, installs extensions or logs queries', () => {
    expect(options).toMatchObject({
      synchronize: false,
      migrationsRun: false,
      installExtensions: false,
      logging: false,
    });
    expect(options).not.toHaveProperty('migrations');
  });

  it('logs failed idle connections instead of crashing the process', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    expect(() => {
      options.poolErrorHandler?.(new Error('Connection terminated'));
      options.poolErrorHandler?.('not an error');
    }).not.toThrow();

    expect(warn).toHaveBeenCalledWith('Idle database connection failed: Connection terminated');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('admin data source', () => {
  it('runs every migration in one transaction on a single owner connection', () => {
    const dataSource = createAdminDataSource('postgres://safetyboard_owner:pw@localhost:5433/x');

    expect(dataSource.isInitialized).toBe(false);
    expect(dataSource.options).toMatchObject({
      poolSize: 1,
      applicationName: 'safetyboard-db-admin',
      migrationsTableName: MIGRATIONS_TABLE,
      migrationsTransactionMode: 'all',
      synchronize: false,
      installExtensions: false,
    });
    expect(dataSource.options.migrations).toEqual([...MIGRATIONS]);
  });

  it('lists migrations oldest first, each named after its class and timestamp', () => {
    const names = MIGRATIONS.map((Migration) => new Migration().name);
    const timestamps = names.map((name) => Number(/(\d{13})$/.exec(name)?.[1]));

    expect(names).toEqual(MIGRATIONS.map((Migration) => Migration.name));
    expect(timestamps).toEqual([...timestamps].sort((a, b) => a - b));
    expect(new Set(timestamps).size).toBe(names.length);
  });
});
