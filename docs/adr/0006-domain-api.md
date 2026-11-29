# ADR-0006: Domain API: workflow, concurrency, idempotency and pagination

- Status: accepted
- Date: 2026-11-29

## Context

M5 adds the domain endpoints: sites, incidents and corrective actions. The specification asks for:

- an incident state machine with illegal transitions answered by `409` and the allowed ones;
- references such as `INC-2026-0001`, unique per tenant;
- optimistic locking with a `version` column;
- idempotent creation of incidents with an `Idempotency-Key` header;
- cursor pagination, filtering, and sorting from an allowlist;
- an audit entry for every change, in the same transaction.

All of it runs inside the request's tenant transaction (ADR-0004) and behind the role matrix (ADR-0005).

## Decision

### Who acts

The token names the caller by `sub`; the domain refers to `users.id`. `CurrentActor` looks the row up once per request, within the tenant, so a user of another tenant is never found.

- **No profile:** a valid token without a row may read, but every write and every ownership rule answers `403`.
- **Roles:** they still come from the token, the source of truth.

### Workflow

The lifecycle lives in `packages/shared/src/workflow.ts`, so the web app offers the same buttons the API accepts.

- **Moves:** `reported → investigating → corrective_action → closed`, plus `closed → reopened → investigating`.
- **Who may move:**
  - reopening needs `incident:reopen` (admins);
  - every other move needs `incident:edit` on the incident, which for a reporter means their own incident while it is still `reported`;
  - closing needs every corrective action `done` or `cancelled`.
- **Answers:**
  - a move outside the workflow, or a close with open actions, is `409 invalid-transition` with `allowed_transitions`;
  - a move the caller's roles do not allow is `403`.
- **Detail:** `GET /incidents/{id}` returns `allowed_transitions` for the caller.

Further rules beyond the matrix:

- **Assigning:** only managers and admins assign incidents; a reporter editing their own report cannot.
- **Closed incidents are read-only**, along with their corrective actions, until an admin reopens them. Closing records `closed_at`, reopening clears it, and the database checks that the two agree.
- **Corrective action statuses:**
  - `open ⇄ in_progress`, and either → `cancelled` through `PATCH` (managers);
  - either → `done` through `POST /actions/{id}/complete` (managers, admins, or the reporter who owns it);
  - `done` and `cancelled` are final.

### References

A per-tenant, per-year counter table (`incident_reference_counters`) is incremented by one atomic upsert in the creating transaction.

- **Concurrency:** concurrent creates queue on the counter row until the holder commits, so a number is never handed out twice. A rolled-back create leaves a gap.
- **First number of a year:** it continues after the highest reference already stored, so the seed's references are never reused. The year is the transaction's UTC year.
- **Rejected alternative:** `max(reference) + 1` under an advisory lock. Every writer would have to take the lock, and each create would scan the year's incidents.

### Optimistic locking

Writes send the `version` they read. Every update runs `UPDATE ... SET version = version + 1 WHERE id = $1 AND version = $2`, so of two concurrent edits from the same version, one gets `409 conflict`.

- **Row locks:** transitions and new corrective actions also lock the incident row (`SELECT ... FOR UPDATE`). An action cannot appear while its incident is closing.
- **No-op writes:** an update that changes nothing writes nothing: no version bump, no audit entry.

### Idempotent create

`POST /incidents` accepts an optional `Idempotency-Key`, stored in `idempotency_keys` per tenant.

1. The key is claimed with `INSERT ... ON CONFLICT DO NOTHING`. A concurrent request with the same key blocks on that row until the first transaction ends.
2. The incident and its stored response commit together. If the create fails, both roll back and the key can be retried.
3. A later request with the same key gets the stored response (`201`, same body) and the `Idempotent-Replayed: true` header.

The hash covers the validated body (keys sorted) and the caller's `users.id`. So the same key with another body, or sent by another user of the tenant, is `422` and never returns someone else's response.

### Pagination, filtering and sorting

- **Keyset pagination:** lists order by an allowlisted field, then by `id` as a tiebreaker, and continue strictly after an opaque cursor. Pages stay consistent while rows are added, unlike offsets.
- **The cursor** is base64url JSON naming its sort order; a cursor used with another sort is `400`. It carries the sort value in PostgreSQL's own text form, because a JavaScript `Date` would drop microseconds and skip rows created within the same millisecond.
- **Allowlists:**
  - incidents: `created_at` (default, newest first), `occurred_at`, `updated_at`, `severity` (by rank);
  - actions: `due_date` (default), `created_at`;
  - sites: `name` (default), `created_at`.
- **Filters:** comma-separated enums (`status=reported,closed`), ids, date ranges and `q`, a case-insensitive search whose `%` and `_` are literal. `limit` is 1–100 (25 by default).

### Audit trail

Every create, update, transition, completion and delete writes an `audit_log` row through `AuditTrail`, in the same transaction.

- **Each row** records the actor's `users.id`, the request id and a diff under the API's field names:
  - `{ "field": { "from": …, "to": … } }` for changes;
  - `{ "created": … }` or `{ "deleted": … }` for snapshots.
- **A failed request leaves no entry.** The table is append-only for every role (ADR-0004).
- **Reading it:** `GET /incidents/{id}/timeline` returns an incident's entries and those of its corrective actions, oldest first, with the actors' names.

### Errors

- **`404`:** an id of another tenant gets the same answer as one that does not exist.
- **`422`:** a write that references such an id (`site_id`, `assigned_to`, `owner_id`), with a pointer to the field.
- **`409`:** unique and foreign-key violations: a duplicate site name (case-insensitive), or deleting a site that has incidents.

## Consequences

- **Idempotency keys are kept forever for now.** Purging keys older than a day belongs to the background jobs (M7); `idempotency_keys_tenant_created_idx` is there for it.
- **Every service that uses the tenant transaction is request-scoped** (ADR-0004), and so are the controllers that depend on them.
- **Coverage ownership:** the domain controllers and services only make sense against PostgreSQL, so `test/domain/*.int-spec.ts` owns their coverage, with 90% thresholds. Their pure parts (workflow, cursors, hashing, diffs, schemas) are unit-tested.
- **`/users` returns the tenant's members whole** (up to 500), without emails. Managing users and sites in Keycloak and in the database together is left to the admin pages (M9).

## Verification

- **`packages/shared/src/workflow.test.ts`**: every role × from × to × ownership × open-actions combination (400 cases) against a lifecycle written out from the specification, plus the action status moves.
- **`test/domain/incidents.int-spec.ts`**:
  - paging without gaps or repeats, filters, search with literal wildcards, severity sort, rejected cursors;
  - references after the seed, and 8 concurrent creates numbered consecutively;
  - idempotent replay, 5 concurrent requests with one key, reuse with a different body or caller, retry after a failed create, keys per tenant;
  - stale and concurrent edits, reporter limits, assignment rules;
  - the full lifecycle with close gating and admin-only reopening;
  - the timeline, and no audit entry for a failed request.
- **`test/domain/actions.int-spec.ts`**: who may add and complete actions, status moves, frozen actions of closed incidents, my and overdue actions, paging.
- **`test/domain/sites-and-users.int-spec.ts`**: site writes for admins only, case-insensitive duplicates, sites still in use, the member list, `/me`, and a token without a profile.
- **`test/domain/api-isolation.int-spec.ts`**: an Alder admin against Birch's rows:
  - every endpoint answers 404;
  - lists hold only Alder rows;
  - filters with Birch ids find nothing;
  - writes referencing Birch rows fail;
  - a snapshot of every Birch row and audit entry is unchanged afterwards.
- **`test/openapi.spec.ts`**: every route's required capability, against a table written out from the matrix.
