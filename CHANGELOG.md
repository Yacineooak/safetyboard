# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Dependencies: commitlint 21.3, lint-staged 17.6.3, Recharts patch release, `supports-color` 11.

### Fixed

- **`pnpm lint` and `pnpm format`:** Prettier also skips the files a clone ignores locally (`.git/info/exclude`), as Git does, besides `.gitignore` and `.prettierignore`. A personal file in the working tree no longer fails the lint.

### Security

- **Advisories in test-only dependencies:** pnpm overrides in `pnpm-workspace.yaml` pin patched versions until the direct dependencies pick them up:
  - `glob` 13.0.7 for GHSA-3g3m-2fjr-6pw4;
  - `minimatch` 11.0.9 for GHSA-g3hv-75wg-m249.

  Both reached only the integration tests (`testcontainers` → `archiver`), never the apps or their images.

## [1.1.0] - 2026-11-30

### Added

- **Command palette:** Ctrl+K (⌘K on a Mac), or the search button in the header, opens it.
  - It can go to any section, report an incident (for roles allowed to), find an incident by reference or title through the BFF, and switch the theme.
  - It is an ARIA combobox and listbox in a native `<dialog>`, and works from the keyboard alone.
  - The header carries only the button and the shortcut; the dialog's code loads on first use.
- **Illustrated empty states:** a small decorative line drawing in each empty list, drawn in the design tokens (`components/ui/empty-illustrations.tsx`).
- **Sign-in hero:** on wide screens, a warehouse plan where incidents are reported, given an action and closed.
  - It is SVG and CSS only, with no script and nothing to download.
  - It is hidden from assistive technology, and still under reduced motion.

### Changed

- **Dashboard charts:**
  - Each chart's drawing (Recharts) is a separate chunk.
  - A chart loads only when it scrolls into view (`IntersectionObserver` and `next/dynamic` without SSR).
  - The server-rendered caption and data table stay the accessible version, and a skeleton keeps the chart's space while it loads.
  - The drawing renders in a React transition, so it never runs as one long task.
  - This cuts the script on the dashboard's first load.

### Security

Fixes from a source review of every trust boundary:

- **Open redirect after sign-in:** a return path with a dot segment, such as `/.//evil.example/`, passed the checks and then normalized to `//evil.example/`, which a browser resolves to another site.
  - `safeReturnTo` now also checks the normalized path, and the sealed sign-in transaction uses the same check.
  - Redirects to a string path can no longer leave the app's origin (`seeOther`). Only URLs the server built for Keycloak may.
- **Request bodies buffered before the session check:** `proxy.ts` matched `/api/v1/*`, so Next.js buffered every body up to 10 MiB in memory before the BFF checked anything. It also cut uploads within the multipart overhead of 10 MiB short (a `400`).
  - The proxy now runs on pages only.
  - The BFF route refreshes tokens itself, after its origin, session and CSRF checks, then streams the body to the API.
  - `proxyClientMaxBodySize` is 16 KB, since pages accept no body.
  - Route handlers and static assets get HSTS from `next.config.ts`.
- **Event streams leaked when a client left early:** a client that disconnected while the guards ran left behind a subscription and a heartbeat timer, which nothing ever released.
  - The handler now does nothing for a closed connection.
  - It releases everything on the response's `close`, and on token expiry or a failed subscription.
- **Cross-tenant activity count in the timeline:** timeline entries were identified by the audit log's global sequence, so the gap between two ids showed how much every other tenant wrote. Entries now have a random `public_id` (migration `1795824000005`), and the timeline returns it.
- **CSV formulas inside a value:** only a value's first character was neutralized, but Excel splits on `;` in many locales. A formula character after `;`, a tab or a line break now gets the apostrophe too. Titles and site names refuse control characters.
- **Browser-chosen request ids:** the BFF passed the browser's `X-Request-Id` to the API, which stores it in audit entries. The BFF now mints a fresh id for every call.
- **Browser-chosen client address:** the BFF passed on a browser's `X-Forwarded-For`, so a user could spend another address's per-IP budget.
  - The BFF now passes on only the entry a trusted proxy appended: the new `TRUSTED_PROXY_HOPS` setting, 1 in the reference deployment and 0 (no address) by default.
- **Malformed pagination cursors:** a cursor whose value did not fit its sort column failed the query (`500`). It is now refused as `400`.

### Fixed

- **Command palette shortcut before the page is ready:** the header button advertised Ctrl+K (`aria-keyshortcuts`) in the server-rendered HTML, before the shortcut's listener existed, so a key pressed in that moment did nothing.
  - The attribute is now set only once the listener is attached, and removed with it.
  - The end-to-end `signIn` helper waits for it (`waitForInteractiveShell`), so tests no longer press keys into a page that is still hydrating. This was the intermittent E2E failure on `main` after the palette started loading on first use.

## [1.0.0] - 2026-11-29

The first release: every milestone of the specification (M0–M13). The entries below list what each milestone added and changed.

### Added

- Documentation and release (M13):
  - **`ARCHITECTURE.md`:** Mermaid diagrams of the system context, the containers, the sign-in sequence, a request through to row-level security, live events, and the data model.
  - **ADRs:**
    - 0012: tokens on the server (a BFF), not in the browser;
    - 0013: TypeORM over Prisma;
    - 0014: server-sent events over WebSockets;
    - 0015: Keycloak as the identity provider;
    - ADR-0008 now records the alternatives to BullMQ.
  - **README:** rewritten, with screenshots and a demo GIF. They are captured from a freshly seeded stack by `e2e/media` (`npx playwright test --config media/playwright.config.ts`, then `python media/make_gif.py`). `python media/make_social_preview.py` builds the repository's social preview image.
  - **`SECURITY.md`:** how to report a vulnerability, and the scan results at the release.
- Infrastructure as code and CI completion (M12):
  - **Terraform:** a validate-only reference deployment for AWS in `infra/terraform`, which deploys nothing ([docs/infrastructure.md](docs/infrastructure.md)):
    - modules for the network, database (RDS PostgreSQL, encrypted, private, Multi-AZ), cache (Valkey with TLS), storage (private, encrypted S3), registry (ECR, immutable, scanned), cluster, ALB (TLS 1.2/1.3, WAF) and the ECS Fargate services;
    - an `envs/example` that wires them, with every secret in Secrets Manager;
    - an estimated monthly cost from AWS's Price List API, and the accepted risks.
  - **`terraform.yml`:** `terraform fmt`, `validate`, TFLint with the AWS ruleset, and Checkov. Every Checkov skip is justified in the code and in the docs.
  - **`security.yml`:** gitleaks over the whole git history; Trivy on the dependencies, secrets, Dockerfiles and both images; CycloneDX SBOMs of the images; dependency review on pull requests.
  - **`codeql.yml`:** CodeQL `security-extended` on the TypeScript and the workflows.
  - **`lighthouse.yml`:** Lighthouse CI on the sign-in page and on signed-in pages after a scripted Keycloak sign-in (`pnpm lighthouse`), on the mobile and desktop profiles. The results are in [docs/lighthouse.md](docs/lighthouse.md).
    - Accessibility and best practices score 100 everywhere, and desktop performance 100.
    - Mobile performance is 98 on the sign-in page and 78–92 on the signed-in pages, under the 95 target, because of blocking time from hydration and the dashboard's charts. It is reported as a warning. Lowering it is a follow-up: load the charts after the first paint or render them on the server.
  - **Private repository:** CodeQL and dependency review need GitHub Advanced Security on a private repository. Until this one is public, they skip themselves with a notice.
  - **Docs:** [docs/ci.md](docs/ci.md) describes every workflow and how to run the scans locally.
  - **Web app:** an app icon (the missing favicon logged a console error) and a `robots.txt` that keeps crawlers out of an internal tool.
- Security hardening (M11, ADR-0011):
  - **CSP:** a strict Content-Security-Policy on every page, with a fresh nonce per response and `'strict-dynamic'`, and no `unsafe-inline` or `unsafe-eval` for scripts. Next.js's scripts and the theme script carry the nonce. Every page is now rendered per request.
  - **Headers:** on every web response, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, cross-origin policies and a `Permissions-Policy`; HSTS when served over HTTPS. BFF routes and static assets get a policy that allows nothing.
  - **API headers:** the API sets its own security headers, errors included: a deny-all CSP, `no-referrer` and `Cache-Control: no-store`.
  - **CORS:** a CORS allowlist (`CORS_ALLOWED_ORIGINS`), empty by default, exact origins only.
  - **Upload limit:** a per-user upload rate limit (`RATE_LIMIT_UPLOAD_MAX_REQUESTS`, 20 a minute), on top of the existing export limit.
  - **Log redaction:** logged errors keep an allowlist of fields. Every log message and stack is redacted of tokens, credentials, secret query parameters and email addresses, in the API, the worker and the BFF (`redactLogText` in `@safetyboard/shared`).
  - **Tests:** an E2E `security` suite (no CSP violation on any page, injected markup that cannot run, no framing, headers everywhere, cookie flags), and an integration test that a real session leaves no titles, file names, emails, tokens or signed URLs in the logs.
  - **Docs:** `docs/asvs-checklist.md` (ASVS 5.0, all 253 Level 1 and 2 requirements, with status and links) and `docs/threat-model.md` (STRIDE, trust boundaries, abuse cases).
- End-to-end and accessibility tests (M10):
  - Playwright suites in `e2e/` (`pnpm test:e2e`) against the full compose stack, with every test signing in through Keycloak:
    - sign-in per role, with what each role is offered, no token readable by scripts, the return path, and sign-out at Keycloak;
    - the incident lifecycle across four people: report, investigate, assign an action, complete it, close, reopen as admin. The manager's open page updates by live events;
    - tenant isolation through the UI and the BFF: another organization's incident is not found by URL, search or API, and cannot be changed;
    - upload rules: accepted files, content sniffing, client-side size and type checks, downloads;
    - CSV export: the download, its filter, formula neutralization.
  - axe (WCAG 2.1 A/AA) on every main page, in light and dark, desktop and phone: zero serious or critical violations. A keyboard skip-link check too.
  - `.github/workflows/e2e.yml`: builds the stack, runs the suites, and uploads the report, traces, videos and container logs when a test fails.
- Web features (M9, ADR-0010):
  - **Dashboard:** key figures from the nightly aggregation (counting up), a 12-week severity trend and incidents by site (Recharts, each with a data table for screen readers), and a live activity feed.
  - **Incidents:** a filterable, sortable, paged list whose view is saved in the URL; reporting with inline validation and an Idempotency-Key; a detail page with editing, the workflow moves the API allows (closing and reopening ask first), corrective actions, attachments and a timeline from the audit trail.
  - **Corrective actions:** added from an incident; started, completed and cancelled optimistically, with rollback and a toast if refused; a board by status with Mine, Overdue and All views.
  - **Attachments:** checked in the browser (PNG, JPEG, PDF, 10 MB) before upload, downloaded through fresh presigned links.
  - **CSV export:** of the current view, with progress until the download link.
  - **Sites** (admins add, rename and delete), **People** (members, roles and what each role can do) and **Settings** (theme, account, sign-out).
  - **Live updates:** server-sent events through the BFF refresh whatever the page shows, and feed the activity list.
  - **UX states:** skeletons, empty states with a next step, error and not-found states, confirm dialogs, toasts, a light/dark/system theme without a flash, and motion that stops under reduced motion.
  - TanStack Query, Zustand, motion and Recharts.
  - Tests: component tests with Testing Library for the forms, filters, workflow, actions (optimistic and rollback), uploads, export, sites, live events, feed, theme and UI states; unit tests for filters, forms, timeline, dashboard aggregation and formatting. `pnpm stack:verify` renders every main page after a real sign-in.
- Web foundation and BFF authentication (M8, ADR-0009):
  - Sign-in through the Next.js BFF, with Authorization Code + PKCE (S256), `state` and `nonce`, using openid-client 6. The code is redeemed server-side, and the tokens never reach the browser: they live in an iron-session sealed cookie (`__Host-sb-session`, httpOnly, Secure, `SameSite=Lax`, split in two chunks).
  - The sign-in attempt is sealed in a separate 10-minute cookie and spent at the callback. Return paths are limited to this site.
  - Server-side refresh in `proxy.ts` one minute before the access token expires. Concurrent requests share one refresh, because Keycloak rotates refresh tokens and accepts each one once. A refused refresh signs the user out; an unreachable Keycloak keeps a still-valid token.
  - RP-initiated sign-out (`POST /api/auth/logout`): the cookies are deleted, and Keycloak's session ends with `id_token_hint`, then returns to the app.
  - CSRF: `Sec-Fetch-Site`/`Origin` checks on every state change, plus a signed double-submit token (sealed in the session, mirrored in the readable `__Host-sb-csrf` cookie). Cross-site reads through the BFF are refused too.
  - The BFF proxy at `/api/v1/*`: browser code calls the API's own paths on the web origin, with the typed client from `@safetyboard/shared`. The handler adds the bearer token, allowlists headers both ways, and streams responses (server-sent events included). Server Components call the API directly with the session's token.
  - Design tokens in CSS variables: color, typography, spacing, radius, elevation and motion, light and dark from one `light-dark()` declaration. Tailwind's default palette is removed, so only token colors exist, and a test checks WCAG AA contrast in both themes.
  - Base components (`Button`, `ButtonLink`, `Card`, `Badge`, `Alert`, `Skeleton`, `Avatar`), the app shell (skip link, header, main navigation with `aria-current`, user menu with sign-out), the sign-in page, and a dashboard with today's KPIs from the API.
  - `GET /api/health` for the web container's healthcheck.
  - Tests:
    - unit tests for session sealing, sign-in transactions, CSRF helpers, return paths, refresh coordination and the BFF header rules;
    - route-handler and proxy tests with Keycloak mocked;
    - component tests.
  - `pnpm stack:verify` signs in through the BFF like a browser. It checks every cookie flag, that no token appears in the page, and the CSRF refusals, then signs out through Keycloak.
- Background jobs and live events (M7, ADR-0008):
  - A worker entrypoint (`node dist/worker.js`, `pnpm dev:worker`) and a compose `worker` container from the API image, with a loopback-only health endpoint and a graceful shutdown that lets running jobs finish.
  - BullMQ queues with fixed nightly schedules (`KPI_CRON`, `REMINDERS_CRON`, `MAINTENANCE_CRON`, in `JOBS_TIMEZONE`):
    - `kpi-aggregate` writes `kpi_daily` per tenant (open incidents, overdue actions, mean hours to close, counts per severity), and runs once when the worker starts;
    - `overdue-reminders` emails each owner their own overdue corrective actions, once per day, through SMTP (Mailpit locally);
    - `export-csv` builds exports in the background with progress;
    - `maintenance` purges idempotency keys older than 24 hours, as ADR-0006 promised.
  - Five attempts with exponential backoff, no retries for invalid payloads, and a `dead-letter` queue recording every job that failed for good.
  - Scheduled jobs fan out to one job per tenant, each in its own tenant transaction under row-level security. Tenant ids come from `tenant_directory()`, a narrow `SECURITY DEFINER` function (migration `1795824000004`).
  - `GET /api/v1/kpis?from&to` returns the tenant's daily figures.
  - `GET /api/v1/events`: server-sent events (`incident.created`, `incident.updated`, `action.updated`) for the caller's tenant only, published after commit through Redis, with replay after `Last-Event-ID`, a `resync` event when history was trimmed, heartbeats, and a `reauthenticate` event when the token expires.
  - `afterCommit` callbacks on tenant transactions.
  - Tests: Redis suites for retries, dead letters and shutdown; a PostgreSQL + Redis + RustFS + Mailpit suite for every queue; an event suite for tenant scoping, commit order, replay and expiry.
  - `pnpm stack:verify` checks the worker, its schedules, today's KPIs, the event stream and an asynchronous export.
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

- The live feed falls back to polling when the browser gives up on the event stream: the page refreshes every 30 seconds and tries a new stream every minute, as the specification asks. Before, it only showed "offline".
- The runtime images no longer contain npm, npx, corepack or yarn, which only ran at build time. The npm bundled with the Node.js base image carried six high-severity advisories.
- Under reduced motion, pages and new live-feed items appear without fading in. Motion's `reducedMotion="user"` only removed the movement. The axe suite now runs with reduced motion, so it never scans an element halfway through a fade.
- `.dockerignore` leaves out `infra/` and test output; Terraform's provider cache broke image builds.

- Logged errors no longer carry every property of the error, such as a failed query's text and parameters, a driver's detail with the conflicting values, or an SMTP envelope. pino-http had passed them through its standard serializer.
- Zod runs jitless in browsers, which the CSP needs: the shared package sets it before building its schemas, and the web app imports `z` from `@/lib/zod` (ESLint enforces it).

- The BFF forwards each browser's address (`X-Forwarded-For`) to the API, and the compose API trusts its private network (`TRUST_PROXY=uniquelocal`). Before, every user shared the BFF's one per-IP rate-limit budget.
- The compose API allows 3000 requests a minute per IP and 600 per user (`RATE_LIMIT_*` overrides them). On one machine every browser and every end-to-end worker comes from the same address, and the suite exhausted the defaults (300 and 120), which are unchanged.
- The actions board names its incidents with one list call instead of one call per incident.
- Accessibility fixes found by the axe suite:
  - the dashboard charts are no longer focusable inside their hidden wrapper; the data tables beside them stay the accessible version;
  - the user menu is one link, named by the person's name and roles, which phones read out too.
- `pnpm stack:verify` follows every page of the incident list.
- The web container needs the BFF settings (`APP_ORIGIN`, `API_INTERNAL_URL`, `OIDC_*`, `SESSION_SECRET`; compose sets demo-only values), and its healthcheck uses `/api/health`. `pnpm dev` creates `apps/web/.env.local` from `apps/web/.env.example`.
- CSV exports are asynchronous: `POST /exports/incidents` answers `202` with an export id, and `GET /exports/{id}` reports its progress and, once it is complete, a presigned URL. Exports over 10,000 rows stop at 10,000 with `truncated: true` instead of failing with `422`. Exports need the worker running.
- `pnpm dev` also starts Mailpit, whose SMTP port is now published on `127.0.0.1:1025` for `pnpm dev:worker`. The worker's variables (`SMTP_URL` and the schedules) are added to `apps/api/.env`; the API ignores them.
- The Keycloak demo users have fixed ids in the realm export, so tokens' `sub` matches the seeded `users.keycloak_sub`. Run `docker compose down -v` once to re-import the realm.
- `pnpm dev` also starts PostgreSQL, runs the migrations and the seed, and adds new variables from `apps/api/.env.example` to an existing `apps/api/.env`.
- `pnpm dev` also starts Keycloak, whose keys the API needs to verify tokens.
- `S3_ENDPOINT`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are new required API variables, and `pnpm dev` also starts the storage service.
- `RATE_LIMIT_MAX_REQUESTS` is now `RATE_LIMIT_IP_MAX_REQUESTS`. The per-IP limit is one budget across all routes, as documented; the library default had counted each route separately.
- `AUTH_ISSUER` is a new required API variable (`pnpm dev` adds it to `apps/api/.env`).
- The tenancy HTTP tests authenticate with signed access tokens instead of a test-only tenant header.

[Unreleased]: https://github.com/Yacineooak/safetyboard/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/Yacineooak/safetyboard/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Yacineooak/safetyboard/releases/tag/v1.0.0
