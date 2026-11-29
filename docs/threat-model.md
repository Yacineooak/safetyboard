# Threat model

SafetyBoard holds the safety incidents of several organizations (tenants) in one deployment. The worst outcomes are:

- one organization reading or changing another's data;
- someone acting with a role they do not have;
- the audit trail being rewritten.

This document lists what is protected, where the trust boundaries are, the threats per component (STRIDE), and the abuse cases with the controls and tests that answer them. The OWASP ASVS mapping is in [asvs-checklist.md](asvs-checklist.md).

## What is protected

| Class              | Data                                                                                                             | Protection required                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Credentials**    | Passwords; access, refresh and ID tokens; the session secret; database, Redis, storage and SMTP credentials      | Never in the browser (except the user's own password, typed into Keycloak), never logged, never in URLs. Tokens are sealed in an HttpOnly cookie and travel only server to server. Passwords are hashed by Keycloak.                                               |
| **Tenant data**    | Incidents (titles, descriptions, locations, severity), corrective actions, sites, attachments, CSV exports, KPIs | Readable and writable only within the tenant, by the roles the role matrix allows. Never cached in browsers or shared caches, never logged. Files are kept in private buckets, downloaded through presigned URLs that expire, and exports are deleted after a day. |
| **Personal data**  | Member names, emails (Keycloak and the users table), the actor in the audit trail                                | Emails are left out of member lists, kept out of logs, and used only to send reminders.                                                                                                                                                                            |
| **Integrity data** | The audit trail (actor, action, field diff, request id)                                                          | Append-only: written in the same transaction as the change, and protected by database privileges and a trigger.                                                                                                                                                    |

## Trust boundaries

```mermaid
flowchart LR
  subgraph Internet["Untrusted: the browser and the internet"]
    B[Browser]
  end
  subgraph Edge["Trust boundary 1: the public origins"]
    W["Web BFF (Next.js)\nsealed session cookie, CSRF and origin checks, CSP"]
    K["Keycloak\nsign-in, brute-force detection"]
    S3P["Object storage, public address\npresigned GET only"]
  end
  subgraph Private["Trust boundary 2: the private network"]
    A["API (NestJS)\nJWT verification, roles, rate limits"]
    WK[Worker]
    R[(Redis)]
    PG[("PostgreSQL\nRLS forced, app role without BYPASSRLS")]
    S3[(Object storage)]
    M[SMTP]
  end
  B -- "HTTPS: pages, /api/v1 (cookie + CSRF token)" --> W
  B -- "HTTPS: sign-in form" --> K
  B -- "HTTPS: presigned download" --> S3P
  W -- "bearer access token, X-Forwarded-For" --> A
  W -- "back-channel: code, refresh, logout (client secret)" --> K
  A -- "JWKS" --> K
  A -- "SET LOCAL app.tenant_id per transaction" --> PG
  A -- "rate-limit counters, queues, events" --> R
  A -- "put, presign" --> S3
  WK --> PG
  WK --> R
  WK --> S3
  WK -- "reminders" --> M
  S3P --- S3
```

- **Boundary 1, browser to public origins.** Everything from the browser is untrusted: cookies, headers (including `X-Forwarded-For`), bodies, file contents and names. The browser holds no token; it holds a sealed session cookie it cannot read.
- **Boundary 2, the public origins to the private network.** The API trusts only verified bearer tokens. Their tenant and roles come from the token's claims, never from a header or body. PostgreSQL trusts only the tenant set inside the transaction, and the application role cannot bypass row-level security.
- **Database to application role.** The schema owner runs migrations only. At runtime the API connects as `safetyboard_app`, which is NOSUPERUSER, NOBYPASSRLS and NOINHERIT, without TRUNCATE and without UPDATE or DELETE on the audit log.

### Communication paths

| From        | To             | What                                      | Authenticated by                                                                 |
| ----------- | -------------- | ----------------------------------------- | -------------------------------------------------------------------------------- |
| Browser     | Web BFF        | pages, `/api/v1/*`, `/api/auth/*`         | session cookie; state changes also need the CSRF token and a same-origin request |
| Browser     | Keycloak       | sign-in and sign-out pages                | the user's password                                                              |
| Browser     | Object storage | file and CSV downloads                    | presigned, expiring URL                                                          |
| Web BFF     | Keycloak       | discovery, code exchange, refresh, logout | client secret                                                                    |
| Web BFF     | API            | every API call                            | bearer access token                                                              |
| API         | Keycloak       | signing keys (JWKS)                       | none needed (public keys)                                                        |
| API, worker | PostgreSQL     | all data                                  | `safetyboard_app` role                                                           |
| API, worker | Redis          | rate limits, queues, events               | password                                                                         |
| API, worker | Object storage | files, exports                            | access key                                                                       |
| Worker      | SMTP           | overdue reminders                         | SMTP settings                                                                    |

## STRIDE

| Threat                                                | Where            | Control                                                                                                                                                 | Checked by                                                                                                                   |
| ----------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Spoofing:** forged or replayed tokens               | API              | RS256 only, issuer JWKS, `exp`, `nbf`, `aud`, `typ: Bearer`, required UUID `tenant_id`                                                                  | `apps/api/test/auth/access-token-verifier.spec.ts`, `authentication.spec.ts`, `keycloak.int-spec.ts`                         |
| **Spoofing:** stolen session cookie                   | BFF              | HttpOnly, `__Host-`, Secure, SameSite; tokens sealed (AES-256 plus HMAC); 10 h maximum, 30 min idle; nonce CSP against the XSS that would steal it      | `e2e/tests/security.spec.ts`, `e2e/tests/auth.spec.ts`, `apps/web/src/lib/server/session-data.test.ts`                       |
| **Spoofing:** password guessing                       | Keycloak         | brute-force detection (5 failures, lockout growing to 15 min), 12-character minimum                                                                     | `docker/keycloak/realm-export.json`, `scripts/verify-stack.mjs`                                                              |
| **Tampering:** cross-tenant writes                    | API, PostgreSQL  | forced RLS with `WITH CHECK`; tenant only from the token; composite foreign keys                                                                        | `apps/api/test/tenancy/isolation.int-spec.ts`, `test/domain/api-isolation.int-spec.ts`, `e2e/tests/tenant-isolation.spec.ts` |
| **Tampering:** lost updates                           | API              | optimistic locking (`version`, 409); idempotency keys for creates                                                                                       | `apps/api/test/domain/incidents.int-spec.ts`                                                                                 |
| **Tampering:** CSRF                                   | BFF              | `Sec-Fetch-Site`/`Origin` check plus double-submit token on every state change; `SameSite`; sign-out is a POST                                          | `apps/web/src/lib/server/csrf.test.ts`, `apps/web/src/app/api/v1/[...path]/route.test.ts`                                    |
| **Repudiation:** denying a change                     | API              | audit row per change, in the same transaction, append-only                                                                                              | `apps/api/test/database/schema.int-spec.ts`, `test/domain/*.int-spec.ts`                                                     |
| **Information disclosure:** cross-tenant reads        | API, PostgreSQL  | RLS on every table, including counts, search, joins, exports, KPIs and attachments; other tenants' ids look missing (404)                               | the isolation suites above                                                                                                   |
| **Information disclosure:** tokens or PII in logs     | API, worker, BFF | allowlisted request fields; allowlisted error fields; redaction of tokens, credentials and emails in all text                                           | `apps/api/test/logging.spec.ts`, `test/domain/log-redaction.int-spec.ts`, `apps/web/src/lib/server/log.test.ts`              |
| **Information disclosure:** error details             | API              | generic problem documents with a request id; stack traces only in (redacted) logs                                                                       | `apps/api/test/problem-details.spec.ts`                                                                                      |
| **Information disclosure:** XSS                       | Web              | React escaping; nonce CSP with `strict-dynamic`; no `unsafe-inline` or `unsafe-eval`                                                                    | `e2e/tests/security.spec.ts`                                                                                                 |
| **Denial of service:** request floods                 | API              | per-IP and per-user limits in Redis, failing closed (503)                                                                                               | `apps/api/test/throttling.spec.ts`, `test/redis.int-spec.ts`                                                                 |
| **Denial of service:** expensive work                 | API, worker      | small per-user budgets for exports (5/min) and uploads (20/min); exports run in the worker; 10 MiB files, 100 kB bodies, 10 s statements, bounded pages | `apps/api/test/throttling.spec.ts`, `test/jobs/jobs.int-spec.ts`, `test/domain/attachments.int-spec.ts`                      |
| **Elevation of privilege:** acting beyond one's role  | API              | deny by default; every route declares a policy (startup check); `ROLE_MATRIX`; resource rules (`canEditIncident`, `canCompleteAction`)                  | `apps/api/test/auth/role-matrix.spec.ts`, `guards.spec.ts`, `routing.spec.ts`, `e2e/tests/incident-lifecycle.spec.ts`        |
| **Elevation of privilege:** the app role escaping RLS | PostgreSQL       | NOSUPERUSER NOBYPASSRLS; FORCE RLS; no ALTER or ownership                                                                                               | `apps/api/test/database/schema.int-spec.ts`, `test/tenancy/isolation.int-spec.ts`                                            |

## Abuse cases

### 1. Cross-tenant access

_A Birch Freight manager tries to read or change an Alder Works incident:_

- by its URL;
- by search;
- through the BFF with their own session;
- by sending another `tenant_id`.

**Controls:**

- The tenant comes from the verified token only, and is set with `SET LOCAL` in each transaction.
- RLS is forced on every table, with `WITH CHECK`.
- A missing tenant setting matches no rows.
- Other tenants' ids answer 404, never 403.

**Tests:**

- `test/tenancy/isolation.int-spec.ts`: every table and operation, counts, a forgotten tenant, the app role trying to disable RLS, an insert with another tenant's id;
- `test/domain/api-isolation.int-spec.ts`: every endpoint, filter, export and KPI query;
- `e2e/tests/tenant-isolation.spec.ts`: the UI and the BFF.

### 2. Token theft

_An attacker wants a user's access or refresh token, from script (XSS), storage, logs or URLs._

**Controls:**

- Tokens never reach the browser: the BFF keeps them in a sealed, HttpOnly, `__Host-` cookie.
- The nonce CSP blocks injected script.
- Tokens are never in URLs and never logged.
- Refresh tokens are single-use and revoked at sign-out.
- Access tokens live 5 minutes.

**Tests:**

- `e2e/tests/auth.spec.ts` ("no token is ever readable by page scripts");
- `e2e/tests/security.spec.ts` (injected markup cannot run, cookie flags);
- the logging tests.

**Residual:** a copy of the sealed cookie taken from the device itself works until its access token expires, at most 5 minutes after sign-out.

### 3. CSRF

_Another site makes the signed-in user's browser create, change or delete data, or sign out._

**Controls:**

- Every state-changing BFF route requires a same-origin request (`Sec-Fetch-Site`, or `Origin` when that header is missing) and a CSRF token header that matches the `SameSite=Strict` cookie.
- The session cookie is `SameSite=Lax`.
- Sign-out is a POST form carrying the token.
- The API needs a bearer token, which a browser never attaches by itself.

**Tests:** `apps/web/src/lib/server/csrf.test.ts`, the BFF route and auth route tests.

### 4. Upload abuse

_A user uploads a script disguised as an image, an oversized file or a flood of files, or uses a file name to inject headers or paths._

**Controls:**

- **Type and size:** the type is sniffed from the content (PNG, JPEG, PDF), the extension must match it, and files are limited to 10 MiB (parser, database constraint, browser).
- **Rate:** a per-user upload budget, checked before the body is read.
- **Storage:** object keys are random and tenant-prefixed; the user's file name is cleaned of control and bidi characters and kept as metadata only.
- **Downloads:** files are downloaded as attachments (`Content-Disposition`, RFC 6266), with the sniffed type, through expiring presigned URLs, from a separate origin.

**Tests:**

- `apps/api/test/domain/attachments.int-spec.ts`: spoofed types and extensions, oversized files, expiry;
- `src/attachments/file-checks.spec.ts`;
- `e2e/tests/uploads.spec.ts`;
- `test/throttling.spec.ts`.

**Residual:** no antivirus scan (ASVS 5.4.3).

### 5. Privilege escalation

_A reporter tries to close incidents or edit others'. A viewer tries to write. Anyone tries to forge roles in a request._

**Controls:**

- **Roles:** from the token's `roles` claim only, never from a header, body or query.
- **Routes:** deny by default; every route declares a policy or the API refuses to start.
- **Resources:** rules such as reporters editing only their own incidents are checked once the row is loaded.
- **Transitions:** the shared state machine decides which ones each role may make.

**Tests:**

- `test/auth/role-matrix.spec.ts` (every cell);
- `test/auth/guards.spec.ts`;
- `packages/shared/src/workflow.test.ts`;
- `e2e/tests/incident-lifecycle.spec.ts` (what each role may and may not do).

### 6. Audit tampering

_Someone with application access, or a compromised API, tries to rewrite or delete history._

**Controls:**

- The audit row is written in the same transaction as the change.
- The app role has no UPDATE, DELETE or TRUNCATE on `audit_log`, and a trigger raises on update and delete even for roles that have the privilege.
- RLS keeps each tenant's trail separate.

**Tests:** `apps/api/test/database/schema.int-spec.ts` (UPDATE, DELETE and TRUNCATE refused), and the domain suites, which check one audit row per change.

## Keys and secrets

| Secret                             | Held by                                    | Rotation                                                                                                                                       |
| ---------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                   | web                                        | Iron-session accepts several keys, so a new one can be added before the old one is removed; rotating signs everyone out once the old key goes. |
| Keycloak realm signing keys        | Keycloak                                   | Rotated in Keycloak; the API and BFF follow the JWKS.                                                                                          |
| `OIDC_CLIENT_SECRET`               | web, Keycloak                              | Regenerate in Keycloak, then update the web app.                                                                                               |
| Database passwords                 | db-init (owner), API and worker (app role) | `ALTER ROLE`, then restart.                                                                                                                    |
| Redis password, storage keys, SMTP | API, worker                                | Change at the service, then restart.                                                                                                           |

Every value committed to this repository is `demo-only-*`. A deployment must replace them. The reference AWS deployment keeps every secret in AWS Secrets Manager, injected into the tasks and never in Terraform variables or state ([infrastructure.md](infrastructure.md)).

## Resource-demanding functions

| Function         | Cost                           | Defense                                                                                             |
| ---------------- | ------------------------------ | --------------------------------------------------------------------------------------------------- |
| CSV export       | scans a tenant's incidents     | runs in the worker, outside the request; 5 requests a minute per user; the file expires after a day |
| Upload           | 10 MiB in memory, then storage | size limit before buffering ends; 20 requests a minute per user; streamed through the BFF           |
| Live events      | one open connection per tab    | Redis pub/sub, a tenant channel per connection; the client reconnects with backoff, then polls      |
| KPI aggregation  | per tenant per day             | nightly in the worker, deduplicated by job id                                                       |
| Lists and search | `ILIKE` over titles            | keyset pagination with a bounded page size, tenant-leading indexes, 10 s statement timeout          |

## Deployment, and what is out of scope

- **The reference AWS deployment** (`infra/terraform`, [infrastructure.md](infrastructure.md)) adds what the local stack cannot show:
  - TLS 1.2/1.3 at the load balancer;
  - a WAF with AWS managed rules and a rate limit;
  - private subnets, with per-service security groups;
  - KMS-encrypted data stores and logs;
  - Secrets Manager.

  CI validates it with Terraform, TFLint and Checkov; nothing deploys it. Its accepted risks, such as plain HTTP from the web tasks to the API inside the VPC, are listed there.

- **MFA:** it is not enforced in the demo realm; Keycloak supports it with a required action.
- **Malware scanning of uploads:** none.
