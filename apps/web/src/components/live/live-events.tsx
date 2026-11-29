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
 */
export function LiveEvents() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { add, setStatus } = useLive.getState();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (delay = REFRESH_DEBOUNCE_MS) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        router.refresh();
        void queryClient.invalidateQueries({ queryKey: ['actions'] });
      }, delay);
    };

    const source = new EventSource('/api/v1/events');
    source.onopen = () => {
      setStatus('live');
    };
    source.onerror = () => {
      setStatus(source.readyState === EventSource.CLOSED ? 'offline' : 'reconnecting');
    };
    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (event) => {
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
    source.addEventListener('resync', () => {
      refresh(0);
    });

    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [add, queryClient, router, setStatus]);

  return null;
}
