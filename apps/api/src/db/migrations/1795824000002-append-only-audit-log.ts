import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes the audit trail append-only in the database, in two layers:
 *
 * 1. Privileges: the runtime role was granted SELECT and INSERT only (previous migration), and
 *    UPDATE, DELETE and TRUNCATE are revoked explicitly so a later broad GRANT is visible here.
 * 2. A statement-level trigger that raises on UPDATE, DELETE and TRUNCATE for every role,
 *    including the schema owner. Statement level, so it fires even when row-level security
 *    leaves no row to change.
 *
 * The owner could still drop or disable the trigger; operators with owner credentials are
 * trusted, and changing the trigger requires a migration that goes through review.
 */
export class AppendOnlyAuditLog1795824000002 implements MigrationInterface {
  name = 'AppendOnlyAuditLog1795824000002';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC, safetyboard_app`,
    );
    await queryRunner.query(
      `CREATE FUNCTION audit_log_reject_change() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog
        AS $$
        BEGIN
          RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP
            USING ERRCODE = 'insufficient_privilege';
        END;
        $$`,
    );
    await queryRunner.query(
      `CREATE TRIGGER audit_log_append_only
        BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
        FOR EACH STATEMENT EXECUTE FUNCTION audit_log_reject_change()`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER audit_log_append_only ON audit_log`);
    await queryRunner.query(`DROP FUNCTION audit_log_reject_change()`);
  }
}
