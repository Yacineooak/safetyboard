# ADR-0011: Content-Security-Policy with nonces, and the security headers

- Status: accepted
- Date: 2026-11-29

## Context

M11 asks for:

- a Content-Security-Policy with nonces;
- HSTS in production, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`;
- no framing (`frame-ancestors 'none'`);
- a CORS allowlist on the API, never a wildcard;
- tests for the headers and the cookie flags.

What the M9 web app does to scripts:

- Next.js injects inline scripts (its bootstrap and the streamed React Server Components payload);
- the root layout has one inline script that applies the stored theme before the first paint;
- Recharts and Motion set inline `style` attributes;
- Zod, on the browser side of forms and filters, probes for `new Function` before compiling fast parsers.

An allowlist of hosts with `'unsafe-inline'` would let any injected inline script run. Hashes cannot cover the streamed payload scripts, whose content differs on every request.

The app uses Cache Components (`cacheComponents: true`), whose static shells are prerendered at build time. A prerendered shell cannot carry a nonce that is only chosen per request. The Next.js guide on CSP says the same: nonces need dynamic rendering.

## Decision

### Pages: a strict nonce-based policy, built per request

`proxy.ts` creates a 128-bit random nonce for every page request and builds the policy (`lib/server/security-headers.ts`):

- `script-src 'self' 'nonce-…' 'strict-dynamic'`: a script runs only if it carries this response's nonce, or if a script that carried it loaded it (Next.js chunks during client navigation). No `'unsafe-inline'`, no `'unsafe-eval'`, except `'unsafe-eval'` under `next dev`, which React's debugging aids need.
- `style-src 'self' 'nonce-…'` for style elements, and `style-src-attr 'unsafe-inline'` for the inline `style` attributes React components set. Attributes cannot select other elements, so they cannot be used to read the page.
- `default-src 'self'`, `connect-src 'self'` (the BFF and the event stream), `img-src 'self' data: blob:`, `font-src 'self'`, `object-src 'none'`, `base-uri 'none'`.
- `form-action 'self' <Keycloak origin>`: signing out is a form POST that the BFF redirects to Keycloak, and `form-action` also governs that redirect.
- `frame-ancestors 'none'`.
- Over HTTPS, `upgrade-insecure-requests`. HSTS (two years, `includeSubDomains`) is sent the same way.

The proxy puts the policy on the response, and on the request it forwards. Next.js reads the nonce from the request's policy and puts it on its own scripts; the root layout reads it from `x-nonce` for the theme script. Cookies the proxy writes, such as a refreshed session, still reach the render through Next.js's `x-middleware-set-cookie` merge.

### Every page renders per request

The root layout reads the nonce with `headers()` and exports `instant = false`. That opts the whole app out of static shells: `next build` lists every page as dynamic (ƒ).

### Zod runs jitless in browsers

Zod decides whether to compile parsers when a schema is built. `@safetyboard/shared` sets `z.config({ jitless: true })` in browsers before any of its schemas are built (`zod-browser.ts`, imported first by its index). The web app imports `z` only from `@/lib/zod`, which does the same; ESLint forbids importing `zod` directly. Servers keep the compiled parsers.

### Headers everywhere else

- **Every web response** (`next.config.ts`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, USB and topics.
- **BFF routes and static assets:** `default-src 'none'; base-uri 'none'; frame-ancestors 'none'`.
- **The API** (`common/http/security-headers.ts`, a middleware before everything else, so error responses have them too):
  - `default-src 'none'` with `form-action 'none'` and `frame-ancestors 'none'`;
  - a policy for the Swagger UI page that allows its own scripts and styles;
  - `nosniff`, `DENY`, `no-referrer`, the same cross-origin policies and permissions;
  - `Cache-Control: no-store`.
- **CORS:** the web app sends none. The API sends CORS headers only for the exact origins in `CORS_ALLOWED_ORIGINS`. That list is empty by default, because only the BFF calls the API, from its server. `*`, paths and wildcards are refused at startup, and credentials are never allowed.

## Consequences

- **No static shells.** Pages are rendered for each request, and a navigation waits for the server instead of showing a prerendered shell first. Every page already read the session, so little was static. Partial prefetching still prefetches links; it has nothing static to keep.
- **HTML can't be cached.** A CDN cannot cache the HTML, because each response has its own nonce. Pages already had `Cache-Control: private, no-store`.
- **New inline scripts need the nonce.** Any future inline script must read `x-nonce`, the way the theme script does. One that does not is blocked and reported, and the E2E suite fails on any violation.
- **Third-party scripts need the policy changed.** A widget or an analytics tag needs an ADR and a policy change, by design.
- **HSTS is per deployment.** It and `upgrade-insecure-requests` depend on `APP_ORIGIN` being HTTPS, so the local stack, served over HTTP, has neither.

## Verification

- **Unit tests:** `security-headers.test.ts` (the policy, per environment), `proxy.test.ts`, `layout.test.tsx`, and `zod-browser.test.ts` and `zod.test.ts` (jitless in browsers). On the API, `security-headers.spec.ts` covers the headers on every kind of response, the Swagger UI policy, and CORS with and without an allowlist; `env.spec.ts` checks that wildcards are refused.
- **E2E (`e2e/tests/security.spec.ts`), in Chromium against the compose stack:**
  - every main page gets a fresh nonce, every inline script carries it, and no violation is reported, client navigation included;
  - markup injected into the HTML response, an inline script and an event handler, does not run and is reported;
  - another page cannot frame the app;
  - BFF routes, static assets and the API carry their headers;
  - the API answers no CORS preflight;
  - every cookie is `__Host-`, `Secure`, host-only, with the HttpOnly and SameSite values its purpose needs.
