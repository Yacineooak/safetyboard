# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Database, row-level security and tenancy (M3):
  - TypeORM 1.1 migrations for every table: tenants, users, sites, incidents, corrective actions, attachments, audit log, daily KPIs and idempotency keys. They add check constraints for the shared vocabulary and workflow invariants, tenant-leading indexes, and composite foreign keys that include `tenant_id`.
  - Row-level security enabled and forced on every table, with one policy on `current_setting('app.tenant_id', true)`. The runtime role `safetyboard_app` gets row privileges only: no TRUNCATE, REFERENCES or DDL.
  - Append-only audit log: SELECT and INSERT for the runtime role, plus a statement-level trigger that rejects UPDATE, DELETE and TRUNCATE for every role.
  - One transaction per authenticated request, opened by a global interceptor that runs `set_config('app.tenant_id', $1, true)` first. Repositories come from the request-scoped `TenantContext`; jobs use `TenantTransactions.run`. Requests get a `503` problem when the database is unavailable.
  - `pnpm db:migrate` and `pnpm db:seed` (idempotent). The seed creates the two demo tenants with their users, sites, incidents and corrective actions. A one-shot `db-init` compose service runs both as the schema owner before the API starts.
  - Readiness checks PostgreSQL (Terminus TypeORM ping) next to Redis. The pool connects lazily and failures stay generic.
  - Testcontainers suites on PostgreSQL 16, using the compose bootstrap script:
    - tenant isolation for every table, and proof that the runtime role cannot bypass RLS;
    - schema, privileges, constraints and the append-only audit log;
    - migrations down and up again;
    - the HTTP request path, including rollback, concurrency and a database outage.
  - `pnpm stack:verify` checks `db-init`, migrations, RLS on every table, that the seeded users match the Keycloak users' `sub`, and the runtime role's isolation.
  - ADR-0004: row-level security compared with schema-per-tenant and database-per-tenant.
- API foundation:
  - Configuration is validated at startup: a Zod schema with typed config, and errors that name variables without their values.
  - Structured JSON logs through pino, one line per request: request id, method, path, status and duration. Headers, query strings and bodies are never logged.
  - `X-Request-Id` is accepted when safe, otherwise generated, and echoed on every response.
  - Every error is an RFC 9457 problem document with stable `type` URIs (documented in `docs/api/problems.md`) and the request id. Validation errors carry JSON Pointers; malformed JSON and oversized bodies are detected; unexpected errors are hidden behind a generic 500.
  - Request validation uses Zod schemas through NestJS 12's Standard Schema support, and rejects unknown properties.
  - `GET /api/v1/health/ready` checks Redis, next to the existing liveness endpoint.
  - Rate limiting per client IP is backed by a Redis `ThrottlerStorage`: one atomic Lua script, hash-tagged keys, and fail-closed behaviour.
  - OpenAPI 3.0.3 is generated from the same Zod schemas and served at `/api/docs`. `pnpm openapi:generate` exports it to `packages/shared` and generates an `openapi-fetch` client; a contract test and a CI diff check fail on drift. See ADR-0003.
  - Testcontainers integration suite against real Redis covering window, block, expiry, isolation, concurrency and fail-closed behaviour, plus API readiness and rate limiting end to end.
  - `pnpm stack:verify` now checks readiness, problem responses with request ids, and the served OpenAPI document.
  - `pnpm dev` prepares itself: it creates `apps/api/.env` from the example, starts the compose Redis, and explains port conflicts with the containerised apps.
- Dependabot keeps PostgreSQL on major version 16 and `@types/node` on the Node 24 major.
- Local stack (`docker compose up -d --wait`):
  - Services: PostgreSQL 16, Redis 8, Keycloak 26.8, RustFS (S3), Mailpit, plus the API and web images. Every image is pinned by tag and digest, has a healthcheck and binds to localhost only.
  - Keycloak realm `safetyboard`:
    - two fictional tenants with ten demo users;
    - a confidential BFF client restricted to Authorization Code + PKCE;
    - `tenant_id` and `roles` claims, and the `safetyboard-api` audience;
    - `tenant_id` declared admin-only in the user profile.
  - PostgreSQL bootstrap: `safetyboard_owner` and `safetyboard_app` roles (no superuser, no BYPASSRLS) and a locked-down public schema.
  - Idempotent bucket init: private attachment and export buckets; exports expire after one day.
  - Multi-stage, non-root, read-only-filesystem Dockerfiles for the API and web (`turbo prune`, `pnpm deploy`, Next.js standalone output).
  - `pnpm stack:verify`: end-to-end checks of the running stack. CI runs it in a new `compose-smoke` job.
  - `docs/local-development.md`; Dependabot updates for Dockerfile and compose images.
- Monorepo toolchain: pnpm 12 workspaces, Turborepo, strict TypeScript 6 base config, shared ESLint 10 flat config, Prettier, Conventional Commits hooks (husky, lint-staged, commitlint).
- `packages/shared`: domain vocabulary (roles, severities, incident and corrective-action statuses) with Zod schemas.
- `apps/api`: NestJS 12 (ESM) skeleton with URI versioning under `/api/v1` and a liveness endpoint.
- `apps/web`: Next.js 16 App Router skeleton with Tailwind CSS 4 and standalone output.
- Vitest 5 unit tests with v8 coverage and 80% thresholds in every package.
- GitHub Actions CI (lint, typecheck, unit and integration tests, production dependency audit, coverage summary) with actions pinned to commit SHAs; Dependabot for npm and GitHub Actions.
- ADR-0001 (toolchain) and ADR-0002 (S3-compatible storage).

### Changed

- The Keycloak demo users have fixed ids in the realm export, so tokens' `sub` matches the seeded `users.keycloak_sub`. Run `docker compose down -v` once to re-import the realm.
- `pnpm dev` also starts PostgreSQL, runs the migrations and the seed, and adds new variables from `apps/api/.env.example` to an existing `apps/api/.env`.
