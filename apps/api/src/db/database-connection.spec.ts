import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { DatabaseConnection } from './database-connection.js';

function dataSourceThat(initialize: () => Promise<unknown>) {
  const dataSource = {
    isInitialized: false,
    initialize: vi.fn(async () => {
      await initialize();
      dataSource.isInitialized = true;
      return dataSource;
    }),
  };
  return dataSource;
}

describe('DatabaseConnection', () => {
  it('connects on first use and reuses the data source afterwards', async () => {
    const dataSource = dataSourceThat(() => Promise.resolve());
    const connection = new DatabaseConnection(dataSource as unknown as DataSource);
    expect(dataSource.initialize).not.toHaveBeenCalled();

    await expect(connection.ready()).resolves.toBe(dataSource);
    await expect(connection.ready()).resolves.toBe(dataSource);

    expect(dataSource.initialize).toHaveBeenCalledOnce();
  });

  it('shares one attempt between concurrent callers', async () => {
    const dataSource = dataSourceThat(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const connection = new DatabaseConnection(dataSource as unknown as DataSource);

    const results = await Promise.all([connection.ready(), connection.ready(), connection.ready()]);

    expect(results).toEqual([dataSource, dataSource, dataSource]);
    expect(dataSource.initialize).toHaveBeenCalledOnce();
  });

  it('tries again after a failed attempt', async () => {
    let attempts = 0;
    const dataSource = dataSourceThat(() => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error('ECONNREFUSED')) : Promise.resolve();
    });
    const connection = new DatabaseConnection(dataSource as unknown as DataSource);

    await expect(connection.ready()).rejects.toThrow('ECONNREFUSED');
    await expect(connection.ready()).resolves.toBe(dataSource);
    expect(dataSource.initialize).toHaveBeenCalledTimes(2);
  });
});
