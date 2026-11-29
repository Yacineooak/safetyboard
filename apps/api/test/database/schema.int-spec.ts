import { ACTION_STATUSES, INCIDENT_STATUSES, ROLES, SEVERITIES } from '@safetyboard/shared';
import type pg from 'pg';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { randomUUID } from 'node:crypto';

import { migrate, revertAll, seed } from '../../src/db/admin.js';
import { createAdminDataSource, MIGRATIONS_TABLE } from '../../src/db/data-source.js';
import { ENTITIES } from '../../src/db/entities/index.js';
import { MIGRATIONS } from '../../src/db/migrations/index.js';
import { DEMO_TENANTS, type DemoTenant } from '../../src/db/seed/demo-data.js';
import { seedDemoData } from '../../src/db/seed/seed.js';
import { failureOf, startPostgres, withClient, type PostgresFixture } from '../support/postgres.js';

const ALDER = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const TENANT_TABLES = [
  'attachments',
  'audit_log',
  'corrective_actions',
  'idempotency_keys',
  'incident_reference_counters',
  'incidents',
  'kpi_daily',
  'sites',
  'users',
];
const MIGRATION_NAMES = MIGRATIONS.map((Migration) => Migration.name);

let db: PostgresFixture;

beforeAll(async () => {
  db = await startPostgres();
  await migrate(db.ownerUrl);
  await seed(db.ownerUrl);
});

afterAll(async () => {
  await db.container.stop();
});

const superuser = <T>(work: (client: pg.Client) => Promise<T>) => withClient(db.superuserUrl, work);

async function rows<T>(client: pg.Client, sql: string, values?: unknown[]): Promise<T[]> {
  return (await client.query(sql, values)).rows as T[];
}

/** Runs statements as `url` in a transaction scoped to `tenantId`, then rolls it back. */
async function inTenantTransaction<T>(
  url: string,
  tenantId: string | undefined,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(url, async (client) => {
    await client.query('BEGIN');
    try {
      if (tenantId !== undefined) {
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      }
      return await work(client);
    } finally {
      await client.query('ROLLBACK');
    }
  });
}

describe('migrations', () => {
  it('record every migration, so a second run applies nothing', async () => {
    await expect(migrate(db.ownerUrl)).resolves.toEqual([]);
    const applied = await superuser((client) =>
      rows<{ name: string }>(client, `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY id`),
    );
    expect(applied.map((r) => r.name)).toEqual(MIGRATION_NAMES);
  });

  it('create tables owned by safetyboard_owner only', async () => {
    const owners = await superuser((client) =>
      rows<{ tableowner: string }>(
        client,
        `SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public'`,
      ),
    );
    expect(owners).toEqual([{ tableowner: 'safetyboard_owner' }]);
  });
});

describe('entities', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = createAdminDataSource(db.ownerUrl);
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  // TypeORM column types as PostgreSQL reports them in information_schema.columns.udt_name.
  const UDT: Readonly<Record<string, string>> = {
    uuid: 'uuid',
    text: 'text',
    integer: 'int4',
    bigint: 'int8',
    timestamptz: 'timestamptz',
    date: 'date',
    jsonb: 'jsonb',
    numeric: 'numeric',
  };

  it.each(ENTITIES.map((entity) => [entity.name, entity] as const))(
    '%s maps exactly the columns of its table, with the same types and nullability',
    async (_name, entity) => {
      const metadata = dataSource.getMetadata(entity);
      const mapped = metadata.columns
        .map((column) => ({
          name: column.databaseName,
          type: UDT[String(column.type)] ?? `unmapped:${String(column.type)}`,
          nullable: column.isNullable,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const actual = await superuser((client) =>
        rows<{ name: string; type: string; nullable: boolean }>(
          client,
          `SELECT column_name AS name, udt_name AS type, is_nullable = 'YES' AS nullable
             FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1
            ORDER BY column_name`,
          [metadata.tableName],
        ),
      );

      expect(mapped).toEqual(actual);
    },
  );
});

describe('constraints', () => {
  it.each([
    ['users_role_check', ROLES],
    ['incidents_severity_check', SEVERITIES],
    ['incidents_status_check', INCIDENT_STATUSES],
    ['corrective_actions_status_check', ACTION_STATUSES],
  ])('%s allows exactly the values of @safetyboard/shared', async (constraint, values) => {
    const [definition] = await superuser((client) =>
      rows<{ def: string }>(
        client,
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`,
        [constraint],
      ),
    );
    const allowed = [...(definition?.def ?? '').matchAll(/'([^']+)'::text/g)].map((m) => m[1]);
    expect(allowed).toEqual([...values]);
  });

  it('reject rows that break workflow invariants or tenant-prefixed storage keys', async () => {
    const failures = await inTenantTransaction(db.ownerUrl, ALDER, async (client) => {
      const [incident] = await rows<{ id: string; reported_by: string }>(
        client,
        `SELECT id, reported_by FROM incidents WHERE status <> 'closed' LIMIT 1`,
      );
      const attempt = async (sql: string, values: unknown[]) => {
        await client.query('SAVEPOINT attempt');
        const failure = await failureOf(client.query(sql, values));
        await client.query('ROLLBACK TO SAVEPOINT attempt');
        return failure?.code;
      };
      return [
        // Closed without a closing time.
        await attempt(`UPDATE incidents SET status = 'closed' WHERE id = $1`, [incident?.id]),
        // An object key outside the tenant's prefix.
        await attempt(
          `INSERT INTO attachments
             (tenant_id, incident_id, object_key, filename, content_type, size_bytes, uploaded_by)
           VALUES ($1, $2, 'other-tenant/evidence.png', 'evidence.png', 'image/png', 10, $3)`,
          [ALDER, incident?.id, incident?.reported_by],
        ),
        // Larger than the 10 MB upload limit.
        await attempt(
          `INSERT INTO attachments
             (tenant_id, incident_id, object_key, filename, content_type, size_bytes, uploaded_by)
           VALUES ($1, $2, $4, 'a.pdf', 'application/pdf', 10485761, $3)`,
          [ALDER, incident?.id, incident?.reported_by, `${ALDER}/a.pdf`],
        ),
        // A reference that does not follow INC-<year>-<sequence>.
        await attempt(`UPDATE incidents SET reference = 'INC-26-1' WHERE id = $1`, [incident?.id]),
      ];
    });
    // 23514: check_violation.
    expect(failures).toEqual(['23514', '23514', '23514', '23514']);
  });
});

describe('row-level security', () => {
  it('is enabled and forced on every table, with a tenant policy for all commands', async () => {
    const tables = await superuser((client) =>
      rows<{ table: string; enabled: boolean; forced: boolean; policy: string | null }>(
        client,
        `SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
                (SELECT string_agg(p.policyname || ':' || p.cmd || ':' || array_to_string(p.roles, ','), ';' ORDER BY p.policyname)
                   FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policy
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> $1
          ORDER BY c.relname`,
        [MIGRATIONS_TABLE],
      ),
    );

    expect(tables.map((t) => t.table)).toEqual([...TENANT_TABLES, 'tenants'].sort());
    for (const table of tables) {
      expect(table, table.table).toEqual({
        table: table.table,
        enabled: true,
        forced: true,
        // Plus, on tenants only, the owner's directory window (migration 1795824000004).
        policy:
          table.table === 'tenants'
            ? 'tenant_directory:SELECT:safetyboard_owner;tenant_isolation:ALL:public'
            : 'tenant_isolation:ALL:public',
      });
    }
  });

  it('compares every tenant table on tenant_id, and tenants on id, with the request setting', async () => {
    const policies = await superuser((client) =>
      rows<{ table: string; qual: string; check: string }>(
        client,
        `SELECT tablename AS table, qual, with_check AS check FROM pg_policies
          WHERE schemaname = 'public' AND policyname = 'tenant_isolation' ORDER BY tablename`,
      ),
    );
    const setting = `NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid`;
    for (const policy of policies) {
      const column = policy.table === 'tenants' ? 'id' : 'tenant_id';
      expect(policy.qual, policy.table).toBe(`(${column} = (${setting})`);
      expect(policy.check, policy.table).toBe(policy.qual);
    }
  });

  it('opens the tenant directory to the owner only while its function runs', async () => {
    const [policy] = await superuser((client) =>
      rows<{ qual: string; check: string | null }>(
        client,
        `SELECT qual, with_check AS check FROM pg_policies WHERE policyname = 'tenant_directory'`,
      ),
    );
    expect(policy).toEqual({
      qual: `(current_setting('app.tenant_directory'::text, true) = 'on'::text)`,
      check: null,
    });

    const directory = await inTenantTransaction(db.appUrl, undefined, async (client) => ({
      ids: await rows<{ id: string }>(client, 'SELECT tenant_directory() AS id'),
      // The window closes when the function returns.
      afterCall: await rows<{ setting: string }>(
        client,
        `SELECT current_setting('app.tenant_directory', true) AS setting`,
      ),
      // Setting the variable as the runtime role opens nothing: the policy is the owner's.
      tenantsWithFlag: await client
        .query(`SELECT set_config('app.tenant_directory', 'on', true)`)
        .then(() => rows<{ count: string }>(client, 'SELECT count(*) FROM tenants')),
      dataWithFlag: await rows<{ count: string }>(client, 'SELECT count(*) FROM incidents'),
    }));
    expect(directory.ids.map((r) => r.id).sort()).toEqual(
      [ALDER, '5de35dab-80d5-4903-85bc-3be5d3c93421'].sort(),
    );
    expect(directory.afterCall).toEqual([{ setting: 'off' }]);
    expect(directory.tenantsWithFlag).toEqual([{ count: '0' }]);
    expect(directory.dataWithFlag).toEqual([{ count: '0' }]);

    const [fn] = await superuser((client) =>
      rows<{ definer: boolean; config: string[]; acl: string }>(
        client,
        `SELECT prosecdef AS definer, proconfig AS config, proacl::text AS acl
           FROM pg_proc WHERE proname = 'tenant_directory'`,
      ),
    );
    expect(fn?.definer).toBe(true);
    expect(fn?.config).toEqual(['search_path=pg_catalog, public']);
    // No EXECUTE for PUBLIC ("=X/..."): the owner and the runtime role only.
    expect(fn?.acl).not.toMatch(/(^|[{,])=X/);
    expect(fn?.acl).toContain('safetyboard_app=X/safetyboard_owner');
  });

  it('applies to the schema owner too: without a tenant it sees no rows', async () => {
    const counts = await inTenantTransaction(db.ownerUrl, undefined, async (client) =>
      rows<{ count: string }>(
        client,
        `SELECT count(*) FROM incidents UNION ALL SELECT count(*) FROM tenants`,
      ),
    );
    expect(counts).toEqual([{ count: '0' }, { count: '0' }]);
  });
});

describe('database roles and privileges', () => {
  it('neither application role is a superuser or can bypass RLS; the app role inherits nothing', async () => {
    const roles = await superuser((client) =>
      rows(
        client,
        `SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit,
                (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
           FROM pg_roles r WHERE rolname IN ('safetyboard_owner', 'safetyboard_app') ORDER BY rolname`,
      ),
    );
    expect(roles).toEqual([
      {
        rolname: 'safetyboard_app',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolinherit: false,
        memberships: 0,
      },
      {
        rolname: 'safetyboard_owner',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolinherit: true,
        memberships: 0,
      },
    ]);
  });

  it('grants the runtime role row privileges only, and nothing on the migrations table', async () => {
    const grants = await superuser((client) =>
      rows<{ table: string; privileges: string }>(
        client,
        `SELECT table_name AS table, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
           FROM information_schema.role_table_grants
          WHERE grantee = 'safetyboard_app' AND table_schema = 'public'
          GROUP BY table_name ORDER BY table_name`,
      ),
    );
    const crud = 'DELETE,INSERT,SELECT,UPDATE';
    expect(Object.fromEntries(grants.map((g) => [g.table, g.privileges]))).toEqual({
      attachments: crud,
      audit_log: 'INSERT,SELECT',
      corrective_actions: crud,
      idempotency_keys: crud,
      // Counters are only ever incremented.
      incident_reference_counters: 'INSERT,SELECT,UPDATE',
      incidents: crud,
      kpi_daily: 'INSERT,SELECT,UPDATE',
      sites: crud,
      tenants: 'SELECT',
      users: crud,
    });
  });
});

describe('audit log', () => {
  const insertEntry = `INSERT INTO audit_log (tenant_id, action, entity_type, diff, request_id)
                       VALUES ($1, 'incident.created', 'incident', '{"title":"x"}', 'req-1')
                       RETURNING id`;

  it('accepts inserts from the runtime role, with an identity id it needs no sequence grant for', async () => {
    const [entry] = await inTenantTransaction(db.appUrl, ALDER, (client) =>
      rows<{ id: string }>(client, insertEntry, [ALDER]),
    );
    expect(entry?.id).toMatch(/^\d+$/);
  });

  it.each([
    'UPDATE audit_log SET action = $1',
    'DELETE FROM audit_log WHERE action <> $1',
    'TRUNCATE audit_log',
  ])('refuses "%s" from the runtime role: no privilege', async (statement) => {
    const failure = await inTenantTransaction(db.appUrl, ALDER, async (client) => {
      await client.query(insertEntry, [ALDER]);
      return failureOf(client.query(statement, statement.includes('$1') ? ['tampered'] : []));
    });
    expect(failure).toEqual({ code: '42501', message: 'permission denied for table audit_log' });
  });

  it.each([
    ['UPDATE', 'UPDATE audit_log SET action = $1', ALDER],
    ['DELETE', 'DELETE FROM audit_log WHERE action <> $1', ALDER],
    ['TRUNCATE', 'TRUNCATE audit_log', ALDER],
    // Statement-level: it fires even when row-level security leaves nothing to change.
    ['UPDATE', 'UPDATE audit_log SET action = $1', undefined],
  ])(
    'rejects %s from the schema owner with the append-only trigger',
    async (operation, statement, tenant) => {
      const failure = await inTenantTransaction(db.ownerUrl, tenant, async (client) => {
        if (tenant !== undefined) await client.query(insertEntry, [tenant]);
        return failureOf(client.query(statement, statement.includes('$1') ? ['tampered'] : []));
      });
      expect(failure).toEqual({
        code: '42501',
        message: `audit_log is append-only: ${operation} is not allowed`,
      });
    },
  );
});

describe('seed', () => {
  const tally = () =>
    superuser((client) =>
      rows<{ tenant: string; users: number; sites: number; incidents: number; actions: number }>(
        client,
        `SELECT t.slug AS tenant,
                (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id) AS users,
                (SELECT count(*)::int FROM sites s WHERE s.tenant_id = t.id) AS sites,
                (SELECT count(*)::int FROM incidents i WHERE i.tenant_id = t.id) AS incidents,
                (SELECT count(*)::int FROM corrective_actions a WHERE a.tenant_id = t.id) AS actions
           FROM tenants t ORDER BY t.slug`,
      ),
    );

  it('creates both demo tenants with their users, sites, incidents and actions', async () => {
    const expected = DEMO_TENANTS.map((tenant) => ({
      tenant: tenant.slug,
      users: tenant.users.length,
      sites: tenant.sites.length,
      incidents: tenant.incidents.length,
      actions: tenant.incidents.reduce((sum, i) => sum + (i.actions?.length ?? 0), 0),
    }));
    await expect(tally()).resolves.toEqual(expected);
  });

  it('numbers incident references per tenant in reporting order', async () => {
    const references = await superuser((client) =>
      rows<{ tenant: string; refs: string[] }>(
        client,
        `SELECT tenant_id::text AS tenant,
                array_agg(substring(reference from 10) ORDER BY created_at) AS refs
           FROM incidents GROUP BY tenant_id ORDER BY tenant_id`,
      ),
    );
    for (const { refs } of references) {
      expect(refs).toEqual(refs.map((_, i) => String(i + 1).padStart(4, '0')));
    }
  });

  it('changes nothing when run again', async () => {
    const before = await tally();

    await expect(seed(db.ownerUrl)).resolves.toEqual([
      { tenant: 'alder-works', created: false },
      { tenant: 'birch-freight', created: false },
    ]);
    await expect(tally()).resolves.toEqual(before);
  });

  it('rolls a tenant back as a whole when its data is invalid', async () => {
    const broken: DemoTenant = {
      id: randomUUID(),
      name: 'Cedar Labs',
      slug: 'cedar-labs',
      users: [
        {
          keycloakSub: randomUUID(),
          email: 'admin@cedar.example',
          displayName: 'Ines Duarte',
          role: 'admin',
        },
      ],
      sites: [{ name: 'Main Lab', address: '3 Orchard Row, Cedarville' }],
      incidents: [
        {
          site: 'Annex',
          title: 'Fume cupboard alarm ignored',
          description: 'The airflow alarm sounded during a transfer and was silenced.',
          severity: 'medium',
          status: 'reported',
          occurredDaysAgo: 1,
          reportedBy: 'admin@cedar.example',
        },
      ],
    };
    const dataSource = createAdminDataSource(db.ownerUrl);
    await dataSource.initialize();
    try {
      await expect(seedDemoData(dataSource, new Date(), [broken])).rejects.toThrow(
        'Demo data references unknown "Annex"',
      );
    } finally {
      await dataSource.destroy();
    }

    const left = await superuser((client) =>
      rows(
        client,
        `SELECT (SELECT count(*)::int FROM tenants WHERE id = $1) AS tenants,
                (SELECT count(*)::int FROM users WHERE tenant_id = $1) AS users`,
        [broken.id],
      ),
    );
    expect(left).toEqual([{ tenants: 0, users: 0 }]);
  });
});

// Last: it drops and recreates the schema the other suites in this file use.
describe('reverting', () => {
  it('runs every down migration back to an empty schema, then up again', async () => {
    await expect(revertAll(db.ownerUrl)).resolves.toEqual([...MIGRATION_NAMES].reverse());

    const leftovers = await superuser((client) =>
      rows<{ name: string }>(
        client,
        // Tables, views and sequences (indexes go with their table), functions and policies.
        `SELECT relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'S') AND c.relname NOT LIKE $1
         UNION ALL
         SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
         UNION ALL
         SELECT policyname FROM pg_policies WHERE schemaname = 'public'`,
        [`${MIGRATIONS_TABLE}%`],
      ),
    );
    expect(leftovers).toEqual([]);

    await expect(migrate(db.ownerUrl)).resolves.toEqual(MIGRATION_NAMES);
  });
});
