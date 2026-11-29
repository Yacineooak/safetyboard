# ADR-0010: Web data flow, live updates and UI states

- Status: accepted
- Date: 2026-11-29

## Context

M9 builds the pages on the BFF of ADR-0009: the dashboard, incidents (list, detail, report), the workflow, corrective actions, attachments, exports, sites, people and settings.

The specification asks for:

- TanStack Query, Zustand, Framer Motion and Recharts;
- server components for data-heavy views, with streaming;
- live updates over SSE;
- optimistic updates with rollback and a toast on failure;
- confirm dialogs for destructive steps;
- skeletons, empty states and error states;
- dark mode;
- motion that is always off under reduced motion.

Constraints from earlier decisions:

- **Tokens:** Server Components may call the API with the session's token. Browser code may only call the BFF.
- **Rules:** every workflow and role rule lives in `@safetyboard/shared` and the API, never in the page.

## Decision

### Server-first reads, client islands for interaction

- **Pages are Server Components.** They read through `serverApi()` and the data access layer in `lib/server/directory.ts`: the actor (`users.id` from `GET /me`), members and sites, each read once per request with `React.cache`.
- **Streaming:** with Cache Components and Partial Prefetching, every page prerenders its static shell. The data streams in behind `<Suspense>` with skeletons sized like the content.
- **Navigation:** the main navigation needs the request path, so on dynamic routes it renders inside its own boundary, with a plain list as the fallback.
- **The incidents view lives in the URL:** status, severity, site, search and sort. It can be bookmarked and survives back and forward. Filters replace the URL in a transition, so the old list stays until the new one arrives. Paging uses the API's opaque cursors (`Next page`, `First page`).
- **Client components only where the user acts:**
  - forms;
  - workflow buttons;
  - the corrective-action controls;
  - uploads;
  - the export dialog;
  - the actions board;
  - the theme picker;
  - the live feed.

  They call the BFF through the typed `bffClient()` (ADR-0009). Values they share with the server (board views, filters) sit in plain modules: anything exported from a `'use client'` file reaches the server only as a client reference.

### Changes and their feedback

- **Mutations** go through `useBffMutation` (TanStack Query `useMutation`): a toast either way, with the API's problem `detail`, then `router.refresh()` so the server-rendered view shows the new state. A `409` (a stale version) also refreshes, so the user sees what changed.
- **Forms check the API's own limits inline** (`lib/forms.ts`), then map the API's field errors (problem `errors[].pointer`) onto the same fields.
- **Reporting** sends an `Idempotency-Key`, generated once per form, so a retried submit never reports twice.
- **Optimistic updates** apply to corrective-action moves, the most frequent change:
  - on an incident, local state holds the guess and is replaced when the refreshed props arrive (adjusting state while rendering, not in an effect);
  - on the board, the guess goes into the TanStack Query cache in `onMutate`, rolls back in `onError` with a toast, and is invalidated when settled.
- **Rights:** what a user may do is decided by the shared rules (`canEditIncident`, `canCompleteAction`, `mayAttempt`) and the API's `allowed_transitions`. The page only hides what would be refused, and the API refuses it regardless.
- **Confirm dialogs** precede closing or reopening an incident, cancelling a corrective action and deleting a site. They use the native `<dialog>` (focus trap, Escape, inert page).

### Live updates

- One `EventSource` per tab, on `/api/v1/events` through the BFF, with the session cookie and no token in the URL.
- **On each event:**
  - it goes into a Zustand store, which feeds the dashboard's "Live activity" (`aria-live="polite"`, at most 20 entries, duplicates from replays dropped);
  - after a 400 ms pause, the page re-renders (`router.refresh()`) and the board's queries are invalidated. One burst of events costs one refresh.
- **`resync`** refreshes at once.
- **Reconnection** is the browser's: `Last-Event-ID` resumes the stream (ADR-0008). When the stream ends at token expiry, the reconnect passes through `proxy.ts`, which refreshes the token.

### Dashboard

- **Key figures:** the worker's `kpi_daily` row, labelled with its aggregation day. Numbers count up, but the final value is in the HTML from the start.
- **Severity trend and incidents by site:** computed from the incidents that occurred in the last twelve weeks, read through the API (and so row-level security). This avoids depending on how many nights the worker has run. It reads up to 1,000 incidents.
- **Charts:** Recharts, with colors from chart tokens that keep 3:1 contrast in both themes. Each chart has a text summary and a "Show the numbers" table for screen readers and keyboard users. The SVG itself is hidden from assistive technology.

### Theme and motion

- **Theme:** System, light or dark, kept in `localStorage` and applied as `data-theme` on `<html>`. A one-line inline script applies the choice before the first paint, so the page never flashes the wrong theme. M11's nonce-based CSP must allow it.
- **Motion:** page fade-in (`template.tsx`), board and feed transitions, toast entrances and chart reveals. `MotionConfig reducedMotion="user"` turns them off under reduced motion; the CSS reset does the same for Tailwind animations; charts disable their animation.

## Consequences

- **A refresh re-renders the whole page** after a change, rather than patching a client cache. Simpler and always consistent, at the cost of a server render per change; the transition keeps the old view on screen meanwhile.
- **Board lookups:** the actions board looks up the incidents it names one by one (up to 50 distinct incidents per view). A batch endpoint would be the scalable answer.
- **Trend at scale:** a tenant with thousands of incidents in twelve weeks would want an aggregate endpoint; the read is capped at 1,000.
- **Uploads show a spinner, not a percentage**, because `fetch` has no upload progress.
- **No screencast yet:** the specification's walkthrough recording for the README is left for M13, with the screenshots.

## Verification

- **Unit tests:**
  - filters and URLs, form schemas, timeline sentences, dashboard aggregation, formatting, problem mapping, theme storage, live-event parsing;
  - token contrast, now including the chart colors.
- **Component tests with Testing Library:**
  - the report and edit forms (inline errors, API field errors, `Idempotency-Key`, edits that send only the changes);
  - filters (URL updates, debounced search) and workflow buttons (only allowed moves, confirmation, conflict refresh);
  - the export dialog through to its download link;
  - attachments (client-side checks, the API's refusal reason, presigned downloads);
  - corrective actions (optimistic moves with rollback, on an incident and on the board) and the add-action dialog;
  - sites (add, rename, confirm-to-delete with a refusal);
  - the live-event subscription with a fake `EventSource`, the activity feed, charts with their tables, the theme picker;
  - dialogs, fields, toasts, error and not-found states.
- **`pnpm stack:verify`:** after a real sign-in, every main page renders with no token in its HTML.
- **Checked by hand in the browser against the compose stack:**
  - report → investigate → add an action → corrective action → done → close, with the timeline and live feed updating;
  - export, board moves, the theme switch.
