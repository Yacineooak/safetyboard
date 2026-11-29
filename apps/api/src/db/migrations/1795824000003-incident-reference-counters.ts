import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-tenant, per-year counters for incident references (`INC-2026-0042`). Creating an
 * incident increments its tenant's row for the current year with one atomic upsert, so two
 * concurrent creates never get the same number: the second waits for the first to commit.
 * The first increment of a year starts from the highest reference already stored, so rows
 * inserted before this table existed (the demo seed) are never numbered twice.
 *
 * Like every table: RLS enabled and forced, the tenant policy, and row privileges only.
 * Rows are never deleted, so the runtime role gets no DELETE.
 */
export class IncidentReferenceCounters1795824000003 implements MigrationInterface {
  name = 'IncidentReferenceCounters1795824000003';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE incident_reference_counters (
        tenant_id uuid NOT NULL,
        year integer NOT NULL CONSTRAINT incident_reference_counters_year_range
          CHECK (year BETWEEN 2000 AND 9999),
        last_number integer NOT NULL CONSTRAINT incident_reference_counters_last_number_positive
          CHECK (last_number >= 1),
        CONSTRAINT incident_reference_counters_pkey PRIMARY KEY (tenant_id, year),
        CONSTRAINT incident_reference_counters_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id)
      )`,
    );
    await queryRunner.query(`ALTER TABLE incident_reference_counters ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE incident_reference_counters FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(
      `CREATE POLICY tenant_isolation ON incident_reference_counters
        USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
    );
    await queryRunner.query(
      `GRANT SELECT, INSERT, UPDATE ON incident_reference_counters TO safetyboard_app`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE incident_reference_counters`);
  }
}
