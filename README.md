# SafetyBoard

A multi-tenant web application for reporting safety incidents and tracking corrective actions through a controlled workflow. It is a reference implementation built with synthetic data. Two design goals drive it: the database itself enforces tenant isolation (PostgreSQL Row-Level Security), and a Next.js backend-for-frontend keeps OIDC tokens out of the browser.

> **Status: early development.** In place so far:
>
> - the monorepo toolchain and CI (milestone M0);
> - the local Docker stack with Keycloak, PostgreSQL, Redis, S3 storage and Mailpit (M1);
> - the API foundation (M2): validated configuration, structured JSON logs with request ids, RFC 9457 errors, health checks, Redis-backed rate limiting, and an OpenAPI contract with a generated typed client;
> - the database layer (M3): migrations for every table, tenant isolation enforced by PostgreSQL row-level security, one tenant-scoped transaction per request, a seed with two demo tenants, and a Testcontainers isolation suite;
> - authentication and authorization (M4): Keycloak access tokens verified against a cached JWKS, the tenant taken from the token only, deny-by-default access policies on every route, the role matrix with a test for every cell, and rate limits per IP and per user;
> - the domain API (M5): sites, incidents with a tested state machine, per-tenant references, optimistic locking and idempotent creation, corrective actions, an audit trail written in the same transaction, and cursor pagination;
> - attachments and exports (M6): uploads to S3-compatible storage validated by content sniffing and size, presigned expiring downloads, and rate-limited CSV exports with formula injection neutralized;
> - background jobs and live events (M7): a separate BullMQ worker for nightly KPIs, overdue-action reminders by email and asynchronous CSV exports, with retries, a dead-letter queue and graceful shutdown, plus a tenant-scoped server-sent event stream fed through Redis and resumable with `Last-Event-ID`;
> - the web foundation and BFF sign-in (M8): Authorization Code + PKCE through Next.js route handlers, tokens sealed in httpOnly `__Host-` cookies and refreshed server-side, CSRF protection, sign-out at Keycloak, a design-token system with light and dark themes, and the app shell;
> - the web features (M9): dashboard with live activity and charts, incidents (list with saved filters, report, detail, workflow, timeline), corrective actions (optimistic updates, board), attachments, CSV export, sites, people and settings;
> - end-to-end and accessibility tests (M10): Playwright suites per role against the compose stack (lifecycle, tenant isolation, uploads, export) and axe on every page, in CI;
> - security hardening (M11): a nonce-based Content-Security-Policy, security headers on the web app and the API, a CORS allowlist, upload rate limits, redacted logs, an [ASVS 5.0 checklist](docs/asvs-checklist.md) and a [threat model](docs/threat-model.md);
> - infrastructure as code and CI (M12): a validate-only [AWS reference deployment](docs/infrastructure.md) in Terraform, plus [workflows](docs/ci.md) for Trivy, CodeQL, gitleaks, dependency review, Lighthouse CI and the Terraform checks.
>
> The release comes next; see [CHANGELOG.md](CHANGELOG.md). This README will document the full system as it lands.

## Stack

| Area     | Choice                                                                       |
| -------- | ---------------------------------------------------------------------------- |
| Monorepo | pnpm 12 workspaces, Turborepo                                                |
| Web      | Next.js 16 (App Router), React 19, Tailwind CSS 4                            |
| API      | NestJS 12 (ESM, Express adapter)                                             |
| Data     | PostgreSQL 16 with Row-Level Security, Redis (BullMQ), S3-compatible storage |
| Auth     | Keycloak (OIDC, Authorization Code + PKCE)                                   |
| Quality  | TypeScript 6 (strict), ESLint 10, Prettier, Vitest 5, GitHub Actions         |

## Quickstart

Clone the repository, make sure Docker is running, and from the repository root run:

```sh
docker compose up -d --wait   # web :3000, API :4000, Keycloak :8080, Mailpit :8025, RustFS :9001
```

That starts the full local stack with two fictional tenants and ten demo users. All of them use the
password `demo-only-Passw0rd`, which, like every committed credential, is **demo-only**. See
[docs/local-development.md](docs/local-development.md) for URLs, demo logins, how identity is wired
and how to verify the stack with `pnpm stack:verify`.

## Tenant isolation

Every tenant's rows live in shared tables, and PostgreSQL decides which rows a query can see. Each table has row-level security enabled **and forced**, so even the table owner is filtered, with one policy:

```sql
CREATE POLICY tenant_isolation ON incidents
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
```

- **Per-request tenant.** The API wraps each authenticated request in one transaction that first runs `SELECT set_config('app.tenant_id', $1, true)`, with the tenant from the verified token's `tenant_id` claim ([ADR-0005](docs/adr/0005-api-authentication-and-authorization.md)). The setting is transaction-local, so it cannot leak to the next request on a pooled connection.
- **No tenant, no rows.** Without the setting, every table looks empty and writes are rejected.
- **A runtime role that cannot bypass it.** `safetyboard_app` owns no tables, is neither a superuser nor `BYPASSRLS`, and has no TRUNCATE (which ignores policies).
- **No cross-tenant references.** Foreign keys include `tenant_id`, so a row cannot point at another tenant's row.

The isolation suite (`apps/api/test/tenancy/`, Testcontainers) runs as the runtime role. It reads and counts every table as each tenant, then tries joins, aggregates, search, updates, deletes, and inserts and references into the other tenant. It also proves that the role cannot switch RLS off. The trade-offs against schema- or database-per-tenant are in [ADR-0004](docs/adr/0004-tenant-isolation-postgres-rls.md).

## Working on the code

Requires Node.js 24.22.3 (see `.node-version`) and Corepack, which ships with Node 24.

```sh
corepack enable
pnpm install
pnpm verify   # lint, typecheck, unit + integration tests (needs Docker), dependency audit
```

To run the apps with hot reload (Docker must be running):

```sh
pnpm dev      # api on http://localhost:4000 (docs at /api/docs), web on http://localhost:3000
```

On first run this creates `apps/api/.env` from `apps/api/.env.example` (demo-only values), starts
the compose PostgreSQL and Redis services, and applies migrations and the demo seed
(`pnpm db:migrate`, `pnpm db:seed`). If the `api`/`web` containers hold ports 4000/3000, it says
so and stops; free them with `docker compose stop api web`.

Every error the API returns is an RFC 9457 problem document; the types are listed in
[docs/api/problems.md](docs/api/problems.md). After changing an API route or schema, run
`pnpm openapi:generate` to refresh the committed OpenAPI document and the typed client in
`packages/shared`.

## Repository layout

```
apps/api         NestJS REST API
apps/web         Next.js web app and backend-for-frontend
packages/shared  Domain vocabulary, problem-details schema, OpenAPI document and typed API client
docker           Dockerfiles, Keycloak realm, Postgres and storage init scripts
scripts          Repository tooling (stack verification, coverage summary)
docs             Local development guide, API problem types and architecture decision records
```

## Design decisions

- [ADR-0001: Node 24, TypeScript 6, ESM and Vitest for the API](docs/adr/0001-toolchain-node24-ts6-esm-vitest.md)
- [ADR-0002: RustFS instead of MinIO for local S3 storage](docs/adr/0002-object-storage-rustfs.md)
- [ADR-0003: OpenAPI 3.0.3, generated from Zod schemas](docs/adr/0003-openapi-3.0-from-zod.md)
- [ADR-0004: Tenant isolation with PostgreSQL row-level security](docs/adr/0004-tenant-isolation-postgres-rls.md)
- [ADR-0005: API authentication and authorization](docs/adr/0005-api-authentication-and-authorization.md)
- [ADR-0006: Domain API: workflow, concurrency, idempotency and pagination](docs/adr/0006-domain-api.md)
- [ADR-0007: Attachments and CSV exports](docs/adr/0007-attachments-and-exports.md)

## License

[MIT](LICENSE)
