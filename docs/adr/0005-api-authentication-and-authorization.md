# ADR-0005: API authentication and authorization

- Status: accepted
- Date: 2026-11-29

## Context

The API receives Keycloak access tokens from one caller: the web BFF, which keeps them server-side (M8). Each request must be tied to exactly one tenant before any query runs (ADR-0004), and the role matrix of the specification decides what each role may do. Some cells of that matrix depend on the resource: a reporter may edit _their own_ incident _until investigation starts_, and complete an action only _as its owner_.

The specification also asks for rate limits per IP and per user, with deny-by-default authorization.

## Decision

### Token verification

- **Library:** `jose` 6 (`jwtVerify` with `createRemoteJWKSet`). It verifies against a cached JWKS and implements the claim checks, so the API adds no cryptography of its own.
- **Checks:**
  - an RS256 signature against the realm's key set; the algorithm is pinned, so `none` and HMAC algorithm-confusion tokens fail before any key is looked up;
  - `iss` equal to `AUTH_ISSUER`;
  - `aud` including `AUTH_AUDIENCE` (`safetyboard-api`, added by an audience mapper on the web client);
  - `exp`, which is required;
  - `nbf`, when present;
  - a clock tolerance of 5 seconds (`AUTH_CLOCK_TOLERANCE_SECONDS`).
- **Claims:**
  - `typ` must be `Bearer`, which rules out Keycloak ID and refresh tokens;
  - `sub` must be a non-empty string;
  - `tenant_id` must be a UUID, or the token is rejected;
  - `roles` is filtered to the four application roles.
- **Key set:**
  - fetched from `AUTH_JWKS_URL`, which in compose is the back-channel `http://keycloak:8080/...`, while the issuer stays `http://localhost:8080/...`;
  - cached for 10 minutes;
  - an unknown `kid` triggers a refetch at most every 30 seconds, which handles Keycloak key rotation;
  - fetch timeout 5 seconds.
- **Unavailable key set:** if the set cannot be fetched (or a stale cache cannot be refreshed), the request gets `503`, not `401`. The caller's token may be fine, and a `401` would make the BFF discard a valid session.

### Guard order: authenticate, rate limit, authorize

Three global guards, registered in this order in `AppModule`:

1. **`AuthenticationGuard`** verifies the bearer token of every non-public route. On success it records the principal and calls `setRequestTenant` with the token's `tenant_id`, the only place the tenant is ever set. It never rejects: it records why there is no principal.
2. **`RequestThrottlerGuard`** applies two named limits from `@nestjs/throttler`, each one budget across all routes:
   - `ip`, for every request, by `req.ip`;
   - `user`, for authenticated requests, keyed on `tenant_id:sub`.
3. **`AuthorizationGuard`** answers `401` (with an RFC 6750 `WWW-Authenticate` challenge), `503`, or `403`, or lets the request through.

Rejecting in the first guard would have been simpler, but requests with missing or forged tokens would then never reach the rate limiter. Deferring the rejection makes "per IP for everyone" true, and the user limit can still use the verified identity.

### Deny by default

Every route declares exactly one access policy, on the method or its controller:

- `@Public()`: no authentication;
- `@Authenticated()`: any valid token;
- `@RequireCapability(capability)`: a role that grants the capability.

A route without one makes the application **refuse to start** (`RouteAccessAudit`). If one slipped through, it would get `403`. Swagger UI and the OpenAPI document are served outside Nest's router, so they are public without a decorator.

### The role matrix as data

`packages/shared/src/authorization.ts` holds the matrix as a table, so the web app can use the same rules to show only allowed actions:

- one capability per row of the specification (`read`, `incident:create`, `incident:edit`, `action:manage`, `action:complete`, `incident:reopen`, `user:manage`, `site:manage`, `export:csv`);
- each cell is `true`, `false`, or a named condition.

Route guards admit a role whose cell is not `false`. Conditional cells are then decided by resource rules that services call once the resource is loaded:

- `canEditIncident`: the reporter reported the incident, and its status is still `reported`;
- `canCompleteAction`: the reporter owns the action.

## Interpretations of the specification

- **"Edit/transition incident: own incidents (until investigating)"** means while the status is `reported`. Once an incident is `investigating` or later, only managers and admins may change it.
- **"Complete own action: ✔ (if owner)"** qualifies only the reporter. Admins and managers may complete any action of their tenant; viewers may complete none, even one assigned to them.
- **"Reopen incident, manage users/sites"** is three capabilities with the same roles (admin only), so each can change separately later.
- Ownership compares `users.id`. M5 resolves it from the token's `sub` (`users.keycloak_sub`); until then the test probe uses `sub` directly.

## Consequences

- **Revocation is bounded by the access token lifetime (5 minutes).** Tokens are verified offline, so a session ended in Keycloak stays usable until `exp`. Introspection on every request would close that gap at the cost of a Keycloak round trip per request.
- **Behind the BFF, the per-IP limit is only useful with `TRUST_PROXY`.** Every browser request reaches the API from the BFF's address. M8 must forward the browser's address in `X-Forwarded-For`, and `TRUST_PROXY` must name the BFF's address and nothing else. Until then, the per-user limit is what separates users.
- **Every authenticated request opens a tenant transaction**, including `GET /api/v1/me`, which reads no table. The cost is one `BEGIN`, one `set_config` and one `COMMIT`.
- **The library default per-route throttle key was replaced** by one budget per tracker across routes. Stricter limits for export and auth-adjacent routes will need their own named throttlers with route-specific keys (M6, M11).

## Verification

- Unit tests (`test/auth/`, `src/auth/`), with keys generated locally for each run, check:
  - valid, expired, not-yet-valid, wrong-audience, wrong-issuer, bad-signature, edited and missing-tenant tokens;
  - `none`, HMAC and non-RS256 algorithms;
  - ID-token `typ`, malformed tokens;
  - key rotation after the cooldown, and an unreachable, broken or stale key set.
- `test/auth/role-matrix.spec.ts` sends HTTP requests for every cell of the matrix:
  - the unconditional cells for each role;
  - `incident:edit` for each role × owner × status;
  - `action:complete` for each role × owner;
  - callers without an application role;
  - role unions.
- `packages/shared/src/authorization.test.ts` checks each cell against a copy of the matrix written out from the specification. Flipping one cell made both suites fail (checked once, not committed).
- `test/auth/keycloak.int-spec.ts` runs the compose Keycloak image with the realm export in Testcontainers. It:
  - signs every demo user in with Authorization Code + PKCE;
  - checks each user's `sub`, tenant and roles;
  - rejects ID tokens, refresh tokens, master-realm tokens and edited tokens.
- `pnpm stack:verify` signs every demo user in against the running stack, calls `GET /api/v1/me`, and checks the same rejections.
