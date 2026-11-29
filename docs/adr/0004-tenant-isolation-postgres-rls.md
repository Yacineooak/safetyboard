# ADR-0004: Tenant isolation with PostgreSQL row-level security

- Status: accepted
- Date: 2026-11-29

## Context

SafetyBoard serves many organizations (tenants) from one deployment. An incident report can name injured people and describe what went wrong at a site, so one tenant must never read or change another tenant's data. That must hold even when application code has a bug, such as a query that forgets its `WHERE tenant_id = ...`.

The expected shape is many small and medium tenants on one schema that evolves quickly, and a few demo tenants locally. The specification asks for database-enforced isolation and an honest comparison of the usual options.

## Options

|                                                 | Shared schema + RLS                                                                                     | Schema per tenant                                              | Database per tenant                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| What enforces isolation                         | A policy on every table, evaluated by PostgreSQL for every statement                                    | `search_path` / qualified names chosen by the application      | Separate databases, credentials and connection pools |
| Effect of a forgotten filter in app code        | None: the policy still applies                                                                          | Wrong data if the connection points at the wrong schema        | None, unless the wrong pool is picked                |
| Main way it fails                               | Policy missing on a new table, role that bypasses RLS, tenant setting leaking across pooled connections | `search_path` set wrongly or leaking across pooled connections | Wrong routing; operational drift between databases   |
| Migrations                                      | Once                                                                                                    | Once per tenant (N schemas), partial failures to reconcile     | Once per database, fan-out tooling needed            |
| Connection pooling                              | One pool                                                                                                | One pool, but `search_path` per checkout                       | One pool per tenant; limits tenant count per server  |
| Cost of a new tenant                            | One `INSERT`                                                                                            | `CREATE SCHEMA` + migrations                                   | A database (and often an instance)                   |
| Scale in tenant count                           | Large                                                                                                   | Thousands of schemas bloat the catalog and slow migrations     | Limited by connections and cost                      |
| Noisy neighbours                                | Shared resources                                                                                        | Shared resources                                               | Separable                                            |
| Per-tenant backup, restore, deletion, residency | Hard: rows are interleaved                                                                              | Possible per schema                                            | Easy                                                 |
| Cross-tenant reporting (operators)              | Easy, with a role allowed to bypass RLS                                                                 | Union across schemas                                           | ETL across databases                                 |

## Decision

**Shared schema with row-level security**, hardened so that the database alone keeps tenants apart:

- **Two roles** (`docker/postgres/init`):
  - `safetyboard_owner` owns the schema and runs migrations and the seed.
  - `safetyboard_app` is the API's runtime role. It owns nothing, is `NOINHERIT`, and has only row privileges.
  - Neither role is a superuser or has `BYPASSRLS`.
- **`ENABLE` and `FORCE ROW LEVEL SECURITY` on every table**, including `tenants`. FORCE also subjects the owner, so the seed must scope itself like the API does. One policy per table, for all commands and all roles:

  ```sql
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  ```

  An unset or reset setting becomes `NULL`, which matches no row and allows no write. A malformed value fails the cast and the statement, so it matches nothing.

- **Composite foreign keys.** Every reference to a tenant-owned row includes `tenant_id`, for example `(tenant_id, site_id) → sites (tenant_id, id)`. Foreign-key checks bypass RLS, so a plain `site_id` reference would let a row point at a guessed id from another tenant.
- **Transaction-local tenant.** Each request (or job) runs in one transaction that starts with `SELECT set_config('app.tenant_id', $1, true)`. The value disappears at COMMIT or ROLLBACK, so a pooled connection cannot carry it into the next request.
- **No TRUNCATE, REFERENCES or DDL for the runtime role.** TRUNCATE ignores RLS. The audit log is insert-only: privileges plus a statement-level trigger that also stops the owner.

### How the API uses it

- The authentication guard records the token's `tenant_id` claim on the request ([ADR-0005](0005-api-authentication-and-authorization.md)). Nothing a client sends can set it: there is no tenant header or parameter.
- A global interceptor (`TenantTransactionInterceptor`) opens the transaction, sets the tenant and commits before the response is sent. A handler that throws rolls everything back. If no connection or transaction can be obtained, the request gets a `503` problem.
- Repositories come from the request-scoped `TenantContext`, whose entity manager is the request's transaction. Used outside a tenant transaction, it throws, and the request fails with a 500.
- Background jobs (M7) call `TenantTransactions.run(tenantId, work)` with the tenant from the job payload: the same code path, without HTTP.

We chose Nest's request scope over `AsyncLocalStorage`, as the specification asks. `TenantContext` resolves the transaction lazily because Nest builds request-scoped providers before guards run. The cost is that services depending on it are request-scoped too. `TenantTransactions.run` does not depend on that choice.

## Consequences

- **The isolation guarantee rests on a few invariants, and tests check each one.** Every table has RLS enabled, forced and a policy. Neither role can bypass RLS. The tenant setting is transaction-local. Every cross-table reference includes `tenant_id`. A new table without a policy fails `test/database/schema.int-spec.ts`.
- **Operators with owner credentials are trusted.** The owner can still `ALTER TABLE ... NO FORCE`, or drop the audit trigger. Such changes belong in reviewed migrations. Maintenance that spans tenants has to switch FORCE off deliberately in a migration.
- **Uniqueness can reveal that a row exists elsewhere.** Unique constraints are checked across all rows. Where values are user-chosen, they are unique per tenant: incident references, emails, site names. The globally unique values are `keycloak_sub`, `tenants.slug` and `attachments.object_key`. They are random or operator-assigned, and the runtime role cannot create tenants.
- **Per-tenant export, restore and deletion** need tooling that filters by `tenant_id`. They are not a native operation.
- **Performance:** every index starts with `tenant_id`, so the policy predicate can use them. Statistics in `pg_stats` are hidden from roles that RLS applies to.
- **A path to isolating a large tenant:** the schema is the same everywhere, so one tenant's rows can be moved to a dedicated database later. Routing then picks that database's pool, and everything else is unchanged.

## Verification

Integration tests run on PostgreSQL 16 in Testcontainers, with the same image and bootstrap script as the compose stack:

- `test/tenancy/isolation.int-spec.ts`:
  - reads, counts, joins, aggregates, search and filters, updates, deletes, inserts, upserts and cross-tenant references, for both tenants and every table;
  - no tenant set;
  - a pooled connection after commit and after rollback;
  - a malformed tenant id;
  - 40 interleaved transactions;
  - the runtime role failing to disable or alter RLS, change role, truncate, or switch `row_security` off;
  - planner statistics.
- `test/database/schema.int-spec.ts`:
  - RLS, FORCE and the policy expression on every table;
  - exact privileges per table, and role attributes;
  - the append-only audit log, for both roles;
  - check constraints against the shared vocabulary;
  - entity/column parity;
  - seed idempotency;
  - migrations down and up again.
- `test/tenancy/request-transaction.int-spec.ts`: the HTTP path, from guard to interceptor to `TenantContext` to RLS, including rollback, concurrency and a database outage.

Two mutation checks were run while writing these tests:

- Disabling RLS in the migration made the tenancy suites fail.
- Making `set_config` session-level made exactly the three connection-reuse tests fail.

## Deviations from the specification

- Migrations live in `apps/api/src/db/migrations/` instead of `apps/api/migrations/`. They are compiled with the API, so the image's one-shot `db-init` container runs them without TypeScript tooling.
- `audit_log.id` is `bigint GENERATED ALWAYS AS IDENTITY`, the standard equivalent of `bigserial`. Inserting needs no sequence privilege.
- The audit log's insert-only enforcement (listed under M5) ships with the table in M3.
- The `tenants` table also has a policy: a tenant sees its own row only.

## Alternatives considered

- **Application-level filtering only** (a `tenant_id` condition in every query, or an ORM global filter): one forgotten condition leaks data. Rejected as the only line of defence. Repositories still query within their tenant, so plans stay index-friendly.
- **Schema per tenant:** it isolates names, not access. The runtime role still needs rights on every schema, so a wrong `search_path` exposes another tenant just as a missing filter would. It also multiplies migrations.
- **Database per tenant:** the strongest isolation, and right for a few large tenants with residency or contractual needs. Too costly in connections, migrations and money as the default for many small tenants.
