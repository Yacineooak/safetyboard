// `pnpm db:seed`: inserts the synthetic demo tenants as the schema owner (DATABASE_OWNER_URL).
import { seed } from '../admin.js';
import { runCommand } from './run-command.js';

await runCommand('db:seed', async ({ ownerUrl }) => {
  const results = await seed(ownerUrl);
  return results.map(({ tenant, created }) =>
    created ? `created tenant ${tenant}` : `tenant ${tenant} exists, left unchanged`,
  );
});
