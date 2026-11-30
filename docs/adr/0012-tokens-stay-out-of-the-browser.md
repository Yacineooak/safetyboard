# ADR-0012: OIDC tokens stay on the server (a BFF), not in the browser

- Status: accepted
- Date: 2026-11-29

## Context

The web app signs users in with Keycloak and calls an API that needs an access token. A browser application can hold that token in several places, and the question is what an attacker gets once a script of their choosing runs in the page: a cross-site scripting flaw, a compromised dependency, or a malicious extension. That has to be assumed possible for any web app; the design decides how bad it is.

ADR-0009 records how the backend-for-frontend works (sealed cookies, refresh, CSRF, sign-out). This record is the choice between the patterns themselves.

## Options

|                                               | Tokens in `localStorage` / `sessionStorage`   | Tokens in memory, refresh token in an httpOnly cookie         | Service worker holds the tokens                       | **BFF: tokens on the server, sealed session cookie**         |
| --------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------ |
| An injected script can read the access token  | yes                                           | yes (it runs in the same JS realm)                            | not directly, but it can make the worker call the API | **no**                                                       |
| It can read the refresh token                 | yes                                           | no                                                            | no                                                    | **no**                                                       |
| It can act as the user while the page is open | yes                                           | yes                                                           | yes                                                   | yes, through the BFF, with the user's CSRF token             |
| It can keep acting after the tab closes       | yes, with the refresh token, until it expires | yes, with the stolen access token, for its lifetime (minutes) | no                                                    | **no**                                                       |
| The API is called from                        | the browser, cross-origin (CORS)              | the browser, cross-origin                                     | the browser                                           | **the BFF, same origin; the API is not public**              |
| CSRF                                          | not applicable (no ambient credentials)       | for the refresh endpoint                                      | not applicable                                        | **needed: origin checks + double-submit token**              |
| Moving parts                                  | fewest                                        | token refresh dance in the client                             | worker lifecycle, edge cases on reload                | a server tier, cookie size (two chunks), refresh concurrency |

The IETF's guidance for browser-based apps ("OAuth 2.0 for Browser-Based Applications") ranks the backend-for-frontend pattern as the most secure of these, because the tokens are never exposed to JavaScript at all.

## Decision

Use a BFF:

- The Next.js server is a confidential OIDC client.
- The tokens are sealed into httpOnly, `Secure`, `__Host-` cookies.
- Server Components call the API with the session's token.
- Client Components call only same-origin `/api/v1/*` route handlers, which forward requests with that token.
- No token, session object or `serverApi()` client is ever passed to a Client Component.

## Consequences

- **What injected script can still do:** an attacker's script can still act as the user through the BFF while the page is open. The nonce-based CSP (ADR-0011) makes injecting script much harder, but it cannot remove this. What the BFF removes is token theft: nothing in the page can be exfiltrated and replayed elsewhere, or after the session ends.
- **CSRF:** cookies are ambient credentials, so every state-changing BFF route needs `Sec-Fetch-Site`/`Origin` to be this app, plus a CSRF token that matches the `SameSite=Strict` cookie (ADR-0009).
- **One more hop:** every API call goes through the web server. The BFF route streams bodies (uploads, the event stream) rather than buffering them, and checks the session before it reads any. `proxy.ts` must never match `/api/`: Next.js buffers the body of every request a proxy sees (up to `proxyClientMaxBodySize`) before the proxy or the route runs, and silently cuts it at that limit.
- **Cookie size:** three tokens take two cookie chunks (about 5.5 KB).
- **Single-use refresh tokens:** Keycloak accepts each refresh token once, so the refresh is single-flight and lives in `proxy.ts`.
- **API exposure:** the API needs no CORS and can stay off the public internet (the reference deployment reaches it through Service Connect only).

## Verification

- **`e2e/tests/auth.spec.ts`:** no JWT in `document.cookie`, the storages or the HTML; the session cookies are `HttpOnly`, `Secure` and `SameSite=Lax`.
- **`e2e/tests/security.spec.ts`:** cookie flags, plus injected markup that cannot run.
- **Unit tests:** `apps/web/src/lib/server/*.test.ts` cover sealing, refresh, CSRF and the proxy's header allowlists.
