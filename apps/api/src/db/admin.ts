import type { DataSource } from 'typeorm';

import { createAdminDataSource } from './data-source.js';
import { seedDemoData, type SeedResult } from './seed/seed.js';

/** Runs `work` on a fresh owner connection and always closes it. */
async function withAdminDataSource<T>(
  ownerUrl: string,
  work: (dataSource: DataSource) => Promise<T>,
): Promise<T> {
  const dataSource = createAdminDataSource(ownerUrl);
  await dataSource.initialize();
  try {
    return await work(dataSource);
  } finally {
    await dataSource.destroy();
  }
}

/** Applies every pending migration in one transaction; returns the names applied, oldest first. */
export async function migrate(ownerUrl: string): Promise<string[]> {
  return withAdminDataSource(ownerUrl, async (dataSource) => {
    const applied = await dataSource.runMigrations({ transaction: 'all' });
    return applied.map((migration) => migration.name);
  });
}

/** Reverts every applied migration, newest first. Used by tests to prove `down` is complete. */
export async function revertAll(ownerUrl: string): Promise<string[]> {
  return withAdminDataSource(ownerUrl, async (dataSource) => {
    const reverted: string[] = [];
    for (;;) {
      const executed = await dataSource.query<{ name: string }[]>(
        `SELECT name FROM schema_migrations ORDER BY id DESC LIMIT 1`,
      );
      const last = executed[0];
      if (last === undefined) return reverted;
      await dataSource.undoLastMigration({ transaction: 'each' });
      reverted.push(last.name);
    }
  });
}

/** Inserts the demo tenants that do not exist yet. */
export async function seed(ownerUrl: string, now?: Date): Promise<SeedResult[]> {
  return withAdminDataSource(ownerUrl, (dataSource) => seedDemoData(dataSource, now));
}
