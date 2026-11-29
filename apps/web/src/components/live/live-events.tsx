'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { type LiveEventType, useLive } from '@/stores/live-store';

const EVENT_TYPES: readonly LiveEventType[] = [
  'incident.created',
  'incident.updated',
  'action.updated',
];

/** How long to wait for a burst of events to settle before re-rendering the page. */
export const REFRESH_DEBOUNCE_MS = 400;

/** While no stream is open, the page refreshes itself this often instead. */
export const POLL_INTERVAL_MS = 30_000;

/** How long to wait before opening a new stream once the browser has given up on one. */
export const RECONNECT_DELAY_MS = 60_000;

/** Parses an event's JSON data; anything unreadable becomes an empty object. */
export function eventData(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Subscribes this tab to the tenant's live events (`GET /api/v1/events` through the BFF, with
 * the session cookie). Each event is kept for the activity feed and refreshes what the page
 * shows: the server-rendered view (router.refresh) and the client caches. The browser's
 * EventSource reconnects by itself with Last-Event-ID; when the stream ends at token expiry
 * (`reauthenticate`), the reconnect goes through the proxy, which refreshes the token.
 *
 * When the browser gives up instead (an error response rather than a dropped connection), the
 * page falls back to polling: it refreshes every POLL_INTERVAL_MS and tries a new stream every
 * RECONNECT_DELAY_MS, until one opens.
 */
export function LiveEvents() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { add, setStatus } = useLive.getState();

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let source: EventSource | undefined;

    const refreshNow = () => {
      router.refresh();
      void queryClient.invalidateQueries({ queryKey: ['actions'] });
    };
    const refresh = (delay = REFRESH_DEBOUNCE_MS) => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshNow, delay);
    };
    const stopPolling = () => {
      clearInterval(pollTimer);
      pollTimer = undefined;
    };

    const connect = () => {
      const stream = new EventSource('/api/v1/events');
      source = stream;
      stream.onopen = () => {
        setStatus('live');
        stopPolling();
      };
      stream.onerror = () => {
        if (stream.readyState !== EventSource.CLOSED) {
          setStatus('reconnecting');
          return;
        }
        setStatus('offline');
        pollTimer ??= setInterval(refreshNow, POLL_INTERVAL_MS);
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
      };
      for (const type of EVENT_TYPES) {
        stream.addEventListener(type, (event) => {
          add({
            id: event.lastEventId,
            type,
            receivedAt: Date.now(),
            data: eventData(event.data as string),
          });
          refresh();
        });
      }
      // Events were trimmed while this tab was away: refetch everything now.
      stream.addEventListener('resync', () => {
        refresh(0);
      });
    };
    connect();

    return () => {
      clearTimeout(refreshTimer);
      clearTimeout(reconnectTimer);
      stopPolling();
      source?.close();
    };
  }, [add, queryClient, router, setStatus]);

  return null;
}
