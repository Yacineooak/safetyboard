# ADR-0013: TypeORM over Prisma

- Status: accepted
- Date: 2026-11-29

## Context

The specification names TypeORM with migrations. This record checks that choice against the main alternatives for what this project needs from a data layer:

1. **One transaction per request on one pinned connection.** It must start with `SELECT set_config('app.tenant_id', $1, true)`, and every query of the request must run on that connection: row-level security reads the setting there (ADR-0004).
2. **Migrations that are plain SQL.** Row-level security means `ENABLE` / `FORCE ROW LEVEL SECURITY`, policies, grants, an append-only trigger and a `SECURITY DEFINER` function. None of that is a column definition.
3. **NestJS integration with request scope,** so services get the request's transaction without passing it around.
4. **Tests against a real PostgreSQL**, including the runtime role's lack of privileges.

## Options

| Need                                                | TypeORM 1.x                                                                                        | Prisma                                                                                                                          | Drizzle / Kysely                                        |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Pin a connection for the request, `SET LOCAL` first | `QueryRunner`: an explicit connection with `startTransaction()`; repositories bound to its manager | interactive `$transaction(async (tx) => …)` with `tx.$executeRaw` for `set_config`; documented client-extension pattern for RLS | explicit transactions; the setting is one raw statement |
| Migrations for policies, grants, triggers           | migration classes with raw SQL, reviewed like code                                                 | `prisma migrate` generates SQL from the schema; policies, grants and triggers are hand-edited into the generated files          | SQL files (Drizzle Kit) or hand-written (Kysely)        |
| Schema source of truth                              | migrations; entities only map columns                                                              | `schema.prisma`                                                                                                                 | TypeScript schema (Drizzle) or the database (Kysely)    |
| Type safety of queries                              | weakest of the three: query builder results are loosely typed                                      | strong, generated client                                                                                                        | strong, inferred                                        |
| NestJS                                              | first-party `@nestjs/typeorm`                                                                      | community integration                                                                                                           | community integration                                   |

## Decision

Keep TypeORM, used narrowly:

- **Migrations:** raw SQL in migration classes, listed explicitly (never `synchronize`).
- **Entities:** they only map columns.
- **Requests:** a request-scoped `TenantContext` wraps the transaction's `EntityManager`; jobs use `TenantTransactions.run(tenantId, …)` the same way.
- **Queries:** query builders with bound parameters, and an allowlist for sortable columns.

## Consequences

- **Transactions without ceremony:** the pinned connection is explicit and visible in one place, the tenancy module. A query cannot silently run outside the request's transaction unless it uses the data source directly, which code review and the isolation suites catch.
- **Policies live in migrations:** every RLS policy and grant sits in a migration a reviewer reads as SQL, and `schema.int-spec.ts` fails if a table lacks them.
- **Weak result types:** query builder results are loosely typed. Response DTOs are therefore mapped explicitly and validated by the OpenAPI schemas, and the integration suites cover the queries.
- **What would change the choice:** Prisma's generated client, or Drizzle's inferred types, would catch more mistakes at compile time. Either would be a reasonable choice for a new project; neither is worth a rewrite here.

## Alternatives considered

- **Prisma:** strong types and good tooling. RLS works through interactive transactions or a client extension. Policies, grants and triggers would still be hand-written SQL inside generated migrations, and a second schema language would sit next to the SQL that matters most here.
- **Drizzle or Kysely:** typed SQL builders with explicit transactions; a good fit technically, without first-party NestJS support.
- **No ORM (node-postgres only):** the least magic, at the cost of writing the mapping, pagination and repository layer by hand.
