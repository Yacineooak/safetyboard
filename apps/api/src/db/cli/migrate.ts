// `pnpm db:migrate`: applies pending migrations as the schema owner (DATABASE_OWNER_URL).
import { migrate } from '../admin.js';
import { runCommand } from './run-command.js';

await runCommand('db:migrate', async ({ ownerUrl }) => {
  const applied = await migrate(ownerUrl);
  return applied.length === 0
    ? ['schema is up to date']
    : applied.map((migrationName) => `applied ${migrationName}`);
});
