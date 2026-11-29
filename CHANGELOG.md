# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Attachments and exports (M6, ADR-0007):
  - `POST /incidents/{id}/attachments`: one PNG, JPEG or PDF of up to 10 MiB per request.
    - The type is sniffed from the content; the declared type is ignored.
    - A name whose extension contradicts the content is refused (415).
    - Names are sanitized and read as UTF-8.
    - Keys are random and tenant-prefixed.
    - Uploading follows the incident edit rule and is audited.
    - The upload is received before any database connection is held, then authorized, stored and recorded in two short transactions. The object is deleted again if recording fails.
  - `GET /incidents/{id}/attachments` and `GET /attachments/{id}/download`, which returns a presigned URL that expires and forces a download with the stored name and type. Uploads appear on the incident timeline.
  - `POST /exports/incidents` (managers and admins):
    - a filtered CSV of the tenant's incidents (UTF-8 with a BOM, RFC 4180, formula cells neutralized), stored in the exports bucket and returned as an expiring presigned URL;
    - capped at 10,000 rows, and audited;
    - a third named throttler, `export`, limits it per user (`RATE_LIMIT_EXPORT_MAX_REQUESTS`).
  - AWS SDK v3 access to S3-compatible storage. URLs are signed for `S3_PUBLIC_ENDPOINT` while the API stores at `S3_ENDPOINT`, and storage outages answer 503.
  - `@OutsideTenantTransaction()` and `RequestTransactions.run`, for routes that must not hold a connection for their whole duration.
  - Tests:
    - sniffing, names, CSV and presigning in unit tests;
    - a PostgreSQL + RustFS suite with spoofed and oversized files, URL expiry and tampering, other tenants, export contents, export limits, and a storage outage.
  - `pnpm stack:verify` runs a real export and downloads it from the host through the public endpoint.
- Domain modules (M5, ADR-0006):
  - Sites: list, search, create, rename and delete. Writes are for admins; names are unique per tenant, case-insensitively, and a site with incidents cannot be deleted.
  - Incidents: list with filters, search and sorting; report; edit; move through the workflow; read the timeline. `GET /incidents/{id}` includes `open_actions` and the caller's `allowed_transitions`.
  - Corrective actions: per incident and across incidents (`mine`, `overdue`), add, edit, reassign, start, cancel, complete. Done and cancelled actions are final; the actions of a closed incident are frozen.
  - `GET /users` lists the tenant's members without emails, and `GET /me` adds the caller's `user_id`.
  - The incident state machine in `@safetyboard/shared` (`INCIDENT_TRANSITIONS`, `transitionDenial`, `allowedTransitions`, `canMoveAction`):
    - closing needs every action done or cancelled;
    - only admins reopen;
    - illegal moves get the new `409 invalid-transition` problem with `allowed_transitions`.
  - References `INC-<year>-<nnnn>` from a per-tenant, per-year counter, incremented by one atomic upsert and continuing after the seeded references. New table `incident_reference_counters`, with RLS enabled and forced.
  - Optimistic locking: writes send `version`, and a stale one gets `409`. Transitions and new actions lock the incident row.
  - Idempotent `POST /incidents` with `Idempotency-Key`:
    - the key is claimed and the response stored in the creating transaction, per tenant;
    - concurrent retries create once;
    - a reused key with another body, or from another user, gets `422`.
  - Keyset pagination with opaque cursors that keep PostgreSQL's microsecond precision, allowlisted sorting, enum filters and literal-wildcard search.
  - An audit entry for every create, update, transition, completion and delete, in the same transaction, with actor, request id and a diff under API field names.
  - The actor (`users.id`) is resolved from the token's `sub` once per request. A token without a profile in the tenant may read but not write.
  - Tests:
    - 400 workflow cases in `@safetyboard/shared`;
    - four PostgreSQL suites for incidents, corrective actions, sites and users, and tenant isolation through every endpoint;
    - a contract test of each route's required capability.
- Authentication and authorization (M4):
  - Keycloak access tokens are verified with `jose` against the realm's JWKS: an RS256 signature, `iss`, `aud` including `safetyboard-api`, a required `exp`, and `nbf`, with 5 seconds of clock tolerance. Only `typ: Bearer` tokens are accepted, which excludes ID and refresh tokens. The token must carry a UUID `tenant_id`, and `roles` is filtered to the application roles.
  - The key set is fetched over the back-channel (`AUTH_JWKS_URL`, `http://keycloak:8080` in compose), while the issuer stays `http://localhost:8080/realms/safetyboard`. Keys are cached for 10 minutes, and an unknown `kid` triggers a refetch at most every 30 seconds. An unreachable key set answers `503`, not `401`.
  - Global guards in a fixed order: authentication (records the principal and calls `setRequestTenant`), rate limiting, then authorization. Missing or invalid tokens get `401` with an RFC 6750 `WWW-Authenticate` challenge; insufficient roles get `403`.
  - Deny by default: every route declares `@Public()`, `@Authenticated()` or `@RequireCapability(...)`, and the API refuses to start if one does not. A typed `@CurrentUser()` decorator injects the principal.
  - The role matrix as data in `@safetyboard/shared` (`ROLE_MATRIX`, `mayAttempt`, `capabilitiesOf`), with the resource rules for its conditional cells (`canEditIncident`, `canCompleteAction`).
  - `GET /api/v1/me` returns the caller's `sub`, tenant and roles.
  - Rate limits per IP for every request and per user (`tenant_id:sub`) for authenticated ones (`RATE_LIMIT_IP_MAX_REQUESTS`, `RATE_LIMIT_USER_MAX_REQUESTS`), each one budget across all routes. `429` responses carry a standard `Retry-After`. `TRUST_PROXY` is documented for the BFF.
  - OpenAPI: a `bearer` security scheme, with `401`, `403` and `503` problem responses on protected operations.
  - Tests:
    - every rejection reason, using keys generated locally;
    - every cell of the role matrix over HTTP;
    - both rate limits and the guard order;
    - a Testcontainers suite against the compose Keycloak image and realm, with Authorization Code + PKCE sign-ins.
  - `pnpm stack:verify` signs every demo user in, checks `GET /api/v1/me`, and checks that ID tokens, refresh tokens, master-realm tokens and edited tokens are rejected.
  - ADR-0005: API authentication and authorization.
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
- `pnpm dev` also starts Keycloak, whose keys the API needs to verify tokens.
- `S3_ENDPOINT`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are new required API variables, and `pnpm dev` also starts the storage service.
- `RATE_LIMIT_MAX_REQUESTS` is now `RATE_LIMIT_IP_MAX_REQUESTS`. The per-IP limit is one budget across all routes, as documented; the library default had counted each route separately.
- `AUTH_ISSUER` is a new required API variable (`pnpm dev` adds it to `apps/api/.env`).
- The tenancy HTTP tests authenticate with signed access tokens instead of a test-only tenant header.
