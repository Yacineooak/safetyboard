import type pg from 'pg';
import { DataSource, type EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrate, seed } from '../../src/db/admin.js';
import { runtimeDataSourceOptions } from '../../src/db/data-source.js';
import { DatabaseConnection } from '../../src/db/database-connection.js';
import {
  Attachment,
  AuditLogEntry,
  CorrectiveAction,
  ENTITIES,
  IdempotencyKey,
  Incident,
  IncidentReferenceCounter,
  KpiDaily,
  Site,
  Tenant,
  User,
} from '../../src/db/entities/index.js';
import { setTransactionTenant } from '../../src/tenancy/set-tenant.js';
import { tenantIdSchema, type TenantId } from '../../src/tenancy/tenant-id.js';
import { TenantTransactions } from '../../src/tenancy/tenant-transactions.js';
import { failureOf, startPostgres, withClient, type PostgresFixture } from '../support/postgres.js';

/*
 * Tenant isolation: with two tenants seeded, tenant A must not read, count, update or delete
 * tenant B's rows, nor write rows into tenant B, and the runtime role must not be able to
 * switch row-level security off. Everything here runs as safetyboard_app through the same
 * TenantTransactions the API and the background jobs use. The HTTP path is covered by
 * request-transaction.int-spec.ts; endpoint-level checks join this suite with each module.
 */

type Write = (manager: EntityManager) => Promise<unknown>;

const ALDER = tenantIdSchema.parse('8c670997-b241-4217-b1b9-0f25fffe5ec1');
const BIRCH = tenantIdSchema.parse('5de35dab-80d5-4903-85bc-3be5d3c93421');

let db: PostgresFixture;
let dataSource: DataSource;
let transactions: TenantTransactions;
/** Ids of Birch Freight rows, looked up as the superuser. */
let birch: { incident: string; site: string; user: string; action: string; attachment: string };
/** Row counts per table and tenant, as the superuser sees them. */
let counts: Map<string, number>;

const asTenant = <T>(tenantId: TenantId, work: (manager: EntityManager) => Promise<T>) =>
  transactions.run(tenantId, ({ manager }) => work(manager));

const superuser = <T>(work: (client: pg.Client) => Promise<T>) => withClient(db.superuserUrl, work);

async function one<T>(client: pg.Client, sql: string, values?: unknown[]): Promise<T> {
  const [row] = (await client.query(sql, values)).rows as T[];
  if (row === undefined) throw new Error(`no row for: ${sql}`);
  return row;
}

/** Gives the tables the seed leaves empty a row per tenant, so their isolation is observable. */
async function addRowsToEmptyTables(tenantId: TenantId): Promise<void> {
  await asTenant(tenantId, async (manager) => {
    const incident = await manager.getRepository(Incident).findOneByOrFail({ status: 'reported' });
    await manager.insert(Attachment, {
      tenantId,
      incidentId: incident.id,
      objectKey: `${tenantId}/incidents/${incident.id}/photo.jpg`,
      filename: 'photo.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 48_213,
      uploadedBy: incident.reportedBy,
    });
    await manager.insert(AuditLogEntry, {
      tenantId,
      actorId: incident.reportedBy,
      action: 'incident.created',
      entityType: 'incident',
      entityId: incident.id,
      diff: { title: incident.title },
      requestId: `seed-${tenantId}`,
    });
    await manager.insert(KpiDaily, {
      tenantId,
      day: '2026-11-27',
      openIncidents: 4,
      overdueActions: 1,
      meanHoursToClose: '240.00',
      severityCounts: { high: 2, critical: 1 },
    });
    await manager.insert(IdempotencyKey, {
      tenantId,
      key: 'create-incident-1',
      requestHash: 'a'.repeat(64),
      response: { status: 201 },
    });
    await manager.insert(IncidentReferenceCounter, { tenantId, year: 2026, lastNumber: 12 });
  });
}

beforeAll(async () => {
  db = await startPostgres();
  await migrate(db.ownerUrl);
  await seed(db.ownerUrl);

  dataSource = new DataSource(
    runtimeDataSourceOptions({ url: db.appUrl, poolMax: 4, statementTimeoutMs: 5_000 }),
  );
  transactions = new TenantTransactions(new DatabaseConnection(dataSource));
  await addRowsToEmptyTables(ALDER);
  await addRowsToEmptyTables(BIRCH);

  await superuser(async (client) => {
    const id = async (table: string) =>
      (
        await one<{ id: string }>(client, `SELECT id FROM ${table} WHERE tenant_id = $1 LIMIT 1`, [
          BIRCH,
        ])
      ).id;
    birch = {
      incident: await id('incidents'),
      site: await id('sites'),
      user: await id('users'),
      action: await id('corrective_actions'),
      attachment: await id('attachments'),
    };
    counts = new Map();
    for (const entity of ENTITIES) {
      const table = dataSource.getMetadata(entity).tableName;
      const column = table === 'tenants' ? 'id' : 'tenant_id';
      for (const tenant of [ALDER, BIRCH]) {
        const { count } = await one<{ count: number }>(
          client,
          `SELECT count(*)::int AS count FROM ${table} WHERE ${column} = $1`,
          [tenant],
        );
        counts.set(`${table}:${tenant}`, count);
      }
    }
  });
});

afterAll(async () => {
  if (dataSource.isInitialized) await dataSource.destroy();
  await db.container.stop();
});

describe('reading', () => {
  it.each(ENTITIES.map((entity) => [entity.name, entity] as const))(
    'a tenant reads and counts only its own %s rows',
    async (_name, entity) => {
      const table = dataSource.getMetadata(entity).tableName;
      for (const tenant of [ALDER, BIRCH]) {
        const visible = await asTenant(tenant, (manager) => manager.getRepository(entity).find());
        const ownerColumn = entity === Tenant ? 'id' : 'tenantId';
        const owners = new Set(
          visible.map((row: object): unknown => Reflect.get(row, ownerColumn)),
        );
        const expected = counts.get(`${table}:${tenant}`);

        expect(expected).toBeGreaterThan(0);
        expect(visible).toHaveLength(expected ?? -1);
        expect([...owners]).toEqual([tenant]);
        await expect(asTenant(tenant, (manager) => manager.count(entity))).resolves.toBe(expected);
      }
    },
  );

  it("finds nothing when looking up another tenant's rows by id", async () => {
    const found = await asTenant(ALDER, async (manager) => [
      await manager.findOneBy(Incident, { id: birch.incident }),
      await manager.findOneBy(Site, { id: birch.site }),
      await manager.findOneBy(User, { id: birch.user }),
      await manager.findOneBy(CorrectiveAction, { id: birch.action }),
      await manager.findOneBy(Attachment, { id: birch.attachment }),
      await manager.findOneBy(Tenant, { id: BIRCH }),
    ]);
    expect(found).toEqual([null, null, null, null, null, null]);
  });

  it('never joins across tenants, even with a join condition that ignores the tenant', async () => {
    const result = await asTenant(ALDER, async (manager) => ({
      joined: await manager.query<{ tenant: string }[]>(
        `SELECT DISTINCT s.tenant_id::text AS tenant
           FROM incidents i JOIN sites s ON s.id = i.site_id
           JOIN corrective_actions a ON a.incident_id = i.id`,
      ),
      // A cross join over two tables multiplies only the visible rows.
      crossJoin: await manager.query<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM incidents CROSS JOIN sites`,
      ),
      // Joining from a known Birch id yields nothing on the other side.
      fromForeignId: await manager.query<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM corrective_actions a
           RIGHT JOIN (SELECT $1::uuid AS id) b ON a.incident_id = b.id WHERE a.id IS NOT NULL`,
        [birch.incident],
      ),
    }));

    expect(result.joined).toEqual([{ tenant: ALDER }]);
    expect(result.crossJoin).toEqual([
      { count: (counts.get(`incidents:${ALDER}`) ?? 0) * (counts.get(`sites:${ALDER}`) ?? 0) },
    ]);
    expect(result.fromForeignId).toEqual([{ count: 0 }]);
  });

  it('aggregates (KPI-style) over its own rows only', async () => {
    const [severityTotal, overdue] = await asTenant(ALDER, async (manager) => [
      await manager.query<{ total: number }[]>(
        `SELECT sum(n)::int AS total FROM (SELECT count(*) AS n FROM incidents GROUP BY severity) s`,
      ),
      await manager.query<{ tenants: number }[]>(
        `SELECT count(DISTINCT tenant_id)::int AS tenants FROM corrective_actions
          WHERE due_date < current_date AND status IN ('open', 'in_progress')`,
      ),
    ]);
    expect(severityTotal).toEqual([{ total: counts.get(`incidents:${ALDER}`) }]);
    expect(overdue).toEqual([{ tenants: 1 }]);
  });

  it("cannot surface another tenant's rows through search or filters", async () => {
    // "dock leveller" and "Harbour Depot" only exist in Birch Freight's data.
    const search = (tenant: TenantId) =>
      asTenant(tenant, async (manager) => ({
        text: await manager
          .getRepository(Incident)
          .createQueryBuilder('i')
          .where('i.title ILIKE :q OR i.description ILIKE :q', { q: '%dock leveller%' })
          .getCount(),
        bySite: await manager.query<{ count: number }[]>(
          `SELECT count(*)::int AS count FROM incidents
            WHERE site_id IN (SELECT id FROM sites WHERE name = 'Harbour Depot')`,
        ),
        byForeignId: await manager.getRepository(Incident).countBy({ siteId: birch.site }),
      }));

    await expect(search(ALDER)).resolves.toEqual({
      text: 0,
      bySite: [{ count: 0 }],
      byForeignId: 0,
    });
    await expect(search(BIRCH)).resolves.toEqual({
      text: 1,
      bySite: [{ count: 2 }],
      byForeignId: expect.any(Number) as number,
    });
  });
});

describe('writing', () => {
  it("updates and deletes nothing when targeting another tenant's rows", async () => {
    const affected = await asTenant(ALDER, async (manager) => ({
      update: (await manager.update(Incident, { id: birch.incident }, { title: 'Overwritten' }))
        .affected,
      deleteAction: (await manager.delete(CorrectiveAction, { id: birch.action })).affected,
      deleteAttachment: (await manager.delete(Attachment, { id: birch.attachment })).affected,
      // An unfiltered bulk update touches the tenant's own rows only.
      bulk: (await manager.createQueryBuilder().update(Site).set({ address: null }).execute())
        .affected,
    }));

    expect(affected).toEqual({
      update: 0,
      deleteAction: 0,
      deleteAttachment: 0,
      bulk: counts.get(`sites:${ALDER}`),
    });
    const untouched = await superuser((client) =>
      one<{ title: string; actions: number; addresses: number }>(
        client,
        `SELECT (SELECT title FROM incidents WHERE id = $1) AS title,
                (SELECT count(*)::int FROM corrective_actions WHERE id = $2) AS actions,
                (SELECT count(address)::int FROM sites WHERE tenant_id = $3) AS addresses`,
        [birch.incident, birch.action, BIRCH],
      ),
    );
    expect(untouched).toEqual({
      title: expect.not.stringMatching(/Overwritten/) as string,
      actions: 1,
      addresses: counts.get(`sites:${BIRCH}`),
    });
  });

  it.each<[string, Write]>([
    [
      'insert a row with the other tenant id',
      (m: EntityManager) =>
        m.insert(Site, { tenantId: BIRCH, name: 'Smuggled site', address: null }),
    ],
    [
      'move an own row to the other tenant',
      (m: EntityManager) =>
        m.createQueryBuilder().update(Site).set({ tenantId: BIRCH }).where('true').execute(),
    ],
    [
      'upsert into the other tenant',
      (m: EntityManager) =>
        m.upsert(
          KpiDaily,
          {
            tenantId: BIRCH,
            day: '2026-11-27',
            openIncidents: 0,
            overdueActions: 0,
            severityCounts: {},
          },
          ['tenantId', 'day'],
        ),
    ],
    [
      'write an audit entry for the other tenant',
      (m: EntityManager) =>
        m.insert(AuditLogEntry, { tenantId: BIRCH, action: 'x', entityType: 'x', diff: {} }),
    ],
  ])('cannot %s: the policy check rejects it', async (_label, write) => {
    const failure = await failureOf(asTenant(ALDER, write));
    expect(failure?.code).toBe('42501');
    expect(failure?.message).toMatch(/new row violates row-level security policy/);
  });

  it.each<[string, Write, string]>([
    [
      'an incident at a site of the other tenant',
      async (m: EntityManager) => {
        const own = await m.getRepository(Incident).findOneByOrFail({ status: 'reported' });
        await m.insert(Incident, {
          tenantId: ALDER,
          siteId: birch.site,
          reference: 'INC-2026-9001',
          title: 'Foreign site',
          description: 'Points at a site of the other tenant.',
          severity: 'low',
          status: 'reported',
          occurredAt: new Date(),
          reportedBy: own.reportedBy,
        });
      },
      'incidents_site_fk',
    ],
    [
      'a corrective action on an incident of the other tenant',
      (m: EntityManager) =>
        m.insert(CorrectiveAction, {
          tenantId: ALDER,
          incidentId: birch.incident,
          title: 'Foreign action',
          dueDate: '2026-12-31',
          status: 'open',
        }),
      'corrective_actions_incident_fk',
    ],
    [
      'an action owned by a user of the other tenant',
      async (m: EntityManager) => {
        const incident = await m.getRepository(Incident).findOneByOrFail({ status: 'reported' });
        await m.insert(CorrectiveAction, {
          tenantId: ALDER,
          incidentId: incident.id,
          title: 'Foreign owner',
          ownerId: birch.user,
          dueDate: '2026-12-31',
          status: 'open',
        });
      },
      'corrective_actions_owner_fk',
    ],
  ])(
    'cannot reference %s: the composite foreign key rejects it',
    async (_label, write, constraint) => {
      const failure = await failureOf(asTenant(ALDER, write));
      expect(failure?.code).toBe('23503');
      expect(failure?.message).toContain(constraint);
    },
  );
});

describe('without a tenant', () => {
  it('every table looks empty and inserts are rejected', async () => {
    const tables = ENTITIES.map((entity) => dataSource.getMetadata(entity).tableName);

    const visible = await dataSource.transaction(async (manager) => {
      const result: Record<string, number> = {};
      for (const table of tables) {
        const [row] = await manager.query<{ count: number }[]>(
          `SELECT count(*)::int AS count FROM ${table}`,
        );
        result[table] = row?.count ?? -1;
      }
      return result;
    });
    const failure = await failureOf(
      dataSource.transaction((manager) =>
        manager.insert(Site, { tenantId: ALDER, name: 'No tenant', address: null }),
      ),
    );

    expect(visible).toEqual(Object.fromEntries(tables.map((table) => [table, 0])));
    expect(failure?.code).toBe('42501');
  });

  it('a pooled connection forgets the tenant when the transaction ends', async () => {
    const single = new DataSource(
      runtimeDataSourceOptions({ url: db.appUrl, poolMax: 1, statementTimeoutMs: 5_000 }),
    );
    const runner = new TenantTransactions(new DatabaseConnection(single));
    try {
      await runner.run(ALDER, ({ manager }) => manager.count(Incident));
      await runner
        .run(ALDER, () => Promise.reject(new Error('rolled back on purpose')))
        .catch(() => undefined);

      // Same connection (pool of one), no transaction: the setting is reset to '', which the
      // policy treats like a missing tenant instead of failing the uuid cast.
      const after = await single.query<{ setting: string; incidents: number }[]>(
        `SELECT current_setting('app.tenant_id', true) AS setting,
                (SELECT count(*)::int FROM incidents) AS incidents`,
      );
      expect(after).toEqual([{ setting: '', incidents: 0 }]);
    } finally {
      await single.destroy();
    }
  });

  it('the tenant cannot be set where it would not hold', async () => {
    // The default manager autocommits each statement; a fresh query runner has no transaction.
    const bare = dataSource.createQueryRunner();
    try {
      await expect(setTransactionTenant(dataSource.manager, ALDER)).rejects.toThrow(
        /inside a transaction/,
      );
      await expect(setTransactionTenant(bare.manager, ALDER)).rejects.toThrow(
        /inside a transaction/,
      );
    } finally {
      await bare.release();
    }
  });

  it('a malformed tenant id fails the query instead of matching rows', async () => {
    const failure = await failureOf(
      dataSource.transaction(async (manager) => {
        await manager.query(`SELECT set_config('app.tenant_id', $1, true)`, ["x' OR 'a'='a"]);
        return manager.count(Incident);
      }),
    );
    expect(failure?.code).toBe('22P02');
  });
});

describe('concurrency', () => {
  it('interleaved transactions for both tenants each see their own tenant only', async () => {
    const runs = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? ALDER : BIRCH));
    const results = await Promise.all(
      runs.map((tenant) =>
        asTenant(tenant, async (manager) => {
          await manager.query('SELECT pg_sleep(0.005)');
          const rows = await manager.query<{ tenant: string }[]>(
            `SELECT DISTINCT tenant_id::text AS tenant FROM incidents`,
          );
          return { tenant, seen: rows.map((r) => r.tenant) };
        }),
      ),
    );
    for (const { tenant, seen } of results) expect(seen).toEqual([tenant]);
  });
});

describe('the runtime role cannot bypass row-level security', () => {
  const asApp = (sql: string) => withClient(db.appUrl, (client) => failureOf(client.query(sql)));

  it.each([
    [
      'disable RLS',
      'ALTER TABLE incidents DISABLE ROW LEVEL SECURITY',
      /must be owner of table incidents/,
    ],
    ['stop forcing RLS', 'ALTER TABLE incidents NO FORCE ROW LEVEL SECURITY', /must be owner/],
    ['drop the policy', 'DROP POLICY tenant_isolation ON incidents', /must be owner/],
    [
      'loosen the policy',
      'ALTER POLICY tenant_isolation ON incidents USING (true)',
      /must be owner/,
    ],
    [
      'add a permissive policy',
      'CREATE POLICY open_door ON incidents USING (true)',
      /must be owner/,
    ],
    [
      'truncate (TRUNCATE ignores RLS)',
      'TRUNCATE incidents',
      /permission denied for table incidents/,
    ],
    ['become the owner', 'SET ROLE safetyboard_owner', /permission denied to set role/],
    [
      'become a superuser',
      'SET SESSION AUTHORIZATION postgres',
      /permission denied to set session authorization/,
    ],
    [
      'grant itself BYPASSRLS',
      'ALTER ROLE safetyboard_app BYPASSRLS',
      /permission denied to alter role/,
    ],
    [
      'create objects',
      'CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
      /permission denied for schema public/,
    ],
    [
      'read migration history',
      'SELECT * FROM schema_migrations',
      /permission denied for table schema_migrations/,
    ],
  ])('cannot %s', async (_label, sql, message) => {
    const failure = await asApp(sql);
    expect(failure?.code).toBe('42501');
    expect(failure?.message).toMatch(message);
  });

  it('cannot read around the policies by turning row_security off', async () => {
    const failure = await withClient(db.appUrl, async (client) => {
      await client.query('SET row_security = off');
      return failureOf(client.query('SELECT count(*) FROM incidents'));
    });
    expect(failure?.code).toBe('42501');
    expect(failure?.message).toMatch(/query would be affected by row-level security policy/);
  });

  it("cannot see another tenant's values in planner statistics", async () => {
    await superuser((client) => client.query('ANALYZE incidents'));
    const visible = await asTenant(ALDER, (manager) =>
      manager.query<unknown[]>(`SELECT attname FROM pg_stats WHERE tablename = 'incidents'`),
    );
    expect(visible).toEqual([]);
  });
});
