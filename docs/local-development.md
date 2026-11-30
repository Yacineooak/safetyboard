# Local development

The local stack runs every dependency in Docker. The values committed in
`docker-compose.yml`, `.env.example` and the Keycloak realm are **demo-only**: they exist so a
fresh clone starts with one command, and they must never be reused anywhere else.

## Prerequisites

- Docker with Compose v2 (Docker Desktop on Windows/macOS). About 3 GB of images are pulled
  the first time.
- Node.js 24.22.3 and pnpm (via Corepack) for the workspace scripts. `pnpm stack:verify` only
  needs Node.
- A filesystem that supports symlinks (NTFS, APFS, ext4) for the pnpm workspace. exFAT/FAT32
  drives do not work: pnpm cannot link workspace packages there.

## Start, stop, reset

```sh
docker compose up -d --wait     # builds api/web images, starts everything, waits for healthchecks
pnpm stack:verify               # checks the running stack end to end (see below)
docker compose down             # stop, keep data
docker compose down -v          # stop and delete all local data (databases, buckets)
```

Measured on a Windows 10 laptop (8 CPUs, Docker Desktop) with the base images already pulled:
a no-cache build of both app images took 135 s and `docker compose up -d --wait` took 112 s,
4 min 7 s in total. Keycloak's first start, including the realm import, is the slowest part.

Keycloak imports `docker/keycloak/realm-export.json` **only when the realm does not exist yet**.
After changing that file, run `docker compose down -v` so the next start imports it again.

On start, the one-shot `db-init` container (built from the API image) applies the database
migrations and inserts the demo tenants, then exits; the API and the worker start only after it
succeeded. See [Database](#database-migrations-seed-and-tenant-isolation).

The `worker` container runs the background jobs from the same image as the API
([Background jobs and live events](#background-jobs-and-live-events)). On SIGTERM
(`docker compose stop worker`) it lets running jobs finish, for up to 30 seconds.

## Services

| Service         | URL (host)                                                   | Notes                                                |
| --------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| Web             | http://localhost:3000                                        | Next.js BFF; sign in with any demo user              |
| API             | http://localhost:4000/api/v1/health/ready                    | NestJS; readiness checks Redis and PostgreSQL        |
| API docs        | http://localhost:4000/api/docs                               | Swagger UI; raw document at `/api/docs/openapi.json` |
| Keycloak        | http://localhost:8080/admin                                  | Admin console: `admin` / `demo-only-keycloak-admin`  |
| Account console | http://localhost:8080/realms/safetyboard/account             | Sign in as any demo user                             |
| RustFS (S3)     | http://localhost:9000 (API), http://localhost:9001 (console) | `demo-only-s3-access` / `demo-only-s3-secret`        |
| Worker          | none (`docker compose logs worker`)                          | BullMQ jobs; `/health` on the container's loopback   |
| Mailpit         | http://localhost:8025                                        | Catches all outgoing mail; SMTP on `127.0.0.1:1025`  |
| PostgreSQL      | `127.0.0.1:5433`, database `safetyboard`                     | 5433 so it does not clash with a native PostgreSQL   |
| Redis           | `127.0.0.1:6379`                                             | Password `demo-only-redis`                           |

All host ports are bound to `127.0.0.1` and can be changed in `.env` (see `.env.example`).

## Demo tenants and users (demo-only)

Every demo user's password is `demo-only-Passw0rd` (variable `SAFETYBOARD_DEMO_PASSWORD`).

| Tenant        | `tenant_id`                            | Users (role)                                                                                                                           |
| ------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Alder Works   | `8c670997-b241-4217-b1b9-0f25fffe5ec1` | `admin@alder.example`, `manager@alder.example`, `reporter@alder.example`, `reporter2@alder.example` (reporter), `viewer@alder.example` |
| Birch Freight | `5de35dab-80d5-4903-85bc-3be5d3c93421` | `admin@birch.example`, `manager@birch.example`, `reporter@birch.example`, `reporter2@birch.example` (reporter), `viewer@birch.example` |

`reporter2` exists so the "reporters edit only their own incidents" rules can be tested with a
second reporter in the same tenant. Tenant names, people and `.example` addresses are fictional.

The realm export fixes each user's Keycloak id, which becomes the token's `sub` claim. The
database seed stores the same ids in `users.keycloak_sub`, so every demo login maps to its row
(a unit test keeps the realm export and the seed data in step).

## Using the app

Open http://localhost:3000 and sign in with a demo user (above). A walkthrough that touches
every part ([ADR-0010](adr/0010-web-data-flow-and-live-updates.md)):

1. **As `reporter@alder.example`**: **Incidents → Report an incident**. The form checks the
   fields inline; the new incident opens with its reference (`INC-2026-…`).
2. **As `manager@alder.example`** (another browser, or after signing out):
   - the dashboard's **Live activity** shows reports and changes as they happen;
   - open the incident and **Start investigation**, then **Add corrective action** with an owner and a due date;
   - **Move to corrective action**; attach a photo or PDF (PNG, JPEG or PDF up to 10 MB);
   - mark the action done (on the incident, or on the **Actions** board), then **Close incident** (it asks first);
   - the timeline records every step.
3. **As `admin@alder.example`**: **Reopen** a closed incident; add, rename or delete a site under
   **Sites** (a site with incidents cannot be deleted).
4. **Incidents → Export CSV** (managers and admins) exports the current view; the worker builds
   the file and the dialog offers the download.
5. **Settings** switches between the system, light and dark themes.

Birch Freight's users see none of Alder Works' data, and the reverse.

## How identity is wired

- **Clients.**
  - `safetyboard-web` is the confidential client used server-side by the Next.js BFF. It allows only the Authorization Code flow, requires PKCE (`S256`), has exact redirect URIs and no direct grants.
  - `safetyboard-api` exists only as a token audience.
- **Claims.** Access tokens carry:
  - `iss` = `http://localhost:8080/realms/safetyboard`;
  - `aud` ∋ `safetyboard-api`;
  - `tenant_id`, taken from the user attribute;
  - `roles`, the user's realm roles (`admin`, `manager`, `reporter`, `viewer`).
- **Tenant attribute.** `tenant_id` is declared in the realm's user profile with **view/edit permission for admins only**. Users cannot see or change their tenant in the account console.
- **Hostnames.** Browsers reach Keycloak at `localhost:8080`, containers at `keycloak:8080`. `KC_HOSTNAME` pins the issuer to the browser URL, and `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` keeps token and JWKS endpoints on the internal host for server-to-server calls. The compose `api` therefore has `AUTH_ISSUER=http://localhost:8080/realms/safetyboard` and fetches its keys from `AUTH_JWKS_URL=http://keycloak:8080/realms/safetyboard/protocol/openid-connect/certs`.
- **Web sign-in** ([ADR-0009](adr/0009-web-bff-session.md)). The browser never holds a token.
  - `/api/auth/login` starts Authorization Code + PKCE at Keycloak.
  - `/api/auth/callback` redeems the code server-side and seals the tokens into httpOnly `__Host-sb-session` cookies.
  - The access token is refreshed a minute before it expires: by `proxy.ts` for pages, by the BFF route for API calls.
  - Browser code calls the API through the BFF at `http://localhost:3000/api/v1/*`, which adds the bearer token; Server Components call the API directly.
  - Sign-out is a POST that ends the Keycloak session too.
  - The web container reaches Keycloak at `keycloak:8080` (`OIDC_INTERNAL_URL`), like the API.
- **API authentication** ([ADR-0005](adr/0005-api-authentication-and-authorization.md)). The API accepts only RS256 access tokens from that issuer whose `aud` includes `safetyboard-api`, checks `exp` and `nbf`, and rejects tokens without a valid `tenant_id`. The tenant of every request comes from that claim, and the `roles` claim decides access through the role matrix in `packages/shared/src/authorization.ts`.
- **Database roles.** PostgreSQL has two application roles, created by `docker/postgres/init/`; migrations add the tables, grants and row-level security policies.
  - `safetyboard_owner` owns the schema and runs migrations and the seed.
  - `safetyboard_app` is the runtime role: no ownership, no `BYPASSRLS`, row privileges only.
  - Neither is a superuser.
- **Object storage.** It is S3-compatible ([ADR-0002](adr/0002-object-storage-rustfs.md)). `storage-init` creates the private buckets `safetyboard-attachments` and `safetyboard-exports`, and exports expire after one day.

## What `pnpm stack:verify` checks

`pnpm stack:verify` (`scripts/verify-stack.mjs`) exits non-zero if any check fails. It checks:

- every container is healthy (the worker included), and `storage-init` exited 0;
- all demo users exist and both tenants have a user for every role;
- the `tenant_id` attribute is admin-only;
- every user can use the account console;
- the web client's flow, PKCE and redirect settings;
- the client secret placeholder was resolved;
- the password grant is refused;
- the `iss`, `aud`, `tenant_id` and `roles` claims in an access token generated for each demo user;
- OIDC discovery from inside the compose network;
- PostgreSQL role attributes, and that the app role cannot create objects;
- that `db-init` exited 0, migrations are recorded, and every table has row-level security enabled, forced and a policy;
- that the seeded tenants are the realm's two tenants, and every Keycloak user has a row with its `sub`, tenant and role;
- that the app role sees no rows without a tenant, only its tenant's rows with one, and cannot disable row-level security;
- that buckets exist, anonymous listing is refused, and the exports lifecycle rule is set;
- Mailpit and web endpoints (liveness, the sign-in page);
- API liveness, and readiness with Redis and PostgreSQL up;
- that an API error is an RFC 9457 problem document echoing the caller's `X-Request-Id`;
- that the API serves its OpenAPI 3.0 document;
- API authentication with real tokens:
  - `GET /api/v1/me` without a token is a `401` with a Bearer challenge;
  - every demo user signs in through Authorization Code + PKCE, and the API returns their `sub`, tenant and roles;
  - authenticated responses carry both the per-IP and the per-user rate-limit headers;
  - ID tokens, refresh tokens, the master realm's admin token and an access token edited to name the other tenant are rejected with `401 invalid_token`;
- the web BFF, signing in as the first demo user like a browser would:
  - a signed-out page goes to `/login` with its return path, and the BFF answers `401`;
  - sign-in goes to Keycloak with PKCE (S256), `state`, `nonce` and the exact redirect URI, and the attempt is sealed in a short-lived httpOnly cookie;
  - after the callback, the session cookies are httpOnly, Secure and `SameSite=Lax` with no token inside, and the only readable cookie is the CSRF token;
  - the dashboard shows the user's name and figures, with no token anywhere in the page;
  - the BFF reaches the API with the session (`GET /api/v1/me`);
  - every main page renders (incidents, an incident, reporting, actions, sites, people, settings) with no token in its HTML;
  - cross-site reads, and state changes without the CSRF token or from another origin, get `403`;
  - sign-out refuses a wrong token, deletes the cookies and ends the Keycloak session, which returns to the app without a confirmation page;
- the domain API, read-only so the demo data stays as seeded:
  - `GET /me` returns the seeded `users.id`;
  - `GET /incidents` lists exactly the caller's tenant's incidents;
  - an incident has its allowed transitions and its timeline;
  - another tenant's incident is a `404`;
  - corrective actions page with a cursor;
  - sites and members are listed, members without emails;
- the background worker:
  - the nightly KPI, reminder and maintenance schedules are registered in Redis;
  - today's `kpi_daily` row exists for every tenant (the worker aggregates at startup), and `GET /kpis` returns it;
- `GET /events` streams `text/event-stream` and reports when it is subscribed;
- object storage through the API:
  - one real CSV export: `POST` answers `202`, and the worker completes it. It leaves `export.requested` and `export.created` audit entries and a file that expires in a day;
  - its URL is presigned for `http://localhost:9000` and downloads from the host with one line per incident;
  - the object is refused without the signature.

## Running the API and web app outside Docker

To iterate on the API and the web app with hot reload while the rest of the stack runs in Docker:

```sh
pnpm dev    # api http://localhost:4000 (pretty logs) + web http://localhost:3000
```

`pnpm dev` first runs `scripts/dev-setup.mjs`. That script:

- creates `apps/api/.env` and `apps/web/.env.local` from their `.env.example` files (demo-only values) if they are missing, or adds the variables the examples gained since (existing values are kept);
- starts the compose `postgres`, `redis`, `keycloak`, `storage` and `mailpit` services and creates the buckets (the API fetches Keycloak's signing keys from `http://localhost:8080` and stores files at `http://localhost:9000`; Keycloak's first start takes about a minute);
- runs `pnpm db:migrate` and `pnpm db:seed`, which are both idempotent;
- stops with a clear message if Docker is not running, or if the `api`/`web` containers already
  hold ports 4000/3000. Free them with `docker compose stop api web`.
  The API validates every variable at startup and exits with the list of invalid names (never their
  values). The variables are documented in `apps/api/.env.example`, and the web app's in
  `apps/web/.env.example` (checked on the first request; an invalid one is named in the error).

Exports, KPIs and reminders need the worker. Once `pnpm dev` has compiled the API, start it in a
second terminal; it restarts whenever the API's watcher recompiles:

```sh
pnpm dev:worker   # node --watch dist/worker.js, with apps/api/.env; mail goes to Mailpit
```

## Database: migrations, seed and tenant isolation

The schema is defined by TypeORM migrations in `apps/api/src/db/migrations/`; the entities in
`apps/api/src/db/entities/` only map it (the schema is never synchronized from them).

```sh
pnpm db:migrate   # apply pending migrations (one transaction for the whole run)
pnpm db:seed      # insert the demo tenants that do not exist yet
```

Both build the API first and read `DATABASE_OWNER_URL` from `apps/api/.env`. The two URLs
there connect as different roles on purpose:

| Variable             | Role                | Used by                                    |
| -------------------- | ------------------- | ------------------------------------------ |
| `DATABASE_URL`       | `safetyboard_app`   | the API at runtime                         |
| `DATABASE_OWNER_URL` | `safetyboard_owner` | `db:migrate`, `db:seed` and `db-init` only |

Re-running the seed changes nothing: a tenant that exists is left untouched. To start over,
run `docker compose down -v`.

**How isolation works** ([ADR-0004](adr/0004-tenant-isolation-postgres-rls.md)):

- Every table has row-level security enabled **and forced**, with a policy comparing
  `tenant_id` to the transaction-local setting `app.tenant_id`. Without the setting, every table
  looks empty and inserts fail. The owner is subject to the policies too.
- The API wraps each authenticated request in one transaction that first runs
  `SELECT set_config('app.tenant_id', $1, true)`. The tenant comes from the verified token's
  `tenant_id` claim, never from client input.
- Code gets repositories from the request-scoped `TenantContext`, which is bound to that
  transaction. Background jobs use `TenantTransactions.run(tenantId, work)`.
- References between tables are composite foreign keys that include `tenant_id`, so a row
  cannot point at another tenant's row.

To look at the data as the runtime role sees it:

```sh
docker compose exec -e PGPASSWORD=demo-only-app postgres \
  psql -h 127.0.0.1 -U safetyboard_app -d safetyboard -c \
  "select set_config('app.tenant_id', '8c670997-b241-4217-b1b9-0f25fffe5ec1', true); select reference, title from incidents"
```

Without the `set_config` call the same query returns no rows. As the `postgres` superuser
(`docker compose exec postgres psql -U postgres -d safetyboard`), which bypasses row-level
security, you see every tenant's rows.

## API conventions

- **Versioning.** Every route lives under `/api/v1`.
- **Errors.** Every error is `application/problem+json` (RFC 9457). The types are listed in [api/problems.md](api/problems.md).
- **Request ids.** Every response carries `X-Request-Id`, and the same id appears in the problem body, the log line and any audit entry. The API keeps a caller-supplied id if it is safe (1–128 characters from `A-Z a-z 0-9 . _ -`); the BFF never passes on a browser's, and sends one it generated.
- **Logs.** Each request produces one JSON line: method, path without the query string, status, duration and request id. Headers, query strings, bodies and file names are never logged. Health probes are not logged.
  - Errors keep their type, code, message and stack, and their cause. Nothing else an error carries is logged: a failed query's parameters, a driver's detail, an SMTP envelope.
  - Every message and stack passes through `redactLogText` (`@safetyboard/shared`), which masks tokens, credentials in URLs, secret query parameters and email addresses. The web BFF's log lines do the same.
- **Authentication.** Every route declares `@Public()`, `@Authenticated()` or `@RequireCapability(...)`; the API refuses to start if one does not. Send `Authorization: Bearer <access token>`. Missing or invalid tokens get `401`, missing roles `403`, an unreachable Keycloak key set `503`. `GET /api/v1/me` shows how the API sees a token.
- **Rate limits.** Fixed-window limits (`RATE_LIMIT_*`):
  - per client IP for every request, including those rejected with `401`, one budget across all routes;
  - per user (`tenant_id` + `sub`) for authenticated ones, one budget across all routes;
  - on top of those, per user: CSV exports (5 a minute) and attachment uploads (20 a minute). The upload limit is checked before the file is read.

  The counters are shared through Redis, so every API instance enforces the same budget. If Redis is down, requests get `503` rather than going through unthrottled. A `429` carries `Retry-After`. Health probes are exempt.

- **Client IP and `TRUST_PROXY`.** The per-IP limit keys on `req.ip`. Behind the web BFF, every browser request reaches the API from the BFF's address. When proxies in front of the web app append the browser's address to `X-Forwarded-For`, set the web's `TRUSTED_PROXY_HOPS` to their number: the BFF then forwards the entry the outermost one recorded, and nothing a browser wrote. With the default 0 it forwards no address, since a browser that connects directly can write any. `TRUST_PROXY` on the API must name the BFF's address or subnet, and nothing else: any trusted hop can claim any client address. The compose API trusts its private network (`uniquelocal`). Locally every browser shares one per-IP budget (compose widens it), and the per-user limit tells users apart.
- **Security headers** ([ADR-0011](adr/0011-content-security-policy.md)).
  - **API:** every response, errors included, has `Content-Security-Policy: default-src 'none'`, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, cross-origin policies, and `Cache-Control: no-store`. `/api/docs` gets a policy that lets Swagger UI load its own assets.
  - **CORS:** off unless `CORS_ALLOWED_ORIGINS` lists exact origins. The web app needs no entry.
- **Compose budgets.** On one machine every browser, and every end-to-end worker, reaches the API from the same host address. So the compose API allows 3000 requests a minute per IP and 600 per user, instead of the defaults of 300 and 120. Set `RATE_LIMIT_IP_MAX_REQUESTS` or `RATE_LIMIT_USER_MAX_REQUESTS` before `docker compose up` to change them. Deployments start from the defaults.
- **Domain endpoints** ([ADR-0006](adr/0006-domain-api.md)). The full contract is at `/api/docs`.

  | Resource           | Endpoints                                                                                                              |
  | ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
  | Sites              | `GET/POST /sites`, `GET/PATCH/DELETE /sites/{id}` (writes: admins)                                                     |
  | Incidents          | `GET/POST /incidents`, `GET/PATCH /incidents/{id}`, `POST /incidents/{id}/transitions`, `GET /incidents/{id}/timeline` |
  | Corrective actions | `GET/POST /incidents/{id}/actions`, `GET /actions`, `GET/PATCH /actions/{id}`, `POST /actions/{id}/complete`           |
  | Members            | `GET /users` (no emails), `GET /me` (with the caller's `user_id`)                                                      |
  | Attachments        | `GET/POST /incidents/{id}/attachments` (multipart, field `file`), `GET /attachments/{id}/download`                     |
  | Exports            | `POST /exports/incidents` (managers and admins; 5 per minute per user), `GET /exports/{id}`                            |
  | KPIs               | `GET /kpis?from=&to=` (daily figures, twelve weeks by default)                                                         |
  | Live events        | `GET /events` (server-sent events)                                                                                     |
  - **Lists** are cursor-paginated: pass `next_cursor` back as `cursor`. They take `limit` (1–100), `sort=-field` from an allowlist, comma-separated enum filters (`status=reported,closed`) and `q`.
  - **Writes** send the `version` they read and get `409` when it is stale.
  - **`POST /incidents`** accepts an `Idempotency-Key`; a retry with the same body returns the original `201` with `Idempotent-Replayed: true`.
  - **Workflow:** an illegal move gets `409 invalid-transition` with `allowed_transitions`.
  - **Audit:** every change writes an audit entry in the same transaction.

- **Files** ([ADR-0007](adr/0007-attachments-and-exports.md)):
  - **Uploads:** PNG, JPEG or PDF up to 10 MiB, judged by content.
  - **Downloads and exports** come back as presigned URLs on `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`) that expire after `ATTACHMENT_URL_TTL_SECONDS` / `EXPORT_URL_TTL_SECONDS`. The API itself stores at `S3_ENDPOINT` (`http://storage:9000` in compose).
  - **Export files** are deleted by the bucket after a day.
- **Background jobs and live events**: see the next section.
- **Contract.** After changing a route or schema, run `pnpm openapi:generate` to refresh `packages/shared/openapi/openapi.json` and the typed client; a test and CI both fail on drift ([ADR-0003](adr/0003-openapi-3.0-from-zod.md)).

## Background jobs and live events

The worker ([ADR-0008](adr/0008-background-jobs-and-live-events.md)) runs four BullMQ queues on
the same Redis as the API:

| Queue               | What it does                                                                       | When (`*_CRON`, `JOBS_TIMEZONE`)  |
| ------------------- | ---------------------------------------------------------------------------------- | --------------------------------- |
| `kpi-aggregate`     | writes each tenant's `kpi_daily` row for the day                                   | 02:00, and once at worker startup |
| `overdue-reminders` | emails each owner their own overdue corrective actions (see Mailpit), once per day | 07:00                             |
| `export-csv`        | builds requested CSV exports, with progress                                        | on `POST /exports/incidents`      |
| `maintenance`       | deletes idempotency keys older than 24 hours                                       | 03:30                             |

- **Tenants.** Nightly jobs fan out to one job per tenant, each in its own tenant transaction, under row-level security like a request.
- **Failures.** A job is retried five times with exponential backoff (exports three), then copied to the `dead-letter` queue with its data and error. `docker compose exec redis redis-cli LRANGE bull:dead-letter:wait 0 -1` lists the dead letters' ids; `HGETALL bull:dead-letter:<id>` shows one.
- **Exports.** `POST /exports/incidents` answers `202` with an `id`. Poll `GET /exports/{id}` until `status` is `completed` (it then carries `url`, `rows` and `truncated`) or `failed`. Only the requester sees an export.
- **Live events.** `GET /api/v1/events` (any role, `Authorization: Bearer ...`) streams `incident.created`, `incident.updated` and `action.updated` for the caller's tenant, after the change has committed. Each event has an `id`: reconnect with `Last-Event-ID` to get what you missed, or a `resync` event if it is no longer kept (refetch). The stream sends a heartbeat comment every 25 seconds, and ends with `reauthenticate` when the token expires.

  ```sh
  curl -N -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/v1/events
  ```

## Web security headers

Pages are served with a strict Content-Security-Policy that carries a fresh nonce for every response ([ADR-0011](adr/0011-content-security-policy.md)):

- **Scripts:** only those with the nonce run, and what they load (`'strict-dynamic'`). There is no `unsafe-inline` or `unsafe-eval`, except `unsafe-eval` under `next dev`. A new inline script must read the nonce from the `x-nonce` request header, as the theme script in the root layout does.
- **Rendering:** every page is rendered per request (the root layout exports `instant = false`), so there are no static shells.
- **Zod:** the web app imports `z` from `@/lib/zod`, never from `zod`. In browsers Zod then runs without `new Function`, which the policy forbids; ESLint enforces the import.
- **HTTPS only:** HSTS (two years, subdomains) and `upgrade-insecure-requests` are sent only when `APP_ORIGIN` is `https://`.
- **Every response:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, cross-origin isolation headers and a `Permissions-Policy` (`next.config.ts`). BFF routes and static assets get `default-src 'none'`.

Check a page's policy with `curl -sI http://localhost:3000/login`. In a browser, a violation shows in the console as "Refused to …" and fails the `security` E2E suite.

## End-to-end tests

The Playwright suites in `e2e/` run against the compose stack: real sign-in through Keycloak,
the BFF, the API, the worker and storage, nothing mocked.

```sh
docker compose up -d --build --wait
pnpm --filter @safetyboard/e2e exec playwright install chromium   # once
pnpm test:e2e                                                      # about two minutes
pnpm --filter @safetyboard/e2e exec playwright show-report         # after a failure
```

- **Suites:**
  - `auth`: sign-in per role, no token readable by scripts, return paths, sign-out;
  - `incident-lifecycle`: report to closure across four people, live updates, the admin reopening;
  - `tenant-isolation`: another organization, through the UI and the BFF;
  - `uploads` and `export`: the file rules and the CSV download;
  - `security`: the nonce CSP on every page with no violation, injected markup that cannot run, no framing, the headers on BFF routes, assets and the API, and the cookie flags;
  - `a11y`: axe on every main page, light and dark, desktop and phone.
- **Test data:** every test signs in in its own browser context and creates its own synthetic data, with unique titles. Runs add incidents to the local demo tenants; `docker compose down -v` resets them.
- **Failures:** traces, videos and screenshots are kept for failed tests in `e2e/test-results`; CI uploads them as artifacts (`e2e.yml`).

## README screenshots and the demo GIF

`e2e/media` captures them from a freshly seeded stack, so they show the demo data and nothing that tests added. A separate compose project keeps your local stack's data:

```sh
docker compose stop                                   # frees the ports; keeps your data
docker compose -p safetyboard-media up -d --wait      # fresh volumes, demo seed
cd e2e
npx playwright test --config media/playwright.config.ts   # docs/media/*.png + GIF frames
python media/make_gif.py                              # docs/media/demo.gif (needs Pillow)
python media/make_social_preview.py                   # docs/media/social-preview.png (GitHub settings)
cd ..
docker compose -p safetyboard-media down -v
docker compose start
```

## Troubleshooting

- **Docker isn't running.** `failed to connect to the docker API`: start Docker Desktop and wait until the engine is running.
- **Port already in use.** `ports are not available` / `bind: ... forbidden`: another process holds the port. On Windows, find it with `Get-NetTCPConnection -LocalPort <port>`, then set a different `*_HOST_PORT` in `.env`.
  - If you change `WEB_HOST_PORT`, also update the redirect URIs in the realm export.
  - Changing `KEYCLOAK_HOST_PORT` changes the token issuer.
- **Shell scripts fail with `\r` errors.** The repository forces LF line endings (`.gitattributes`). Re-clone, or run `git add --renormalize .`, if an editor converted them.
- **Realm changes don't appear.** Run `docker compose down -v`, because the realm is imported only on first start.
- **`db:migrate failed: ... DATABASE_OWNER_URL`.** `apps/api/.env` predates the database settings. Run `pnpm dev` once, which adds the missing variables, or copy them from `apps/api/.env.example`.
- **The API is not ready and `checks.postgres` is `down`.** PostgreSQL is not reachable with `DATABASE_URL`. Start it with `docker compose up -d --wait postgres`.
- **The API exits with `AUTH_ISSUER: Must be an http:// or https:// URL`.** `apps/api/.env` predates authentication. Run `pnpm dev` once, which adds the missing variables, or copy them from `apps/api/.env.example`.
- **Every request gets `401` with "The access token is not valid for this API."** The API log line `Rejected an invalid access token` names the reason. `issuer` usually means `KEYCLOAK_HOST_PORT` changed, which changes the issuer, without updating `AUTH_ISSUER`.
- **An export stays `queued`.** No worker is running. Start the `worker` container, or `pnpm dev:worker` next to `pnpm dev`.
- **The worker exits with `SMTP_URL: ...`.** `apps/api/.env` predates the worker. Run `pnpm dev` once, which adds the missing variables, or copy them from `apps/api/.env.example`.
- **Sign-in shows "Sign-in is temporarily unavailable".** The web app cannot reach Keycloak at `OIDC_ISSUER` (or `OIDC_INTERNAL_URL`). Start it with `docker compose up -d --wait keycloak`.
- **Sign-in loops back to the sign-in page, or the browser drops the cookies.** The session cookies are `Secure` with the `__Host-` prefix. Browsers accept them on `http://localhost`, but not on another plain-HTTP host name, such as a LAN IP. Use `http://localhost:3000`, or serve the app over HTTPS.
- **"Your sign-in took too long or was started in another tab".** Each sign-in attempt is valid for 10 minutes and only in the tab that started it last. Start again.
- **Requests get `503` "Authentication is temporarily unavailable."** The API cannot fetch Keycloak's keys from `AUTH_JWKS_URL`. Start Keycloak with `docker compose up -d --wait keycloak`.
