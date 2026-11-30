import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gives every audit entry a random public id. The primary key is one identity sequence for all
 * tenants, so handing it out (the incident timeline did) let a user subtract two ids and learn
 * how many changes every other tenant made in between. Clients now see `public_id`; the
 * sequence stays internal, for ordering.
 *
 * Adding the column rewrites the table (the default is volatile), which is DDL: the
 * append-only trigger fires on UPDATE, DELETE and TRUNCATE statements only. Every existing
 * entry gets its own random id, and entries written later get theirs from the default.
 */
export class AuditLogPublicId1795824000005 implements MigrationInterface {
  name = 'AuditLogPublicId1795824000005';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE audit_log ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid()`,
    );
    await queryRunner.query(
      `ALTER TABLE audit_log ADD CONSTRAINT audit_log_public_id_key UNIQUE (public_id)`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE audit_log DROP COLUMN public_id`);
  }
}
