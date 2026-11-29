# SafetyBoard

Report safety incidents, assign corrective actions and track them to closure, for many organizations in one deployment. The database itself keeps each organization's data apart, and the browser never holds an access token.

[![CI](https://github.com/Yacineooak/safetyboard/actions/workflows/ci.yml/badge.svg)](https://github.com/Yacineooak/safetyboard/actions/workflows/ci.yml)
[![E2E](https://github.com/Yacineooak/safetyboard/actions/workflows/e2e.yml/badge.svg)](https://github.com/Yacineooak/safetyboard/actions/workflows/e2e.yml)
[![CodeQL](https://github.com/Yacineooak/safetyboard/actions/workflows/codeql.yml/badge.svg)](https://github.com/Yacineooak/safetyboard/actions/workflows/codeql.yml)
[![Coverage](<https://img.shields.io/badge/coverage%20(lines)-api%2097%25%20%C2%B7%20web%2096%25%20%C2%B7%20shared%20100%25-brightgreen>)](#testing)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

![The dashboard: open incidents, overdue actions, mean time to close, the severity trend, incidents by site and the live activity feed](docs/media/dashboard.png)

![Demo: sign in through Keycloak, report an incident, assign a corrective action, complete it and close the incident, while an admin's dashboard updates live](docs/media/demo.gif)

## Why this exists

Multi-tenant SaaS tends to fail in two well-known ways:

- **A forgotten `WHERE tenant_id = ?`** shows one customer's data to another.
- **An access token in `localStorage`** is stolen by a single injected script.

SafetyBoard is a reference implementation that designs both out, in a domain where the audit trail matters (safety incidents). Everything else is built to production standards and checked by tests and CI:

- a workflow with rules;
- roles;
- uploads and exports;
- background jobs and live updates;
- accessibility, security headers and infrastructure as code.

All data in it is synthetic.

## Features

- **Incidents:**
  - report, investigate, take corrective action, close, reopen, through a state machine shared by the API and the UI;
  - per-tenant references (`INC-2026-0042`);
  - optimistic locking, idempotent creation;
  - filters, search and keyset pagination;
  - a timeline built from the audit trail.
- **Corrective actions:** owners, due dates, a board by status, "my actions", and optimistic moves that roll back with a toast.
- **Dashboard:**
  - open incidents, overdue actions, mean time to close;
  - a 12-week severity trend, incidents by site;
  - a live activity feed (server-sent events) that falls back to polling.
- **Roles:** admin, manager, reporter and viewer, from a role matrix with a test for every cell. Reporters edit only their own incidents, and only while they are new. They complete only the actions they own.
- **Attachments:** PNG, JPEG and PDF up to 10 MiB, judged by their content, stored in S3, downloaded through presigned URLs that expire.
- **CSV exports:** built by a background worker, with formula injection neutralized.
- **Overdue reminders:** by email, and nightly KPI aggregation per tenant.
- **Accessibility:** light and dark themes from design tokens, reduced motion respected, axe-checked (WCAG 2.1 AA) on every page.

| Incident                                                                        | Actions board                                           | Dark theme                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| ![An incident with its workflow, actions and timeline](docs/media/incident.png) | ![The corrective actions board](docs/media/actions.png) | ![The dashboard in the dark theme](docs/media/dashboard-dark.png) |

## Architecture

```mermaid
flowchart LR
  browser([Browser])
  subgraph public[Public]
    web["web: Next.js BFF<br/>sealed session cookie, CSRF, nonce CSP"]
    kc[Keycloak]
  end
  subgraph private[Private network]
    api["api: NestJS<br/>JWT, role matrix, rate limits"]
    worker[worker: BullMQ]
    pg[("PostgreSQL<br/>row-level security, forced")]
    redis[(Redis)]
    s3[(S3 storage)]
  end
  browser -- "cookie + CSRF token" --> web
  browser -- "sign in" --> kc
  web -- "Bearer token" --> api
  web -- "code exchange, refresh" --> kc
  api -- "SET LOCAL app.tenant_id" --> pg
  api --> redis
  api --> s3
  worker --> pg
  worker --> redis
  worker --> s3
```

A pnpm and Turborepo monorepo:

- **Apps:** `apps/web` (Next.js 16, React 19, Tailwind 4) and `apps/api` (NestJS 12, TypeORM, BullMQ).
- **Shared rules:** `packages/shared` holds the role matrix, the workflow and the generated OpenAPI client.
- **Tests:** `e2e` (Playwright, axe, Lighthouse CI).

More diagrams: the context, the sign-in sequence, a request down to the database, live events and the data model are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Quickstart

You need Docker with Compose v2.

```sh
git clone https://github.com/Yacineooak/safetyboard.git
cd safetyboard
docker compose up -d --build --wait
```

The first build takes a few minutes: the CI job that builds the stack from a clean checkout, starts it and verifies it takes three to four. Then open **http://localhost:3000** and sign in.

> **Demo-only credentials.** Every demo user's password is `demo-only-Passw0rd`. The tenants, people and `.example` addresses are fictional; nothing here is a real account.

| Tenant        | Admin                 | Manager                 | Reporter                 | Viewer                 |
| ------------- | --------------------- | ----------------------- | ------------------------ | ---------------------- |
| Alder Works   | `admin@alder.example` | `manager@alder.example` | `reporter@alder.example` | `viewer@alder.example` |
| Birch Freight | `admin@birch.example` | `manager@birch.example` | `reporter@birch.example` | `viewer@birch.example` |

Also running:

- the API and its OpenAPI docs at http://localhost:4000/api/docs;
- Keycloak at http://localhost:8080;
- Mailpit, which catches the reminder emails, at http://localhost:8025.

`pnpm stack:verify` checks the running stack end to end. [docs/local-development.md](docs/local-development.md) covers development with hot reload, migrations, the seed and every service.

## Tenant isolation explained

Every tenant's rows live in shared tables, and PostgreSQL decides which rows a statement can see. Each table has row-level security enabled **and forced**, so even the table owner is filtered, with one policy:

```sql
CREATE POLICY tenant_isolation ON incidents
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
```

- **Per-request tenant.** The API wraps each authenticated request in one transaction that first runs `SELECT set_config('app.tenant_id', $1, true)`. The tenant is the verified token's `tenant_id` claim, never a header or the body. The setting is transaction-local, so it cannot leak to the next request on a pooled connection.
- **No tenant, no rows.** Without the setting every table looks empty, and writes are refused.
- **A runtime role that cannot bypass it.** `safetyboard_app` owns no table, is neither a superuser nor `BYPASSRLS`, and has no `TRUNCATE`, which ignores policies.
- **No cross-tenant references.** Foreign keys include `tenant_id`, so a row cannot point at another tenant's row.

**The tests:**

- [`test/tenancy/isolation.int-spec.ts`](apps/api/test/tenancy/isolation.int-spec.ts) (Testcontainers) runs as the runtime role. It:
  - reads and counts every table as each tenant;
  - tries joins, aggregates, search, updates, deletes, and inserts that point into the other tenant;
  - proves that the role cannot switch RLS off.
- [`test/domain/api-isolation.int-spec.ts`](apps/api/test/domain/api-isolation.int-spec.ts) does the same through every endpoint, export and KPI query.
- [`e2e/tests/tenant-isolation.spec.ts`](e2e/tests/tenant-isolation.spec.ts) does it through the UI and the BFF.

The audit log is append-only: [`test/database/schema.int-spec.ts`](apps/api/test/database/schema.int-spec.ts) shows that `UPDATE`, `DELETE` and `TRUNCATE` on it fail. The trade-offs against schema-per-tenant and database-per-tenant are in [ADR-0004](docs/adr/0004-tenant-isolation-postgres-rls.md).

## Auth flow

```mermaid
sequenceDiagram
  autonumber
  actor U as Browser
  participant W as web (BFF)
  participant K as Keycloak
  participant A as api
  U->>W: GET /api/auth/login
  W-->>U: redirect to Keycloak (PKCE S256, state, nonce)
  U->>K: sign in
  K-->>U: redirect to /api/auth/callback?code
  U->>W: callback
  W->>K: code + verifier + client secret (back channel)
  K-->>W: access, refresh and ID tokens
  W-->>U: sealed httpOnly __Host- cookies (no token readable by scripts)
  U->>W: page or /api/v1/* (cookie, CSRF token)
  W->>A: Bearer access token (refreshed server-side when needed)
  A-->>W: JSON, filtered by RLS
```

The reasoning is in [ADR-0012](docs/adr/0012-tokens-stay-out-of-the-browser.md) (a BFF rather than tokens in the browser) and [ADR-0009](docs/adr/0009-web-bff-session.md) (how the session works).

## Testing

| Layer         | What                                                                                                                                                                                            | Command                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Unit          | shared 502, API 440 and web 331 tests; line coverage 100% / 97% / 96%                                                                                                                           | `pnpm test`             |
| Integration   | 246 tests against real PostgreSQL, Redis, RustFS, Keycloak and Mailpit (Testcontainers): tenant isolation, audit append-only, idempotency, locking, queues, events                              | `pnpm test:integration` |
| End to end    | 40 Playwright tests against the compose stack: sign-in per role, the full incident lifecycle with live updates, tenant isolation through the UI, uploads, exports, the security headers and CSP | `pnpm test:e2e`         |
| Accessibility | axe (WCAG 2.1 A/AA) on every main page, light and dark, desktop and phone: zero serious or critical violations                                                                                  | part of `pnpm test:e2e` |
| Performance   | Lighthouse CI on the public and signed-in pages, mobile and desktop ([results](docs/lighthouse.md))                                                                                             | `pnpm lighthouse`       |
| Everything    | lint, typecheck, unit, integration, audit                                                                                                                                                       | `pnpm verify`           |

The numbers are from real runs at the release. CI runs all of it on every pull request ([docs/ci.md](docs/ci.md)).

## Security

- **[Threat model](docs/threat-model.md):** STRIDE, trust boundaries, and six abuse cases with their controls and tests.
- **[OWASP ASVS 5.0 checklist](docs/asvs-checklist.md):** all 253 Level 1 and 2 requirements, with an honest status and links to code and tests.
- **[SECURITY.md](SECURITY.md):** how to report a vulnerability, and the scan results at the release.
- **In CI:** gitleaks over the full history; Trivy on the dependencies, Dockerfiles and images, with SBOMs; CodeQL; dependency review; Checkov ([docs/ci.md](docs/ci.md)).

## Infrastructure

[`infra/terraform`](infra/terraform) is a reference deployment for AWS: ECS Fargate behind an ALB with a WAF, RDS PostgreSQL, ElastiCache for Valkey, S3, ECR, KMS and Secrets Manager.

- **Not deployed:** it is validated in CI (`fmt`, `validate`, TFLint, Checkov) and **deploys nothing**. No workflow has AWS credentials.
- **Cost and risks:** [docs/infrastructure.md](docs/infrastructure.md) has an estimated monthly cost from AWS's price list and the accepted risks.

## Design decisions

| ADR                                                           | Decision                                               |
| ------------------------------------------------------------- | ------------------------------------------------------ |
| [0001](docs/adr/0001-toolchain-node24-ts6-esm-vitest.md)      | Node 24, TypeScript 6, ESM and Vitest                  |
| [0002](docs/adr/0002-object-storage-rustfs.md)                | RustFS for local S3-compatible storage                 |
| [0003](docs/adr/0003-openapi-3.0-from-zod.md)                 | OpenAPI 3.0.3, generated from Zod schemas              |
| [0004](docs/adr/0004-tenant-isolation-postgres-rls.md)        | Row-level security over schema- or database-per-tenant |
| [0005](docs/adr/0005-api-authentication-and-authorization.md) | API authentication and authorization                   |
| [0006](docs/adr/0006-domain-api.md)                           | Workflow, concurrency, idempotency, pagination         |
| [0007](docs/adr/0007-attachments-and-exports.md)              | Attachments and CSV exports                            |
| [0008](docs/adr/0008-background-jobs-and-live-events.md)      | Background jobs (BullMQ) and live events               |
| [0009](docs/adr/0009-web-bff-session.md)                      | The BFF session, cookies and CSRF                      |
| [0010](docs/adr/0010-web-data-flow-and-live-updates.md)       | Web data flow and live updates                         |
| [0011](docs/adr/0011-content-security-policy.md)              | Content-Security-Policy with nonces                    |
| [0012](docs/adr/0012-tokens-stay-out-of-the-browser.md)       | Tokens on the server (BFF), not in the browser         |
| [0013](docs/adr/0013-typeorm-over-prisma.md)                  | TypeORM over Prisma                                    |
| [0014](docs/adr/0014-server-sent-events-over-websockets.md)   | Server-sent events over WebSockets                     |
| [0015](docs/adr/0015-keycloak-as-identity-provider.md)        | Keycloak as the identity provider                      |

## Limitations

- **Not deployed anywhere.** The AWS Terraform is validated, never applied. Its accepted risks include plain HTTP from the web tasks to the API inside the VPC.
- **Authentication is the demo realm's:**
  - no multi-factor authentication;
  - no password blocklist or breached-password check;
  - Keycloak runs in development mode locally.

  All are configuration in a real deployment ([ASVS checklist](docs/asvs-checklist.md)).

- **No malware scanning of uploads.** Only PNG, JPEG and PDF are accepted, judged by content and served as attachments.
- **Mobile Lighthouse performance is under the 95 target on signed-in pages** (78–92). Hydration and the dashboard's charts block the main thread under the 4× CPU slowdown ([details](docs/lighthouse.md)).
- **Every page renders per request,** because of the nonce-based CSP: no static shells, and no CDN caching of HTML.
- **CodeQL and dependency review only run when the repository is public;** they skip themselves while it is private.
- **Delivery semantics:**
  - jobs run at least once, so a reminder email can go out twice after a worker crash;
  - live events are hints to refetch, not a guaranteed log.
- **One language (English), one time zone for jobs (UTC), one region** in the reference deployment.

## Roadmap

- Lower mobile blocking time: load the charts after the first paint, or render them on the server.
- MFA, a password blocklist and breached-password checks in the realm.
- An antivirus scan of uploads before they are served.
- The API using the task's IAM role for S3 instead of static keys, and the RDS CA bundle in the images (follow-ups in [docs/infrastructure.md](docs/infrastructure.md)).
- Per-tenant data export and deletion, and data retention periods.

## License

[MIT](LICENSE)
