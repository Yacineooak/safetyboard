import type { LiveEvent } from './event-bus.js';

/** Redis stream ids: `<milliseconds>-<sequence>`. Anything else in Last-Event-ID is ignored. */
export const STREAM_ID = /^\d{1,16}-\d{1,16}$/;

/** Orders two stream ids; negative when `a` comes first. */
export function compareStreamIds(a: string, b: string): number {
  const [aMs = 0n, aSeq = 0n] = a.split('-').map(BigInt);
  const [bMs = 0n, bSeq = 0n] = b.split('-').map(BigInt);
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  return aSeq === bSeq ? 0 : aSeq < bSeq ? -1 : 1;
}

/** Sent first when events after the client's Last-Event-ID were already trimmed. */
export const RESYNC_EVENT = 'resync';

/** Marks the end of the replay: from here on, events are live. */
export const READY_MARKER = 'ready';

export type StreamItem =
  | LiveEvent
  | { readonly id?: undefined; readonly type: typeof RESYNC_EVENT; readonly data: string }
  | { readonly id?: undefined; readonly type: typeof READY_MARKER; readonly data: '' };

/** A comment line every so often keeps proxies from closing an idle stream. */
export const HEARTBEAT_MS = 25_000;
/** How long a client waits before reconnecting after a dropped connection. */
export const RETRY_MS = 5_000;

/**
 * One SSE message. Event data is JSON from our own code, so it holds no line breaks. The ready
 * marker is a comment: browsers ignore it, scripts can wait for it.
 */
export function formatEvent(item: StreamItem): string {
  if (item.type === READY_MARKER) return ': ready\n\n';
  return `${item.id === undefined ? '' : `id: ${item.id}\n`}event: ${item.type}\ndata: ${item.data}\n\n`;
}
