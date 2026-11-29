import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Row-level security on every table and least-privilege grants for the runtime role.
 *
 * - ENABLE turns the policies on; FORCE applies them to the table owner too, so the migration
 *   and seed role is filtered like the API. Only a superuser or a BYPASSRLS role skips them,
 *   and the database roles are neither (docker/postgres/init).
 * - The policy compares with `app.tenant_id`, which the API sets per transaction with
 *   `set_config(..., true)`. `current_setting(..., true)` returns NULL when the setting was
 *   never defined, and an empty string once a transaction-local value has been reset; both
 *   become NULL, and `tenant_id = NULL` is never true. A missing tenant means no rows.
 * - The policy is not restricted to a role, so it covers every role that is subject to RLS.
 * - `safetyboard_app` gets row privileges only: no TRUNCATE (it ignores RLS), no REFERENCES,
 *   no DDL. It cannot change tenants or the audit trail.
 *
 * The table list and the expression are frozen here on purpose: later tables enable RLS in
 * their own migration, and an integration test fails for any table that lacks it.
 */
export class TenantIsolation1795824000001 implements MigrationInterface {
  name = 'TenantIsolation1795824000001';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column } of PROTECTED) {
      await queryRunner.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(
        `CREATE POLICY tenant_isolation ON ${table}
          USING (${column} = ${CURRENT_TENANT})
          WITH CHECK (${column} = ${CURRENT_TENANT})`,
      );
    }
    for (const [privileges, tables] of GRANTS) {
      await queryRunner.query(`GRANT ${privileges} ON ${tables.join(', ')} TO ${APP_ROLE}`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const [privileges, tables] of GRANTS) {
      await queryRunner.query(`REVOKE ${privileges} ON ${tables.join(', ')} FROM ${APP_ROLE}`);
    }
    for (const { table } of PROTECTED) {
      await queryRunner.query(`DROP POLICY tenant_isolation ON ${table}`);
      await queryRunner.query(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    }
  }
}

const APP_ROLE = 'safetyboard_app';

const CURRENT_TENANT = `nullif(current_setting('app.tenant_id', true), '')::uuid`;

const PROTECTED = [
  // A tenant sees its own row and nothing else.
  { table: 'tenants', column: 'id' },
  ...[
    'users',
    'sites',
    'incidents',
    'corrective_actions',
    'attachments',
    'audit_log',
    'kpi_daily',
    'idempotency_keys',
  ].map((table) => ({ table, column: 'tenant_id' })),
] as const;

const GRANTS: readonly (readonly [string, readonly string[]])[] = [
  // Tenants are provisioned by operators, not through the API.
  ['SELECT', ['tenants']],
  [
    'SELECT, INSERT, UPDATE, DELETE',
    ['users', 'sites', 'incidents', 'corrective_actions', 'attachments', 'idempotency_keys'],
  ],
  // The KPI job upserts one row per tenant and day.
  ['SELECT, INSERT, UPDATE', ['kpi_daily']],
  // Insert-only: the next migration also rejects changes with a trigger.
  ['SELECT, INSERT', ['audit_log']],
];
