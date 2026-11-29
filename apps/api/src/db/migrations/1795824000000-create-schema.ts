import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tables, constraints and indexes of the data model. Every tenant table carries `tenant_id`, and
 * every reference to another tenant-owned row is a composite foreign key that includes
 * `tenant_id`: foreign-key checks bypass row-level security, so a plain `site_id` reference
 * would let a row point at another tenant's site. Row-level security and grants follow in
 * the next migration. Allowed values are spelled out here instead of imported, so this
 * migration never changes after it ships; an integration test compares them with
 * `@safetyboard/shared`.
 */
export class CreateSchema1795824000000 implements MigrationInterface {
  name = 'CreateSchema1795824000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of UP) await queryRunner.query(statement);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'idempotency_keys',
      'kpi_daily',
      'audit_log',
      'attachments',
      'corrective_actions',
      'incidents',
      'sites',
      'users',
      'tenants',
    ]) {
      await queryRunner.query(`DROP TABLE ${table}`);
    }
  }
}

const UP = [
  `CREATE TABLE tenants (
    id uuid PRIMARY KEY,
    name text NOT NULL CONSTRAINT tenants_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    slug text NOT NULL CONSTRAINT tenants_slug_format
      CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 63),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT tenants_slug_key UNIQUE (slug)
  )`,

  `CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    keycloak_sub text NOT NULL CONSTRAINT users_keycloak_sub_length
      CHECK (char_length(keycloak_sub) BETWEEN 1 AND 255),
    email text NOT NULL CONSTRAINT users_email_format
      CHECK (char_length(email) BETWEEN 3 AND 320 AND position('@' IN email) > 1),
    display_name text NOT NULL CONSTRAINT users_display_name_length
      CHECK (char_length(display_name) BETWEEN 1 AND 200),
    role text NOT NULL CONSTRAINT users_role_check
      CHECK (role IN ('admin', 'manager', 'reporter', 'viewer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT users_keycloak_sub_key UNIQUE (keycloak_sub),
    CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id)
  )`,
  `CREATE UNIQUE INDEX users_tenant_email_key ON users (tenant_id, lower(email))`,

  `CREATE TABLE sites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    name text NOT NULL CONSTRAINT sites_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    address text CONSTRAINT sites_address_length CHECK (char_length(address) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT sites_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT sites_tenant_id_id_key UNIQUE (tenant_id, id)
  )`,
  `CREATE UNIQUE INDEX sites_tenant_name_key ON sites (tenant_id, lower(name))`,

  `CREATE TABLE incidents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    site_id uuid NOT NULL,
    reference text NOT NULL CONSTRAINT incidents_reference_format
      CHECK (reference ~ '^INC-[0-9]{4}-[0-9]{4,}$'),
    title text NOT NULL CONSTRAINT incidents_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
    description text NOT NULL CONSTRAINT incidents_description_length
      CHECK (char_length(description) BETWEEN 1 AND 10000),
    severity text NOT NULL CONSTRAINT incidents_severity_check
      CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    status text NOT NULL DEFAULT 'reported' CONSTRAINT incidents_status_check
      CHECK (status IN ('reported', 'investigating', 'corrective_action', 'closed', 'reopened')),
    occurred_at timestamptz NOT NULL,
    reported_by uuid NOT NULL,
    assigned_to uuid,
    version integer NOT NULL DEFAULT 1 CONSTRAINT incidents_version_positive CHECK (version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    CONSTRAINT incidents_closed_at_matches_status
      CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
    CONSTRAINT incidents_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT incidents_site_fk FOREIGN KEY (tenant_id, site_id) REFERENCES sites (tenant_id, id),
    CONSTRAINT incidents_reported_by_fk
      FOREIGN KEY (tenant_id, reported_by) REFERENCES users (tenant_id, id),
    CONSTRAINT incidents_assigned_to_fk
      FOREIGN KEY (tenant_id, assigned_to) REFERENCES users (tenant_id, id),
    CONSTRAINT incidents_tenant_id_id_key UNIQUE (tenant_id, id),
    CONSTRAINT incidents_tenant_reference_key UNIQUE (tenant_id, reference)
  )`,
  // Default list order (newest first) with a unique tiebreaker for cursor pagination.
  `CREATE INDEX incidents_tenant_created_idx ON incidents (tenant_id, created_at DESC, id DESC)`,
  `CREATE INDEX incidents_tenant_status_idx ON incidents (tenant_id, status)`,
  `CREATE INDEX incidents_tenant_site_idx ON incidents (tenant_id, site_id)`,
  `CREATE INDEX incidents_tenant_reported_by_idx ON incidents (tenant_id, reported_by)`,
  `CREATE INDEX incidents_tenant_assigned_to_idx ON incidents (tenant_id, assigned_to)
    WHERE assigned_to IS NOT NULL`,

  `CREATE TABLE corrective_actions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    incident_id uuid NOT NULL,
    title text NOT NULL CONSTRAINT corrective_actions_title_length
      CHECK (char_length(title) BETWEEN 1 AND 200),
    description text CONSTRAINT corrective_actions_description_length
      CHECK (char_length(description) BETWEEN 1 AND 10000),
    owner_id uuid,
    due_date date NOT NULL,
    status text NOT NULL DEFAULT 'open' CONSTRAINT corrective_actions_status_check
      CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
    version integer NOT NULL DEFAULT 1 CONSTRAINT corrective_actions_version_positive
      CHECK (version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    CONSTRAINT corrective_actions_completed_at_matches_status
      CHECK ((status = 'done') = (completed_at IS NOT NULL)),
    CONSTRAINT corrective_actions_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT corrective_actions_incident_fk
      FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
    CONSTRAINT corrective_actions_owner_fk
      FOREIGN KEY (tenant_id, owner_id) REFERENCES users (tenant_id, id)
  )`,
  `CREATE INDEX corrective_actions_tenant_incident_idx ON corrective_actions (tenant_id, incident_id)`,
  `CREATE INDEX corrective_actions_tenant_owner_idx ON corrective_actions (tenant_id, owner_id)
    WHERE owner_id IS NOT NULL`,
  // Overdue reminders and the overdue KPI only look at actions that are still open.
  `CREATE INDEX corrective_actions_tenant_due_idx ON corrective_actions (tenant_id, due_date)
    WHERE status IN ('open', 'in_progress')`,

  `CREATE TABLE attachments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    incident_id uuid NOT NULL,
    object_key text NOT NULL,
    filename text NOT NULL CONSTRAINT attachments_filename_length
      CHECK (char_length(filename) BETWEEN 1 AND 255),
    content_type text NOT NULL CONSTRAINT attachments_content_type_check
      CHECK (content_type IN ('image/png', 'image/jpeg', 'application/pdf')),
    size_bytes integer NOT NULL CONSTRAINT attachments_size_range
      CHECK (size_bytes BETWEEN 1 AND 10485760),
    uploaded_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT attachments_object_key_tenant_prefix
      CHECK (starts_with(object_key, tenant_id::text || '/') AND char_length(object_key) <= 1024),
    CONSTRAINT attachments_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT attachments_incident_fk
      FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
    CONSTRAINT attachments_uploaded_by_fk
      FOREIGN KEY (tenant_id, uploaded_by) REFERENCES users (tenant_id, id),
    CONSTRAINT attachments_object_key_key UNIQUE (object_key)
  )`,
  `CREATE INDEX attachments_tenant_incident_idx ON attachments (tenant_id, incident_id)`,

  `CREATE TABLE audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL CONSTRAINT audit_log_action_length CHECK (char_length(action) BETWEEN 1 AND 100),
    entity_type text NOT NULL CONSTRAINT audit_log_entity_type_length
      CHECK (char_length(entity_type) BETWEEN 1 AND 100),
    entity_id uuid,
    diff jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT audit_log_diff_object
      CHECK (jsonb_typeof(diff) = 'object'),
    request_id text CONSTRAINT audit_log_request_id_length
      CHECK (char_length(request_id) BETWEEN 1 AND 128),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT audit_log_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id),
    CONSTRAINT audit_log_actor_fk FOREIGN KEY (tenant_id, actor_id) REFERENCES users (tenant_id, id)
  )`,
  `CREATE INDEX audit_log_tenant_entity_idx ON audit_log (tenant_id, entity_type, entity_id, created_at)`,
  `CREATE INDEX audit_log_tenant_created_idx ON audit_log (tenant_id, created_at DESC)`,

  `CREATE TABLE kpi_daily (
    tenant_id uuid NOT NULL,
    day date NOT NULL,
    open_incidents integer NOT NULL CONSTRAINT kpi_daily_open_incidents_non_negative
      CHECK (open_incidents >= 0),
    overdue_actions integer NOT NULL CONSTRAINT kpi_daily_overdue_actions_non_negative
      CHECK (overdue_actions >= 0),
    mean_hours_to_close numeric(10, 2) CONSTRAINT kpi_daily_mean_hours_non_negative
      CHECK (mean_hours_to_close >= 0),
    severity_counts jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT kpi_daily_severity_counts_object
      CHECK (jsonb_typeof(severity_counts) = 'object'),
    CONSTRAINT kpi_daily_pkey PRIMARY KEY (tenant_id, day),
    CONSTRAINT kpi_daily_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id)
  )`,

  `CREATE TABLE idempotency_keys (
    tenant_id uuid NOT NULL,
    key text NOT NULL CONSTRAINT idempotency_keys_key_length CHECK (char_length(key) BETWEEN 1 AND 255),
    request_hash text NOT NULL CONSTRAINT idempotency_keys_request_hash_format
      CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    response jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT idempotency_keys_pkey PRIMARY KEY (tenant_id, key),
    CONSTRAINT idempotency_keys_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id)
  )`,
  // Expired keys are purged per tenant by age.
  `CREATE INDEX idempotency_keys_tenant_created_idx ON idempotency_keys (tenant_id, created_at)`,
];
