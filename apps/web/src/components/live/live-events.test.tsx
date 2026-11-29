import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLive } from '@/stores/live-store';
import { resetHarness, router } from '@/test/client-harness';

import {
  eventData,
  LiveEvents,
  POLL_INTERVAL_MS,
  RECONNECT_DELAY_MS,
  REFRESH_DEBOUNCE_MS,
} from './live-events';

vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);

/** A controllable EventSource: tests dispatch the server's events by hand. */
class FakeEventSource {
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readonly listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string, id: string, data: string) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data, lastEventId: id }));
    }
  }

  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  resetHarness();
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.useFakeTimers();
  useLive.setState({ status: 'connecting', events: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount() {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const view = render(
    <QueryClientProvider client={queryClient}>
      <LiveEvents />
    </QueryClientProvider>,
  );
  const source = FakeEventSource.instances[0];
  if (source === undefined) throw new Error('no EventSource opened');
  return { view, source, invalidate };
}

describe('LiveEvents', () => {
  it("subscribes to the tenant's events through the BFF", () => {
    const { source } = mount();
    expect(source.url).toBe('/api/v1/events');
    act(() => {
      source.onopen?.();
    });
    expect(useLive.getState().status).toBe('live');
  });

  it('keeps each event and refreshes the page once a burst settles', () => {
    const { source, invalidate } = mount();
    act(() => {
      source.emit('incident.created', '1-0', '{"reference":"INC-1"}');
      source.emit('action.updated', '2-0', 'not json');
    });
    expect(useLive.getState().events.map((event) => event.id)).toEqual(['2-0', '1-0']);
    expect(useLive.getState().events[0]?.data).toEqual({});
    expect(router.refresh).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(REFRESH_DEBOUNCE_MS);
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['actions'] });
  });

  it('refetches at once on resync, and reports a dropped connection', () => {
    const { source } = mount();
    act(() => {
      source.emit('resync', '', '{}');
      vi.advanceTimersByTime(0);
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    act(() => {
      source.readyState = 0;
      source.onerror?.();
    });
    expect(useLive.getState().status).toBe('reconnecting');
    act(() => {
      source.readyState = FakeEventSource.CLOSED;
      source.onerror?.();
    });
    expect(useLive.getState().status).toBe('offline');
  });

  it('falls back to polling while no stream is open, and stops once a new one opens', () => {
    const { source } = mount();
    act(() => {
      source.readyState = FakeEventSource.CLOSED;
      source.onerror?.();
    });
    expect(useLive.getState().status).toBe('offline');

    // Polling: the page refreshes on a schedule while the stream is down.
    act(() => {
      vi.advanceTimersByTime(POLL_INTERVAL_MS);
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // A fresh stream is tried later; once it opens, polling stops.
    act(() => {
      vi.advanceTimersByTime(RECONNECT_DELAY_MS - POLL_INTERVAL_MS);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
    const next = FakeEventSource.instances[1];
    expect(next?.url).toBe('/api/v1/events');
    act(() => {
      next?.onopen?.();
    });
    expect(useLive.getState().status).toBe('live');
    act(() => {
      vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps polling and retrying while new streams fail too', () => {
    const { view, source } = mount();
    act(() => {
      source.readyState = FakeEventSource.CLOSED;
      source.onerror?.();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    });
    const next = FakeEventSource.instances[1];
    act(() => {
      if (next !== undefined) next.readyState = FakeEventSource.CLOSED;
      next?.onerror?.();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    });
    expect(FakeEventSource.instances).toHaveLength(3);
    expect(router.refresh).toHaveBeenCalledTimes(4);
    // Unmounting stops everything: the latest stream is closed, no more refreshes.
    view.unmount();
    expect(FakeEventSource.instances[2]?.closed).toBe(true);
    act(() => {
      vi.advanceTimersByTime(RECONNECT_DELAY_MS * 2);
    });
    expect(router.refresh).toHaveBeenCalledTimes(4);
  });

  it('closes the stream when the page unmounts', () => {
    const { view, source } = mount();
    view.unmount();
    expect(source.closed).toBe(true);
  });
});

describe('eventData', () => {
  it('reads JSON objects, and nothing else', () => {
    expect(eventData('{"a":1}')).toEqual({ a: 1 });
    expect(eventData('[1,2]')).toEqual({});
    expect(eventData('null')).toEqual({});
    expect(eventData('{broken')).toEqual({});
  });
});
