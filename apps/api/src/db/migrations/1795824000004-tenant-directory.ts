import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Background jobs run once per tenant, so the scheduler needs the list of tenant ids. Row-level
 * security (forced, also for the owner) hides every tenant but the current one, and no role
 * may bypass it. This migration opens exactly one narrow window:
 *
 * - `tenant_directory()` returns tenant ids only, nothing else from any table;
 * - it runs as the owner (SECURITY DEFINER) and turns `app.tenant_directory` on for its own
 *   query only, off again before returning. (A function SET clause would be neater, but
 *   PostgreSQL reserves custom settings there to superusers.);
 * - the `tenant_directory` policy lets the owner read `tenants` only while that setting is on.
 *   Outside the function, the owner still sees no tenant without `app.tenant_id`, and the
 *   policy is for the owner alone: the runtime role setting the variable gains nothing;
 * - EXECUTE is revoked from PUBLIC and granted to the runtime role, which the worker uses.
 *
 * `search_path` is pinned, as for every SECURITY DEFINER function, so no object a caller
 * creates can be resolved inside it (and the runtime role cannot create objects anyway).
 */
export class TenantDirectory1795824000004 implements MigrationInterface {
  name = 'TenantDirectory1795824000004';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE POLICY tenant_directory ON tenants FOR SELECT TO safetyboard_owner
        USING (current_setting('app.tenant_directory', true) = 'on')`,
    );
    await queryRunner.query(
      `CREATE FUNCTION tenant_directory() RETURNS SETOF uuid
        LANGUAGE plpgsql VOLATILE SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
          PERFORM set_config('app.tenant_directory', 'on', true);
          RETURN QUERY SELECT t.id FROM public.tenants t ORDER BY t.id;
          PERFORM set_config('app.tenant_directory', 'off', true);
        END;
        $$`,
    );
    await queryRunner.query(`REVOKE ALL ON FUNCTION tenant_directory() FROM PUBLIC`);
    await queryRunner.query(`GRANT EXECUTE ON FUNCTION tenant_directory() TO safetyboard_app`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION tenant_directory()`);
    await queryRunner.query(`DROP POLICY tenant_directory ON tenants`);
  }
}
