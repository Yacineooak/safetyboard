# Architecture

SafetyBoard is a multi-tenant incident and corrective-action tracker. It is built around two guarantees:

- **PostgreSQL enforces tenant isolation itself**, with row-level security, so a forgotten filter in application code cannot leak another organization's data.
- **The browser never holds an OIDC token.** A Next.js backend-for-frontend (BFF) keeps the tokens in a sealed, httpOnly cookie and calls the API on the user's behalf.

This page shows how the parts fit. The reasons behind each choice are in the [architecture decision records](docs/adr/), and the operational detail is in [local-development.md](docs/local-development.md).

- [System context](#system-context)
- [Containers](#containers)
- [Signing in](#signing-in)
- [A request, through to the database](#a-request-through-to-the-database)
- [Live updates and background work](#live-updates-and-background-work)
- [Data model](#data-model)
- [Repository layout](#repository-layout)
- [Where things are enforced](#where-things-are-enforced)

## System context

```mermaid
flowchart LR
  user(["People of an organization<br/>admins, managers, reporters, viewers"])
  sb["SafetyBoard<br/>report incidents, assign corrective actions,<br/>track them to closure"]
  idp(["Keycloak<br/>OIDC identity provider"])
  mail(["SMTP relay<br/>overdue-action reminders"])
  store(["S3-compatible storage<br/>attachments, CSV exports"])

  user -- "browser, HTTPS" --> sb
  user -- "signs in" --> idp
  sb -- "OIDC: code exchange, refresh, logout" --> idp
  sb -- "email" --> mail
  sb -- "objects, presigned URLs" --> store
  user -- "downloads through presigned URLs" --> store
```

**Tenants:**

- Every organization (a tenant) has its own users, sites, incidents, corrective actions, attachments and audit trail, all in shared tables.
- A user belongs to one tenant. Keycloak puts that tenant in the token's `tenant_id` claim, and the user's roles in a `roles` claim.

## Containers

```mermaid
flowchart TB
  browser([Browser])

  subgraph edge[Public origins]
    web["web: Next.js 16 BFF :3000<br/>pages, /api/auth/*, /api/v1/* proxy,<br/>sealed session cookie, CSRF, nonce CSP"]
    kc["Keycloak :8080<br/>realm safetyboard"]
    s3p["Object storage :9000<br/>presigned GET only"]
  end

  subgraph private[Private network]
    api["api: NestJS 12 :4000<br/>JWT verification, role matrix,<br/>rate limits, domain services"]
    worker["worker: same image<br/>BullMQ jobs"]
    pg[("PostgreSQL 16<br/>RLS forced, owner and app roles")]
    redis[("Redis<br/>rate limits, queues, pub/sub")]
    s3[("RustFS / S3<br/>private buckets")]
    mailpit["SMTP (Mailpit locally)"]
  end

  browser -- "HTML, RSC, /api/v1 with cookie + CSRF token" --> web
  browser -- "sign-in form" --> kc
  browser -- "file downloads" --> s3p
  web -- "Bearer access token, X-Forwarded-For" --> api
  web -- "back-channel: token, refresh, logout" --> kc
  api -- "JWKS" --> kc
  api -- "one transaction per request,<br/>SET LOCAL app.tenant_id" --> pg
  api -- "counters, jobs, events" --> redis
  api -- "put, presign" --> s3
  worker -- "TenantTransactions.run" --> pg
  worker --> redis
  worker --> s3
  worker -- "reminders" --> mailpit
  s3p --- s3
```

| Container      | Code                                | What it owns                                                                                                                                                                                       |
| -------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **web**        | `apps/web`                          | The UI (Server Components first, client islands for interaction), the OIDC client, the session, CSRF checks, the CSP, and the BFF proxy that forwards `/api/v1/*` to the API with the user's token |
| **api**        | `apps/api`                          | Every rule: token verification, the role matrix, the incident workflow, validation, audit, rate limits, problem documents                                                                          |
| **worker**     | `apps/api` (`dist/worker.js`)       | Nightly KPI aggregation, overdue-action reminders, CSV exports; the same tenant transactions as the API                                                                                            |
| **shared**     | `packages/shared`                   | The vocabulary and rules both sides use: `ROLE_MATRIX`, the workflow state machine, problem types, the generated OpenAPI client                                                                    |
| **PostgreSQL** | `apps/api/src/db/migrations`        | The schema, row-level security policies, the append-only audit log, tenant-scoped reference counters                                                                                               |
| **Keycloak**   | `docker/keycloak/realm-export.json` | Users, passwords, sessions, roles and the `tenant_id` attribute                                                                                                                                    |

The compose file runs all of this locally (`docker compose up`); [infra/terraform](docs/infrastructure.md) describes the same containers on AWS, validated in CI but deployed nowhere.

## Signing in

Authorization Code with PKCE. The BFF is a confidential client, and the tokens it receives never leave the server.

```mermaid
sequenceDiagram
  autonumber
  actor U as Browser
  participant W as web (BFF)
  participant K as Keycloak
  participant A as api

  U->>W: GET /api/auth/login?returnTo=/incidents
  W->>W: state, nonce, PKCE verifier into a sealed __Host-sb-login cookie (10 min)
  W-->>U: 303 to Keycloak /auth (code_challenge S256, state, nonce)
  U->>K: sign-in form (password, brute-force protection)
  K-->>U: 302 to /api/auth/callback?code&state
  U->>W: GET /api/auth/callback
  W->>K: back channel: code + verifier + client secret
  K-->>W: access (5 min), refresh (single-use), ID token
  W->>W: check state, nonce, issuer, audience, require tenant_id
  W-->>U: 303 to returnTo, sealed __Host-sb-session cookies (httpOnly, Secure, Lax), __Host-sb-csrf (readable, Strict)
  U->>W: GET /incidents (cookie)
  W->>W: proxy.ts: unseal, refresh the token if it is about to expire
  W->>A: GET /api/v1/incidents (Authorization: Bearer access token)
  A-->>W: JSON
  W-->>U: HTML, with a per-request CSP nonce
```

- **Sign-out** is a POST carrying the CSRF token. The BFF deletes the cookies and redirects to Keycloak's end-session endpoint with `id_token_hint`, which ends the Keycloak session and revokes the refresh token.
- **Refresh** happens in `proxy.ts`, single-flight, because Keycloak accepts each refresh token once.

Details: [ADR-0009](docs/adr/0009-web-bff-session.md), with the choice of a BFF over tokens in the browser in [ADR-0012](docs/adr/0012-tokens-stay-out-of-the-browser.md), and the API's verification in [ADR-0005](docs/adr/0005-api-authentication-and-authorization.md).

## A request, through to the database

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant W as web (BFF)
  participant G as api guards
  participant S as api service
  participant P as PostgreSQL

  B->>W: PATCH /api/v1/incidents/{id} (cookie, X-CSRF-Token, Origin)
  W->>W: same origin? CSRF token matches the cookie?
  W->>G: PATCH /api/v1/incidents/{id} (Bearer token)
  G->>G: AuthenticationGuard: RS256 signature, iss, aud, exp, typ, tenant_id
  G->>G: RequestThrottlerGuard: per IP and per user (Redis, fails closed)
  G->>G: AuthorizationGuard: ROLE_MATRIX allows incident:edit?
  G->>S: handler, body validated by Zod (strict object)
  S->>P: BEGIN
  S->>P: SELECT set_config('app.tenant_id', <token's tenant>, true)
  S->>P: SELECT ... FROM incidents WHERE id = $1 FOR UPDATE
  Note over P: policy tenant_isolation: only rows of app.tenant_id are visible
  S->>S: canEditIncident (reporters: their own, before closure)
  S->>P: UPDATE incidents SET ..., version = version + 1 WHERE id = $1 AND version = $2
  S->>P: INSERT INTO audit_log (actor, action, diff, request_id)
  S->>P: COMMIT
  S-->>W: 200, or 409 when the version is stale
  S->>S: after commit: publish incident.updated to the tenant's channel
  W-->>B: response
```

Every table carries the same policy, enabled and forced, so even the table owner is filtered:

```sql
CREATE POLICY tenant_isolation ON incidents
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
```

- **Without a tenant setting:** the comparison is with `NULL`, and no row matches.
- **The runtime role:** `safetyboard_app` is not a superuser, cannot bypass RLS, does not own the tables, and cannot update or delete audit rows.
- **Isolation suites:** [`test/tenancy/isolation.int-spec.ts`](apps/api/test/tenancy/isolation.int-spec.ts) and [`test/domain/api-isolation.int-spec.ts`](apps/api/test/domain/api-isolation.int-spec.ts) prove this against a real PostgreSQL.

The comparison with schema-per-tenant and database-per-tenant is in [ADR-0004](docs/adr/0004-tenant-isolation-postgres-rls.md), and the ORM choice in [ADR-0013](docs/adr/0013-typeorm-over-prisma.md).

## Live updates and background work

```mermaid
sequenceDiagram
  participant S as api service
  participant R as Redis
  participant E as api /events (SSE)
  participant W as web BFF
  participant B as Browser

  B->>W: EventSource /api/v1/events (cookie)
  W->>E: streamed proxy (Bearer token)
  E->>R: SUBSCRIBE tenant:<id>
  S->>R: after commit: PUBLISH tenant:<id> incident.updated
  R-->>E: message (this tenant only)
  E-->>W: event: incident.updated, id: <stream id>
  W-->>B: event
  B->>B: live store, then router.refresh()
  Note over B,E: reconnects send Last-Event-ID, missed events replay from a Redis stream
```

- **If the browser gives up on the stream** (an error response rather than a dropped connection), the page polls instead: it refreshes every 30 seconds and tries a new stream every minute.

- **Jobs:** BullMQ queues in Redis, processed by the `worker` container.
  - Nightly KPIs fan out to one job per tenant. Reminders and CSV exports carry their tenant id and run inside `TenantTransactions.run`, under the same RLS as a request.
  - Invalid payloads go to a dead-letter queue without retries; failures retry with backoff.
- **Exports:** the API answers `202` and the worker writes the CSV to storage. The browser downloads it through a presigned URL that expires.

Decisions: [ADR-0008](docs/adr/0008-background-jobs-and-live-events.md), and SSE over WebSockets in [ADR-0014](docs/adr/0014-server-sent-events-over-websockets.md).

## Data model

```mermaid
erDiagram
  tenants ||--o{ users : has
  tenants ||--o{ sites : has
  sites ||--o{ incidents : "where it happened"
  users ||--o{ incidents : reports
  incidents ||--o{ corrective_actions : "fixed by"
  users ||--o{ corrective_actions : owns
  incidents ||--o{ attachments : has
  tenants ||--o{ audit_log : records
  tenants ||--o{ kpi_daily : "aggregated into"
  tenants ||--o{ incident_reference_counters : numbers

  incidents {
    uuid id
    uuid tenant_id
    text reference "per tenant, e.g. INC-2026-0042"
    text status "reported, investigating, corrective_action, closed, reopened"
    text severity
    int version "optimistic locking"
  }
  audit_log {
    uuid tenant_id
    uuid actor_id
    text action
    jsonb diff
    text request_id
  }
```

- **Composite keys:** every tenant-owned table references others through composite foreign keys `(tenant_id, x_id)`, so a row cannot point at another tenant's row.
- **The workflow:** the incident state machine and the corrective-action rules live in [`packages/shared/src/workflow.ts`](packages/shared/src/workflow.ts), shared by the API and the UI, and tested exhaustively.

## Repository layout

```text
apps/api          NestJS API and worker: auth, tenancy, domain modules, jobs, events
apps/web          Next.js BFF and UI: app router pages, components, server-only lib
packages/shared   Role matrix, workflow, problem types, generated OpenAPI client
e2e               Playwright + axe suites and Lighthouse CI, against the compose stack
docker            Dockerfiles, the Keycloak realm, PostgreSQL roles, storage init
infra/terraform   Validate-only AWS reference deployment
docs              ADRs, local development, CI, security, infrastructure
```

## Where things are enforced

| Concern                     | Enforced in                                                  | Proven by                                                    |
| --------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| Tenant isolation            | PostgreSQL RLS (forced), tenant from the verified token only | integration isolation suites; E2E `tenant-isolation.spec.ts` |
| Who may do what             | `ROLE_MATRIX` + resource rules in the API                    | `role-matrix.spec.ts` (every cell), E2E per role             |
| Workflow                    | `workflow.ts`, checked by the API on every transition        | exhaustive state-machine tests                               |
| Tokens never in the browser | BFF sealed cookies, nonce CSP                                | E2E `auth.spec.ts` and `security.spec.ts`                    |
| Audit cannot be rewritten   | privileges + trigger on `audit_log`                          | `schema.int-spec.ts`                                         |
| Uploads are what they claim | content sniffing, size limits, attachment downloads          | `attachments.int-spec.ts`, E2E `uploads.spec.ts`             |
| No secrets or PII in logs   | error allowlist + text redaction                             | `logging.spec.ts`, `log-redaction.int-spec.ts`               |

The full security picture is in the [threat model](docs/threat-model.md) and the [ASVS checklist](docs/asvs-checklist.md).
