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

## Services

| Service         | URL (host)                                                   | Notes                                                |
| --------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| Web             | http://localhost:3000                                        | Next.js standalone server                            |
| API             | http://localhost:4000/api/v1/health/ready                    | NestJS; readiness checks Redis                       |
| API docs        | http://localhost:4000/api/docs                               | Swagger UI; raw document at `/api/docs/openapi.json` |
| Keycloak        | http://localhost:8080/admin                                  | Admin console: `admin` / `demo-only-keycloak-admin`  |
| Account console | http://localhost:8080/realms/safetyboard/account             | Sign in as any demo user                             |
| RustFS (S3)     | http://localhost:9000 (API), http://localhost:9001 (console) | `demo-only-s3-access` / `demo-only-s3-secret`        |
| Mailpit         | http://localhost:8025                                        | Catches all outgoing mail; SMTP stays internal       |
| PostgreSQL      | `127.0.0.1:5433`                                             | 5433 so it does not clash with a native PostgreSQL   |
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
- **Hostnames.** Browsers reach Keycloak at `localhost:8080`, containers at `keycloak:8080`. `KC_HOSTNAME` pins the issuer to the browser URL, and `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` keeps token and JWKS endpoints on the internal host for server-to-server calls.
- **Database roles.** PostgreSQL has two application roles, created by `docker/postgres/init/`. Migrations add tables, grants and Row-Level Security policies from M3 on.
  - `safetyboard_owner` owns the schema and runs migrations.
  - `safetyboard_app` is the runtime role: no ownership, no `BYPASSRLS`.
  - Neither is a superuser.
- **Object storage.** It is S3-compatible ([ADR-0002](adr/0002-object-storage-rustfs.md)). `storage-init` creates the private buckets `safetyboard-attachments` and `safetyboard-exports`, and exports expire after one day.

## What `pnpm stack:verify` checks

`pnpm stack:verify` (`scripts/verify-stack.mjs`) exits non-zero if any check fails. It checks:

- every container is healthy, and `storage-init` exited 0;
- all demo users exist and both tenants have a user for every role;
- the `tenant_id` attribute is admin-only;
- every user can use the account console;
- the web client's flow, PKCE and redirect settings;
- the client secret placeholder was resolved;
- the password grant is refused;
- the `iss`, `aud`, `tenant_id` and `roles` claims in an access token generated for each demo user;
- OIDC discovery from inside the compose network;
- PostgreSQL role attributes, and that the app role cannot create objects;
- that buckets exist, anonymous listing is refused, and the exports lifecycle rule is set;
- Mailpit and web endpoints;
- API liveness, and readiness with Redis up;
- that an API error is an RFC 9457 problem document echoing the caller's `X-Request-Id`;
- that the API serves its OpenAPI 3.0 document.

## Running the API outside Docker

To iterate on the API with hot reload while the rest of the stack runs in Docker:

```sh
pnpm dev    # api http://localhost:4000 (pretty logs) + web http://localhost:3000
```

`pnpm dev` first runs `scripts/dev-setup.mjs`. That script:

- creates `apps/api/.env` from `apps/api/.env.example` (demo-only values) if it is missing;
- starts the compose `redis` service;
- stops with a clear message if Docker is not running, or if the `api`/`web` containers already
  hold ports 4000/3000. Free them with `docker compose stop api web`.
  The API validates every variable at startup and exits with the list of invalid names (never their
  values). The variables are documented in `apps/api/.env.example`.

## API conventions

- **Versioning.** Every route lives under `/api/v1`.
- **Errors.** Every error is `application/problem+json` (RFC 9457). The types are listed in [api/problems.md](api/problems.md).
- **Request ids.** Every response carries `X-Request-Id`, and the same id appears in the problem body and in the log line. The API keeps a caller-supplied id if it is safe (1–128 characters from `A-Z a-z 0-9 . _ -`).
- **Logs.** Each request produces one JSON line: method, path without the query string, status, duration and request id. Headers, query strings and bodies are never logged. Health probes are not logged.
- **Rate limits.** Requests are limited per client IP (`RATE_LIMIT_*`). The counters are shared through Redis, so every API instance enforces the same budget. If Redis is down, requests get `503` rather than going through unthrottled. Health probes are exempt.
- **Contract.** After changing a route or schema, run `pnpm openapi:generate` to refresh `packages/shared/openapi/openapi.json` and the typed client; a test and CI both fail on drift ([ADR-0003](adr/0003-openapi-3.0-from-zod.md)).

## Troubleshooting

- **Docker isn't running.** `failed to connect to the docker API`: start Docker Desktop and wait until the engine is running.
- **Port already in use.** `ports are not available` / `bind: ... forbidden`: another process holds the port. On Windows, find it with `Get-NetTCPConnection -LocalPort <port>`, then set a different `*_HOST_PORT` in `.env`.
  - If you change `WEB_HOST_PORT`, also update the redirect URIs in the realm export.
  - Changing `KEYCLOAK_HOST_PORT` changes the token issuer.
- **Shell scripts fail with `\r` errors.** The repository forces LF line endings (`.gitattributes`). Re-clone, or run `git add --renormalize .`, if an editor converted them.
- **Realm changes don't appear.** Run `docker compose down -v`, because the realm is imported only on first start.
