import { createHash } from 'node:crypto';

/**
 * Keycloak rotates refresh tokens and accepts each one once. A page often sends several BFF
 * requests at the moment its access token expires; if each refreshed on its own, every one
 * but the first would be refused and sign the user out. This runs one refresh per refresh
 * token: concurrent callers share the in-flight call, and callers that arrive shortly after
 * (still carrying the old cookie) get the same result for `reuseMs`.
 *
 * In-memory, so per web process. With several web instances, a request routed to another
 * instance during that window refreshes again and is refused (ADR-0009).
 */
export function singleFlight<T>(
  work: (key: string) => Promise<T>,
  options: { readonly reuseMs: number; readonly now?: () => number },
): (key: string) => Promise<T> {
  const now = options.now ?? Date.now;
  const inFlight = new Map<string, Promise<T>>();
  const recent = new Map<string, { readonly value: T; readonly until: number }>();

  return async (key) => {
    // Keys are refresh tokens: keep only their hash in memory.
    const id = createHash('sha256').update(key).digest('base64url');
    const time = now();
    for (const [entry, { until }] of recent) if (until <= time) recent.delete(entry);

    const done = recent.get(id);
    if (done !== undefined) return done.value;
    const pending = inFlight.get(id);
    if (pending !== undefined) return pending;

    // A failure is shared with the concurrent callers but not remembered.
    const call = work(key).then((value) => {
      recent.set(id, { value, until: now() + options.reuseMs });
      return value;
    });
    inFlight.set(id, call);
    try {
      return await call;
    } finally {
      inFlight.delete(id);
    }
  };
}
