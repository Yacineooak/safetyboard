# ADR-0008: Background jobs and live events

- Status: accepted
- Date: 2026-11-29

## Context

The specification asks for:

- BullMQ queues for a nightly KPI aggregation into `kpi_daily`, overdue-action reminders sent by email (Mailpit locally), and CSV exports built in the background with progress, stored in S3 and handed out as presigned URLs;
- retries with backoff, a dead-letter queue, tenant-aware processing and a graceful shutdown, in a worker that runs as its own entrypoint and container;
- `GET /api/v1/events`, a server-sent event stream of the caller's tenant's `incident.created`, `incident.updated` and `action.updated`, fed through Redis pub/sub and resumable with `Last-Event-ID`;
- the idempotency-key purge that ADR-0006 promised.

Nothing in a job or an event may cross tenants. Row-level security is forced on every tenant table, so even a nightly job has no way to read "all tenants' rows" by accident.

## Decision

### One image, two entrypoints

- `node dist/worker.js` starts a Nest application context, without HTTP, from the API image. The compose `worker` service runs it next to `api`.
- It validates the API's configuration plus the worker's own (`parseWorkerEnv`): `SMTP_URL`, `MAIL_FROM`, the three cron patterns, `JOBS_TIMEZONE`, `WORKER_CONCURRENCY` and `WORKER_HEALTH_PORT`.
- Health: a `/health` endpoint on 127.0.0.1 inside the container, for Docker's healthcheck. It answers 200 while every queue worker runs and Redis answers; it is never published.
- Shutdown: on SIGTERM each BullMQ worker stops taking jobs and waits for its running ones (`stop_grace_period: 30s` in compose); then the connections close.
- The API only produces jobs, on its own connection that fails fast (one retry, 2-second timeouts), so a request never waits on Redis indefinitely. Workers use the blocking connection BullMQ requires (`maxRetriesPerRequest: null`).

### Queues

| Queue               | Jobs                                                                       | Schedule (default, UTC)  |
| ------------------- | -------------------------------------------------------------------------- | ------------------------ |
| `kpi-aggregate`     | fan-out → one job per tenant and day, upserting `kpi_daily`                | `KPI_CRON` 02:00         |
| `overdue-reminders` | fan-out → one job per tenant → one email job per owner and day             | `REMINDERS_CRON` 07:00   |
| `export-csv`        | one job per requested export                                               | on request               |
| `maintenance`       | fan-out → one job per tenant, purging idempotency keys older than 24 hours | `MAINTENANCE_CRON` 03:30 |
| `dead-letter`       | the record of jobs that failed for good; never processed                   | —                        |

- **Schedules:** `upsertJobScheduler` with fixed ids (`<queue>-nightly`), so restarts and several workers update one schedule instead of adding more. The worker also runs a KPI fan-out at startup, so a fresh stack has today's figures before its first night.
- **Idempotent fan-out:** job ids name the tenant and day (`kpi.<tenant>.<day>`, `reminder.<tenant>.<owner>.<day>`), and BullMQ ignores an id it already holds. A retried fan-out, or a second worker, never sends a reminder twice. Ids use dots: BullMQ reserves `:`.
- **Retries:** five attempts with exponential backoff from 2 seconds (exports: three). Payloads are Zod-validated; one that fails its schema throws `UnrecoverableError` and is not retried.
- **Dead letters:** when a job fails for the last time, the worker adds its queue, name, id, data, reason and attempt count to `dead-letter`, and logs it at error level. BullMQ keeps failed jobs too, but trims them after a week; the dead-letter queue is the record an operator inspects and replays from.
- **Retention:** completed jobs are kept for a day (at most 1,000), failed ones for a week.

### Tenant-aware processing

- Every job that reads or writes tenant data carries its tenant id and runs inside `TenantTransactions.run(tenantId, ...)`: the same `SET LOCAL app.tenant_id` and row-level security as a request. The tenant comes from the job's payload, which only the API (from a verified token) or the worker's own fan-out writes.
- **Listing tenants:** a fan-out needs every tenant id, which `safetyboard_app` cannot read under forced RLS. Migration `1795824000004` adds `tenant_directory()`, a `SECURITY DEFINER` function owned by `safetyboard_owner` that returns tenant ids and nothing else. It opens a narrow owner-only `SELECT` policy on `tenants` through a transaction-local setting, which it switches off before returning. Only `safetyboard_app` may execute it, its `search_path` is pinned, and the app role setting the flag itself gains nothing (the policy names `safetyboard_owner`). No role gained `BYPASSRLS`.
- **Email:** a reminder is composed inside the tenant transaction and sent after it, so SMTP never holds a database connection. It lists the owner's own overdue actions only.

### KPIs

- `kpi_daily` holds one row per tenant and day: open incidents, overdue corrective actions (open or in progress, due before the day), mean hours from report to close over the trailing 30 days, and counts per severity. A re-run of the same day replaces the row.
- `GET /api/v1/kpis?from&to` (`read`) returns the caller's tenant's days, twelve weeks by default and at most a year.

### Asynchronous exports

- `POST /exports/incidents` now answers `202` with `{ id, status: "queued", progress: 0 }`. It audits `export.requested` and enqueues the job inside the request: if Redis refuses it, the request fails with `503` and the audit entry rolls back, rather than answering `202` for an export that will never run.
- `GET /exports/{id}` reports `queued`, `running` (with `progress`), `failed` or `completed`. Once completed it adds the row count, `truncated`, the file name and a freshly presigned URL on every read. An export is visible only to the user who requested it, in their tenant; anyone else gets `404`, as for a missing one.
- The worker builds the same CSV as M6 (ADR-0007), reports progress, stores it and audits `export.created`. The synchronous `422` above 10,000 rows is gone: the file stops at 10,000 rows and says so with `truncated: true`.
- The `export` throttler applies to `POST` only, as before; polling counts against the user budget.

### Live events

- **After commit:** services announce changes through `DomainEvents`, which registers an `afterCommit` callback on the request's tenant transaction. A rolled-back change, or one whose commit fails, is never announced. A failing publish is logged and never fails the request that already committed.
- **Payload:** ids and a little display state (`incident_id`, `reference`, `status`, `severity`, `version`; `action_id`, `incident_id`, `status`, `version`). Clients fetch the full resource through the API, where access is checked again.
- **Redis:** one Lua script appends the event to the tenant's capped stream (`XADD MAXLEN ~ 1000`) and publishes it, with its stream id, on the tenant's channel. Both happen atomically, so the stream id is the SSE `id`.
- **Fan-out:** each API process holds one `PSUBSCRIBE safetyboard:events:*` connection and filters by tenant in memory. A subscriber only ever receives events whose channel names the tenant of its verified token. If the subscription cannot be opened, the stream ends (the client retries after the `retry:` hint) and the next client tries again; once open, ioredis reconnects and resubscribes by itself. Messages and stream entries this code did not write are dropped.
- **Reconnects:** with `Last-Event-ID`, the server replays the stream after that id (`XRANGE`), buffering live events meanwhile and dropping any at or before the last id sent: no gap, no duplicate. If events after it were already trimmed, it first sends `resync` (refetch). A malformed id is ignored.
- **The connection:** `@OutsideTenantTransaction()`, so an open stream holds no database connection. A `retry:` hint, a comment heartbeat every 25 seconds, and a `: ready` comment once subscribed. The stream ends with a `reauthenticate` event when the access token expires (`Principal.expiresAt`); the client reconnects with a fresh token.

## Consequences

- **At-least-once:** BullMQ may run a job again after a crash. KPI upserts and the purge are idempotent; an email could be sent twice if the worker dies between sending and completing the job.
- **Dead letters accumulate** until an operator removes them; there is no replay tooling yet.
- **Events are best effort:** they are published after commit, so a process that dies in between loses that event. Clients treat events as hints to refetch, never as the source of truth.
- **Retention:** a client away for more than 1,000 events of its tenant gets `resync`.
- **The browser cannot send headers with `EventSource`.** The web BFF (M8) proxies the stream with the session's token.
- **One subscription per API process** is enough at this scale. Sharding by tenant (`SSUBSCRIBE`) is the path if it ever is not.

## Alternatives considered

- **pg-boss or another PostgreSQL-backed queue:** enqueueing could share the request's transaction, which BullMQ cannot. But every job's bookkeeping would then run under row-level security, or as a role that bypasses it. Polling and locking load would land on the database the API depends on, and Redis is needed anyway for rate limits and live events.
- **A managed queue (SQS, Cloud Tasks):** no queue to operate, but the stack would no longer run from `docker compose up` offline, and schedules, dead letters and progress would each need their own service.
- **A workflow engine (Temporal):** durable, multi-step workflows. The jobs here are single steps (aggregate, remind, export), so it would mean a large service for little.
- **Timers inside the API process:** no retries, no dead letters, no way to run them apart from the request load, and every API instance would fire them.

## Verification

- **Unit tests:** job payload schemas, job options and ids, worker configuration, the KPI range, SSE formatting and stream-id ordering, and the after-commit hooks (order, rollback, failing commit, failing callback).
- **`test/jobs/retries.int-spec.ts`** (Redis): a flaky job retried with backoff until it succeeds; a job dead-lettered with its data and reason after its last attempt; an invalid payload dead-lettered at once; the running job finishing before shutdown completes.
- **`test/jobs/jobs.int-spec.ts`** (PostgreSQL, Redis, RustFS, Mailpit): health and schedules; KPIs per tenant from its own rows, re-runs and `GET /kpis`; reminders delivered through Mailpit to each owner, once per day; exports built by the worker with the tenant's rows only, filters, formulas neutralized, requester-only access, roles, URL expiry and the rate limit; the idempotency-key purge in every tenant.
- **`test/events/events.int-spec.ts`**: events delivered to their tenant only and only after commit, nothing for a failed request, replay after `Last-Event-ID` without gaps or repeats (including an event published while a replay runs), `resync`, malformed ids and foreign messages, `reauthenticate` at token expiry, and a subscription that recovers once Redis is reachable.
- **`test/database/schema.int-spec.ts`**: `tenant_directory()` is a pinned `SECURITY DEFINER` function only the app role executes, and its policy is open only while it runs.
- **`pnpm stack:verify`**: the worker is healthy, the schedules exist, today's KPIs exist for every tenant, the event stream opens, and an export completes in the worker and downloads from the host.
