# ADR-0009: Web BFF, sealed session cookies and CSRF

- Status: accepted
- Date: 2026-11-29

## Context

The web app must sign users in with Keycloak (Authorization Code + PKCE, `state`, `nonce`), and no token may ever be reachable from browser JavaScript: not in `localStorage` or `sessionStorage`, not in a readable cookie, not in the page.

The specification asks for:

- an encrypted, httpOnly, Secure, `SameSite=Lax` session cookie from a maintained sealed-cookie library;
- server-side refresh;
- RP-initiated logout;
- CSRF protection with `Origin`/`Sec-Fetch-Site` checks plus a double-submit token on state-changing BFF routes;
- Server Components that call the API with the session's token, and Client Components that call only BFF route handlers.

Two facts shaped the design, both measured against the compose Keycloak:

- **Token size.** Access, refresh and ID tokens together are about 3.5 KB (1467 + 804 + 1251 characters). Sealed, that exceeds one cookie's 4 KB.
- **Refresh rotation.** The realm rotates refresh tokens and accepts each once (`revokeRefreshToken`, no reuse). Access tokens live 5 minutes.

## Decision

### Libraries

- **iron-session 9.1** seals the session (AES-256-CBC + HMAC-SHA-256, `@hapi/iron` format). It is the library the Next.js authentication guides use, and it supports Next 16's Cache Components and `proxy.ts`.
- **openid-client 6.9** (certified OpenID Connect relying party) handles discovery, the code grant (it checks `state`, the `iss` response parameter, PKCE, and the ID token's signature, issuer, audience, expiry and `nonce`), refresh, and the end-session URL.

### Sign-in

| Step | Route                    | What happens                                                                                                                                                                                                                            |
| ---- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `GET /api/auth/login`    | A fresh PKCE verifier, `state` and `nonce` are sealed into `__Host-sb-login` (httpOnly, `Lax`, 10 minutes). Redirect to Keycloak with `code_challenge_method=S256`. `?returnTo=` survives only as a path on this site (`safeReturnTo`). |
| 2    | Keycloak                 | The user signs in. The password is never typed into the app.                                                                                                                                                                            |
| 3    | `GET /api/auth/callback` | The sign-in cookie is spent. The code is redeemed server-side against the registered redirect URI (never the `Host` header). The tokens and a new CSRF token go into the session. Redirect to the return path.                          |

The session holds the three tokens, their expiries, the CSRF token and a narrow user (`sub`, tenant, roles, name, email) from the verified ID token. It is validated with Zod on every read, so a cookie from an older shape reads as signed out.

### Cookies

| Cookie                                     | Readable by scripts | SameSite | Holds                                     |
| ------------------------------------------ | ------------------- | -------- | ----------------------------------------- |
| `__Host-sb-session.0`, `.1` (iron `chunk`) | no                  | Lax      | the sealed session                        |
| `__Host-sb-login`                          | no                  | Lax      | one sign-in attempt, for 10 minutes       |
| `__Host-sb-csrf`                           | yes                 | Strict   | the CSRF token's twin; authorizes nothing |

- **`__Host-` prefix:** the browser enforces `Secure`, `Path=/` and no `Domain`, so a sibling subdomain can neither set nor shadow these cookies. Browsers treat `http://localhost` as a secure context, so this holds in local development too.
- **Size:** the session takes two chunks of about 4.0 and 1.5 KB. The alternative, dropping the ID token, would make Keycloak ask for confirmation at sign-out (no `id_token_hint`). A server-side store would contradict the cookie-held design the specification asks for.

### Refresh

- **Where:** for pages, `proxy.ts` runs first. When the access token has less than a minute left, it refreshes it with openid-client and writes the new session through `nextProxyCookies`, so the same request already sees it. Server Components cannot set cookies, which is why the refresh lives there. BFF calls refresh in the route handler itself, after its origin, session and CSRF checks: the proxy never matches `/api/`, because Next.js buffers the body of every request a proxy sees, before the proxy and the handler run (ADR-0012).
- **One refresh per refresh token:** concurrent requests share one in-flight refresh, and requests that arrive within 30 seconds still carrying the old cookie get the same result (`singleFlight`, keyed by the token's hash). Five parallel requests with an expiring cookie all succeeded against the real Keycloak, with one refresh.
- **Failure:**
  - Keycloak refuses the refresh token (session ended, idle or maximum lifetime) → the cookies are deleted, pages go to sign in, and BFF calls answer 401.
  - Keycloak is unreachable → a still-valid token is kept; an expired one gives 503 for BFF calls and the sign-in page for page visits.
- **Session reads** in Server Components happen at request time (`connection()`), never prerendered or cached. Unsealing checks the clock, and the result holds the tokens: `use cache: private` would keep it in the browser.

### API calls

- **Server Components** call the API directly (`serverApi()`, the typed client from `@safetyboard/shared`) with the session's access token. Only `SessionUser` (no token) leaves the data access layer.
- **Client Components** call the BFF at `/api/v1/*` on the app's origin: the same paths as the API's OpenAPI document, so the same generated client types both sides (`bffClient()`).
  - The route handler swaps the session cookie for the bearer token and streams the response back (server-sent events and downloads included).
  - Request headers are allowlisted: cookies and any `Authorization` header from the page never reach the API. Response headers are allowlisted too.
  - Dot segments are refused, and encoded slashes stay inside their segment.

### CSRF

1. **Fetch metadata first:** a state change must carry `Sec-Fetch-Site: same-origin`. Without it (an older browser), `Origin` must equal `APP_ORIGIN`. With neither, the request is refused. Reads embedded by another site (`cross-site`, `same-site`) are refused too.
2. **Signed double submit:** the CSRF token lives in the sealed session and in the readable `__Host-sb-csrf` cookie. Scripts send it in `x-csrf-token`, and the sign-out form in a hidden `csrf_token` field. The server compares it with the session's copy in constant time. A cookie planted by another origin cannot match the sealed value.
3. **`SameSite=Lax`** keeps the session cookie off other sites' POSTs and subrequests.

### Sign-out

`POST /api/auth/logout` (same-origin, CSRF token required; never a GET a link or image could trigger):

- it deletes the cookies;
- it redirects to Keycloak's end-session endpoint with `id_token_hint`, `client_id` and `post_logout_redirect_uri`;
- Keycloak ends the SSO session (which invalidates the refresh token) and returns to the app without a confirmation page.

### Configuration

- **Variables:** `APP_ORIGIN`, `API_INTERNAL_URL`, `OIDC_ISSUER`, `OIDC_INTERNAL_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_SECRET` (32+ characters) and `SESSION_MAX_AGE_SECONDS`.
- **Validation:** Zod at request time, never at import (`next build` has none of them).
- **Back channel:** as with the API's `AUTH_JWKS_URL`, the server's own requests to the issuer origin go to `OIDC_INTERNAL_URL` (`keycloak:8080` in compose), while tokens and the URLs browsers follow keep `localhost:8080`.

### Design tokens

- **Source:** CSS variables in `apps/web/src/app/tokens.css`, mapped into Tailwind's theme with the default palette removed, so only token colors exist.
- **Themes:** `light-dark()` declares each color once for both themes. `data-theme` on `<html>` can override the system preference.
- **Contrast:** a unit test reads the file and checks WCAG AA for every text pair and 3:1 for focus rings and input borders, in both themes.
- **Deviation from the layout in the specification:** the tokens live in the web app, not in `packages/shared`, until a second consumer exists.

## Consequences

- **Stateless sessions cannot be revoked one by one.** A copied cookie keeps working after sign-out until its access token expires (at most 5 minutes). Then the refresh fails, because Keycloak ended the session. A deny-list would need server state. The sealed cookie and its `__Host-`/httpOnly/`SameSite` flags are what keep it from being copied.
- **About 5.5 KB of cookies on every request** to the web origin, under common proxy limits (nginx 8 KB).
- **Refresh coordination is per process.** With several web instances, a request that lands on another instance inside the 30-second window would try the spent refresh token, and that user would be signed out. Sticky sessions, or a shared lock in Redis, would remove this. One instance is the deployment here.
- **Rotating `SESSION_SECRET`** signs everyone out. iron-session accepts numbered secrets for rotation without that, if it is ever needed.
- **The API sees every BFF request from the web container's address.** The API's per-IP limit can only tell browsers apart if the BFF passes their address on and the API trusts the BFF's hop (`TRUST_PROXY`). Next.js fills `X-Forwarded-For` from the connection only when a request has none, so a browser that connects directly can claim any address there, someone else's included, and spend that address's budget. The BFF therefore passes on only what a trusted proxy recorded: with `TRUSTED_PROXY_HOPS=N` proxies in front, each appending the address it saw, it forwards the Nth entry from the right; with 0, the default, it forwards nothing. The reference deployment sets 1 (the load balancer appends). The compose stack keeps 0: every browser there comes from the same host address anyway, so it widens both budgets instead (see local-development.md). The BFF also mints the `X-Request-Id` it sends, because the API records it in the audit trail.

## Verification

- **Unit tests (web):**
  - the session model: claims, expiry, refresh, and sealing (tampered, wrong secret, older shape);
  - login transactions (sealing, 10-minute expiry);
  - CSRF helpers (origin matrix, constant-time comparison);
  - return paths (open redirects, control characters, loops);
  - the back-channel rewrite and the single-flight refresh;
  - the BFF header and path rules;
  - environment validation (no secret echoed).
- **Route-handler and proxy tests**, with Keycloak mocked and an in-memory cookie store:
  - cookie flags;
  - every callback failure;
  - sign-out CSRF and origin refusals;
  - BFF 401/403/404/503 and forwarding;
  - redirects, refresh writes and the sign-out path in `proxy.ts`, plus its matcher.
- **OIDC client:** discovery over the back channel against a stubbed issuer, the authorization URL (S256, state, nonce, redirect URI) and the end-session URL.
- **Design tokens:** contrast in both themes.
- **`pnpm stack:verify`**, against the real Keycloak in compose:
  - a scripted browser signs in through the BFF;
  - it checks every cookie's flags, and that the only readable cookie is the CSRF token;
  - it checks that no JWT appears in the dashboard's HTML;
  - it calls the API through the BFF and checks the CSRF refusals;
  - it signs out through Keycloak.
