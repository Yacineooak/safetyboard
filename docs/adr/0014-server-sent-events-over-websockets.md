# ADR-0014: Server-sent events over WebSockets for live updates

- Status: accepted
- Date: 2026-11-29

## Context

The dashboard, incident pages and action board update live when someone else changes an incident or a corrective action (`incident.created`, `incident.updated`, `action.updated`).

- **The traffic:** it flows one way, server to browser, and it is a hint to refetch, not data: the client reloads through the API, where access is checked again (ADR-0008).
- **The constraints:**
  - the browser holds no token, so the stream goes through the BFF with the session cookie (ADR-0012);
  - the CSP allows `connect-src 'self'` only (ADR-0011);
  - a reconnecting client should get what it missed.

## Options

|                                 | **Server-sent events (`EventSource`)**                                | WebSockets                                                                                              |
| ------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Direction                       | server → client, which is all that is needed                          | both ways                                                                                               |
| Through the Next.js BFF         | a route handler streams the API's response like any other request     | Route handlers cannot accept a WebSocket upgrade: a custom server or a separate gateway would be needed |
| Authentication                  | the session cookie, same origin, through the BFF proxy                | cookie on the upgrade request; a custom check outside the BFF's route handlers                          |
| Reconnect and resume            | built into `EventSource`: automatic retry, `Last-Event-ID` header     | hand-written                                                                                            |
| Proxies, load balancers, HTTP/2 | ordinary HTTP response; multiplexed over HTTP/2                       | upgrade support needed on every hop                                                                     |
| Limits                          | six connections per origin over HTTP/1.1 (not over HTTP/2); text only | none of these                                                                                           |

## Decision

Server-sent events:

- **Where:** `GET /api/v1/events` on the API, proxied and streamed by the BFF.
- **Delivery:** each event comes from the tenant's Redis channel, with the Redis stream id as its SSE `id`. A reconnect with `Last-Event-ID` replays what was missed, or sends `resync` when it is too old (ADR-0008).
- **Keeping it open:** a comment heartbeat every 25 seconds keeps intermediaries from closing the connection. A `reauthenticate` event ends the stream when the access token expires, and the client reconnects through the BFF with a fresh one.
- **Fallback:** a dropped connection is retried by `EventSource` itself. When the browser gives up on a stream instead (an error response), the page falls back to polling: it refreshes every 30 seconds and tries a new stream every minute, until one opens (`live-events.tsx`).

## Consequences

- **No new infrastructure:** no WebSocket gateway, no second authentication path, and nothing in the CSP beyond `'self'`.
- **Open connections:** each open page holds one connection to the BFF and one from the BFF to the API, without holding a database connection (`@OutsideTenantTransaction()`). At much larger scale, a dedicated push service would take this load off the API.
- **HTTP/1.1:** browsers allow only six connections per origin, so many open tabs on one origin can exhaust them. HTTP/2 removes the limit; the reference deployment's ALB serves HTTP/2.
- **Two-way features:** presence or collaborative editing would justify WebSockets; nothing planned does.

## Verification

- **`apps/api/test/events/events.int-spec.ts`:**
  - events reach only their own tenant, and only after commit;
  - replay without gaps or duplicates;
  - `resync` and `reauthenticate`.
- **`e2e/tests/incident-lifecycle.spec.ts`:** the manager's open page updates when the reporter completes an action.
- **`apps/web/src/components/live/live-events.test.tsx`:** the polling fallback, repeated retries, and cleanup on unmount.
